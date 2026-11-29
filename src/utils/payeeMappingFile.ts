import Papa from 'papaparse';
import {
  CategorizedTransaction,
  CategoryConfig,
  MappingConfig,
  PayeeAliasConfig,
  RuleMatchType,
} from '../types/finance';
import {
  computeAllMerchantClusters,
  computeRawPayeeClusters,
  filterActiveSpending,
  UNKNOWN_CATEGORY,
  UNKNOWN_SUBCATEGORY,
} from './categorizer';

export interface PayeeAliasEntry {
  pattern: string;
  matchType: RuleMatchType;
  priority: number;
  normalizedPayee: string;
}

export interface PayeeMappingEntry {
  normalizedPayee: string;
  category: string;
  subcategory: string;
}

function csvEscape(v: string | number): string {
  const s = String(v ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Stage 1 CSV (`payee-aliases.csv`):
 * Exports all saved Payee Alias rules (Pattern, MatchType, Priority -> NormalizedPayee)
 * followed by any remaining un-aliased raw payees from transactions.csv so AI or Excel
 * can consolidate patterns (e.g., all AIRBNB XXXXXXX -> Pattern=AIRBNB, MatchType=contains, NormalizedPayee=AIRBNB).
 */
export function buildPayeeAliasesCsv(
  transactions: CategorizedTransaction[],
  aliasConfig: PayeeAliasConfig,
  excludePayments: boolean
): string {
  const activeTxs = filterActiveSpending(transactions, excludePayments);
  const rawClusters = computeRawPayeeClusters(transactions, excludePayments);

  const aliasStats = new Map<string, { count: number; spend: number }>();
  for (const tx of activeTxs) {
    if (tx.aliasSource !== 'alias' || !tx.matchedAliasId) continue;
    const prev = aliasStats.get(tx.matchedAliasId) || { count: 0, spend: 0 };
    prev.count += 1;
    prev.spend += tx.amount;
    aliasStats.set(tx.matchedAliasId, prev);
  }

  const header = [
    'RowType',
    'Pattern',
    'MatchType',
    'Priority',
    'NormalizedPayee',
    'TransactionCount',
    'TotalSpend',
  ].join(',');

  const rows: string[] = [];

  const sortedAliases = [...aliasConfig.rules].sort(
    (a, b) =>
      a.priority - b.priority ||
      a.pattern.localeCompare(b.pattern, undefined, { sensitivity: 'base' })
  );

  for (const r of sortedAliases) {
    const stat = aliasStats.get(r.id);
    rows.push(
      [
        'alias',
        csvEscape(r.pattern.trim()),
        csvEscape(r.matchType),
        r.priority,
        csvEscape(r.normalizedPayee.trim()),
        stat?.count ?? 0,
        (stat?.spend ?? 0).toFixed(2),
      ].join(',')
    );
  }

  for (const raw of rawClusters) {
    if (raw.aliasSource === 'alias') continue;
    rows.push(
      [
        'raw_payee',
        csvEscape(raw.rawPayee),
        'exact',
        50,
        csvEscape(raw.rawPayee),
        raw.transactionCount,
        raw.totalSpend.toFixed(2),
      ].join(',')
    );
  }

  return [header, ...rows].join('\n');
}

/**
 * Stage 2 CSV (`payee-mappings.csv`):
 * Simple exact mapping from NormalizedPayee -> Category & Subcategory (no string matching).
 * Exports all mapped Normalized Payees followed by any unmapped Normalized Payees (Unknown / Unknown).
 */
export function buildPayeeMappingCsv(
  transactions: CategorizedTransaction[],
  mappingConfig: MappingConfig,
  excludePayments: boolean
): string {
  const clusters = computeAllMerchantClusters(transactions, excludePayments);
  const clusterByNorm = new Map<string, (typeof clusters)[number]>();
  for (const c of clusters) {
    clusterByNorm.set(c.normalizedMerchant.trim().toUpperCase(), c);
  }

  const header = [
    'NormalizedPayee',
    'Category',
    'Subcategory',
    'TransactionCount',
    'TotalSpend',
    'SampleRawPayees',
  ].join(',');

  const rows: string[] = [];
  const seen = new Set<string>();

  const sortedMappings = [...mappingConfig.mappings].sort((a, b) =>
    a.normalizedPayee.localeCompare(b.normalizedPayee, undefined, { sensitivity: 'base' })
  );

  for (const m of sortedMappings) {
    const key = m.normalizedPayee.trim().toUpperCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const c = clusterByNorm.get(key);
    rows.push(
      [
        csvEscape(m.normalizedPayee.trim()),
        csvEscape(m.category || UNKNOWN_CATEGORY),
        csvEscape(m.subcategory || UNKNOWN_SUBCATEGORY),
        c?.transactionCount ?? 0,
        (c?.totalSpend ?? 0).toFixed(2),
        csvEscape(c ? c.sampleDescriptions.join(' | ') : ''),
      ].join(',')
    );
  }

  // Append unmapped normalized payees so AI/user can assign them in one file
  for (const c of clusters) {
    const key = c.normalizedMerchant.trim().toUpperCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    rows.push(
      [
        csvEscape(c.normalizedMerchant),
        csvEscape(c.currentCategory || UNKNOWN_CATEGORY),
        csvEscape(c.currentSubcategory || UNKNOWN_SUBCATEGORY),
        c.transactionCount,
        c.totalSpend.toFixed(2),
        csvEscape(c.sampleDescriptions.join(' | ')),
      ].join(',')
    );
  }

  return [header, ...rows].join('\n');
}

/**
 * Generates a clean CSV listing all configured Categories and Subcategories
 * (one row per Category + Subcategory pair) for AI assistants or spreadsheet reference.
 */
export function buildCategoriesCsv(categoryConfig: CategoryConfig): string {
  const header = ['Category', 'Subcategory'].join(',');
  const rows: string[] = [];

  for (const cat of categoryConfig.categories) {
    const subs = cat.subcategories.length > 0 ? cat.subcategories : ['General'];
    for (const sub of subs) {
      rows.push([csvEscape(cat.name), csvEscape(sub)].join(','));
    }
  }

  return [header, ...rows].join('\n');
}

export function parseCategoriesFile(
  fileName: string,
  text: string,
  existingConfig?: CategoryConfig
): {
  config?: CategoryConfig;
  categoryCount: number;
  subcategoryCount: number;
  error?: string;
} {
  const lower = fileName.toLowerCase();
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  const existingIdMap = new Map<string, string>();
  for (const c of existingConfig?.categories || []) {
    existingIdMap.set(c.name.trim().toLowerCase(), c.id);
  }

  const makeId = (name: string, idx: number) => {
    const existing = existingIdMap.get(name.trim().toLowerCase());
    if (existing) return existing;
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    return slug || `cat-${idx}`;
  };

  const normalizeCategoriesList = (
    items: Array<{ id?: string; name: string; subcategories: string[] }>
  ): CategoryConfig => {
    const byKey = new Map<
      string,
      { id: string; name: string; subcategories: string[]; subSet: Set<string> }
    >();
    let idx = 0;
    for (const item of items) {
      const name = String(item.name || '').trim();
      if (!name || name.toLowerCase() === UNKNOWN_CATEGORY.toLowerCase()) continue;
      const key = name.toLowerCase();
      let entry = byKey.get(key);
      if (!entry) {
        idx += 1;
        entry = {
          id: item.id?.trim() || makeId(name, idx),
          name,
          subcategories: [],
          subSet: new Set<string>(),
        };
        byKey.set(key, entry);
      }
      for (const rawSub of item.subcategories || []) {
        const sub = String(rawSub || '').trim();
        if (!sub || sub.toLowerCase() === UNKNOWN_SUBCATEGORY.toLowerCase()) continue;
        const subKey = sub.toLowerCase();
        if (!entry.subSet.has(subKey)) {
          entry.subSet.add(subKey);
          entry.subcategories.push(sub);
        }
      }
    }
    const categories = Array.from(byKey.values()).map(({ id, name, subcategories }) => ({
      id,
      name,
      subcategories: subcategories.length > 0 ? subcategories : ['General'],
    }));
    return {
      version: existingConfig?.version || 1,
      updatedAt: new Date().toISOString(),
      categories,
    };
  };

  if (lower.endsWith('.csv') || (!lower.endsWith('.json') && !trimmed.startsWith('{') && !trimmed.startsWith('['))) {
    const parsed = Papa.parse<Record<string, string>>(trimmed, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.replace(/^\uFEFF/, '').trim(),
    });

    const headers = parsed.meta.fields || [];
    const findHeader = (candidates: string[]) =>
      headers.find((h) => candidates.some((c) => h.toLowerCase() === c.toLowerCase())) ||
      headers.find((h) => candidates.some((c) => h.toLowerCase().includes(c.toLowerCase())));

    const payeeCol = findHeader([
      'NormalizedPayee',
      'Payee',
      'NormalizedMerchant',
      'Merchant',
      'Pattern',
    ]);
    const catCol = findHeader(['Category', 'Categories']);
    const subCol = findHeader(['Subcategory', 'Subcategories', 'Sub-category', 'Sub Category']);

    if (payeeCol) {
      return {
        categoryCount: 0,
        subcategoryCount: 0,
        error:
          'That file has a Payee / Pattern column (it looks like payee-mappings.csv or payee-aliases.csv). Upload a Category,Subcategory CSV here.',
      };
    }

    if (!catCol) {
      return {
        categoryCount: 0,
        subcategoryCount: 0,
        error: 'Could not find a "Category" column in the uploaded CSV.',
      };
    }

    const grouped = new Map<string, { name: string; subcategories: string[] }>();
    for (const row of parsed.data) {
      const cat = (row[catCol] || '').trim();
      if (!cat || cat.toLowerCase() === UNKNOWN_CATEGORY.toLowerCase()) continue;
      const sub = (subCol ? row[subCol] : '')?.trim() || 'General';
      const key = cat.toLowerCase();
      if (!grouped.has(key)) {
        grouped.set(key, { name: cat, subcategories: [] });
      }
      grouped.get(key)!.subcategories.push(sub);
    }

    const config = normalizeCategoriesList(Array.from(grouped.values()));
    if (config.categories.length === 0) {
      return {
        categoryCount: 0,
        subcategoryCount: 0,
        error: 'No valid categories found in the uploaded CSV.',
      };
    }

    const subcategoryCount = config.categories.reduce(
      (sum, c) => sum + c.subcategories.length,
      0
    );
    return {
      config,
      categoryCount: config.categories.length,
      subcategoryCount,
    };
  }

  try {
    const parsed = JSON.parse(trimmed);
    const rawArr = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.categories)
      ? parsed.categories
      : Array.isArray(parsed?.categoriesConfig?.categories)
      ? parsed.categoriesConfig.categories
      : null;

    if (!rawArr) {
      return {
        categoryCount: 0,
        subcategoryCount: 0,
        error: 'JSON file must contain a "categories" array.',
      };
    }

    const config = normalizeCategoriesList(
      rawArr.map((c: Record<string, unknown>) => ({
        id: typeof c.id === 'string' ? c.id : undefined,
        name: String(c.name || c.Category || ''),
        subcategories: Array.isArray(c.subcategories)
          ? c.subcategories.map((s) => String(s))
          : [],
      }))
    );

    if (config.categories.length === 0) {
      return {
        categoryCount: 0,
        subcategoryCount: 0,
        error: 'No valid categories found in the uploaded JSON.',
      };
    }

    const subcategoryCount = config.categories.reduce(
      (sum, c) => sum + c.subcategories.length,
      0
    );
    return {
      config,
      categoryCount: config.categories.length,
      subcategoryCount,
    };
  } catch {
    return {
      categoryCount: 0,
      subcategoryCount: 0,
      error: 'Could not parse uploaded categories file (expected CSV or JSON).',
    };
  }
}

function normalizeMatchType(raw: string | undefined): RuleMatchType | undefined {
  if (!raw) return undefined;
  const v = raw.trim().toLowerCase();
  if (v === 'contains' || v === 'startswith' || v === 'exact' || v === 'regex') {
    return v === 'startswith' ? 'startsWith' : (v as RuleMatchType);
  }
  return undefined;
}

export function parsePayeeAliasesFile(
  fileName: string,
  text: string
): {
  entries: PayeeAliasEntry[];
  error?: string;
} {
  const lower = fileName.toLowerCase();
  const trimmed = text.replace(/^\uFEFF/, '').trim();

  if (lower.endsWith('.csv') || (!lower.endsWith('.json') && !trimmed.startsWith('{') && !trimmed.startsWith('['))) {
    const parsed = Papa.parse<Record<string, string>>(trimmed, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.replace(/^\uFEFF/, '').trim(),
    });

    const headers = parsed.meta.fields || [];
    const findHeader = (candidates: string[], exclude: Set<string> = new Set()) =>
      headers.find(
        (h) => !exclude.has(h) && candidates.some((c) => h.toLowerCase() === c.toLowerCase())
      ) ||
      headers.find(
        (h) => !exclude.has(h) && candidates.some((c) => h.toLowerCase().includes(c.toLowerCase()))
      );

    const normCol = findHeader([
      'NormalizedPayee',
      'Normalized Payee',
      'NormalizedMerchant',
      'Normalized Merchant',
      'Alias',
      'Target',
    ]);
    const exclude = normCol ? new Set([normCol]) : new Set<string>();
    const patternCol = findHeader(
      ['Pattern', 'Payee', 'RawPayee', 'Raw Payee', 'Description', 'Merchant'],
      exclude
    );
    const matchTypeCol = findHeader(['MatchType', 'Type']);
    const priorityCol = findHeader(['Priority', 'Pri']);
    const rowTypeCol = findHeader(['RowType']);

    if (!patternCol || !normCol) {
      return {
        entries: [],
        error:
          'Could not find Pattern (or Payee) and NormalizedPayee columns in the uploaded CSV.',
      };
    }

    const entries: PayeeAliasEntry[] = [];
    for (const row of parsed.data) {
      const pattern = (row[patternCol] || '').trim();
      const normalizedPayee = (row[normCol] || '').trim();
      if (!pattern || !normalizedPayee) continue;

      const rowType = rowTypeCol ? (row[rowTypeCol] || '').trim().toLowerCase() : '';
      const parsedMatchType = matchTypeCol ? normalizeMatchType(row[matchTypeCol]) : undefined;
      const matchType: RuleMatchType = parsedMatchType || 'contains';
      const rawPri = priorityCol ? Number(row[priorityCol]) : NaN;
      const priority = Number.isFinite(rawPri) && rawPri > 0 ? rawPri : 50;

      // Skip untouched raw_payee rows where no normalization or pattern generalization was done
      if (
        rowType === 'raw_payee' &&
        matchType === 'exact' &&
        normalizedPayee.toUpperCase() === pattern.toUpperCase()
      ) {
        continue;
      }

      entries.push({ pattern, matchType, priority, normalizedPayee });
    }

    return { entries };
  }

  try {
    const parsed = JSON.parse(trimmed);
    const rawArr: Array<Record<string, unknown>> = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.rules)
      ? parsed.rules
      : Array.isArray(parsed?.aliases)
      ? parsed.aliases
      : [];

    const entries: PayeeAliasEntry[] = rawArr
      .map((r) => {
        const pattern = String(r.pattern || r.Pattern || r.payee || r.Payee || '').trim();
        const normalizedPayee = String(
          r.normalizedPayee || r.NormalizedPayee || r.normalizedMerchant || ''
        ).trim();
        const matchType = normalizeMatchType(
          typeof r.matchType === 'string' ? r.matchType : undefined
        ) || 'contains';
        const priority =
          typeof r.priority === 'number' && Number.isFinite(r.priority) && r.priority > 0
            ? r.priority
            : 50;
        return { pattern, matchType, priority, normalizedPayee };
      })
      .filter((e) => e.pattern && e.normalizedPayee);

    return { entries };
  } catch {
    return {
      entries: [],
      error: 'Could not parse uploaded payee aliases file (expected CSV or JSON).',
    };
  }
}

export function parsePayeeMappingFile(
  fileName: string,
  text: string
): {
  entries: PayeeMappingEntry[];
  importedCategoriesConfig?: CategoryConfig;
  error?: string;
} {
  const lower = fileName.toLowerCase();
  const trimmed = text.replace(/^\uFEFF/, '').trim();

  if (lower.endsWith('.csv') || (!lower.endsWith('.json') && !trimmed.startsWith('{') && !trimmed.startsWith('['))) {
    const parsed = Papa.parse<Record<string, string>>(trimmed, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.replace(/^\uFEFF/, '').trim(),
    });

    const headers = parsed.meta.fields || [];
    const findHeader = (candidates: string[]) =>
      headers.find((h) => candidates.some((c) => h.toLowerCase() === c.toLowerCase())) ||
      headers.find((h) => candidates.some((c) => h.toLowerCase().includes(c.toLowerCase())));

    const payeeCol = findHeader([
      'NormalizedPayee',
      'Normalized Payee',
      'NormalizedMerchant',
      'Normalized Merchant',
      'Payee',
      'Merchant',
      'Pattern',
      'Name',
    ]);
    const catCol = findHeader(['Category']);
    const subCol = findHeader(['Subcategory', 'Sub-category', 'Sub Category']);

    if (!payeeCol || !catCol) {
      return {
        entries: [],
        error:
          'Could not find NormalizedPayee (or Payee) and Category columns in the uploaded CSV.',
      };
    }

    const entries: PayeeMappingEntry[] = [];
    for (const row of parsed.data) {
      const normalizedPayee = (row[payeeCol] || '').trim();
      if (!normalizedPayee) continue;
      const category = (row[catCol] || UNKNOWN_CATEGORY).trim() || UNKNOWN_CATEGORY;
      const subcategory =
        (subCol ? row[subCol] : '')?.trim() ||
        (category.toLowerCase() === UNKNOWN_CATEGORY.toLowerCase()
          ? UNKNOWN_SUBCATEGORY
          : 'General');

      entries.push({ normalizedPayee, category, subcategory });
    }

    return { entries };
  }

  try {
    const parsed = JSON.parse(trimmed);
    let importedCategoriesConfig: CategoryConfig | undefined;
    let rawList: Array<Record<string, unknown>> = [];

    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      if (parsed.categoriesConfig && Array.isArray(parsed.categoriesConfig.categories)) {
        importedCategoriesConfig = parsed.categoriesConfig as CategoryConfig;
      }
      if (Array.isArray(parsed.mappings)) {
        rawList = parsed.mappings;
      } else if (Array.isArray(parsed.payees)) {
        rawList = parsed.payees;
      } else if (Array.isArray(parsed.merchantClusters)) {
        rawList = parsed.merchantClusters;
      } else if (Array.isArray(parsed.rules)) {
        rawList = parsed.rules;
      }
    } else if (Array.isArray(parsed)) {
      rawList = parsed;
    }

    const entries: PayeeMappingEntry[] = rawList
      .map((m) => {
        const normalizedPayee = String(
          m.normalizedPayee ||
            m.NormalizedPayee ||
            m.payee ||
            m.Payee ||
            m.normalizedMerchant ||
            m.merchant ||
            m.pattern ||
            ''
        ).trim();
        const category = String(m.category || m.Category || UNKNOWN_CATEGORY).trim();
        const subcategory = String(
          m.subcategory ||
            m.Subcategory ||
            (category.toLowerCase() === UNKNOWN_CATEGORY.toLowerCase()
              ? UNKNOWN_SUBCATEGORY
              : 'General')
        ).trim();
        return { normalizedPayee, category, subcategory };
      })
      .filter((e) => e.normalizedPayee);

    if (entries.length === 0 && !importedCategoriesConfig) {
      return {
        entries: [],
        error: 'No payee mappings found in uploaded file.',
      };
    }

    return { entries, importedCategoriesConfig };
  } catch {
    return {
      entries: [],
      error: 'Could not parse uploaded payee mappings file (expected CSV or JSON).',
    };
  }
}
