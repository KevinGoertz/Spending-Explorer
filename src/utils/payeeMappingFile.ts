import Papa from 'papaparse';
import {
  CategorizedTransaction,
  CategoryConfig,
  MappingConfig,
  RuleMatchType,
} from '../types/finance';
import {
  computePayeesBySpend,
  filterActiveSpending,
  sortMappingRules,
  UNKNOWN_CATEGORY,
  UNKNOWN_SUBCATEGORY,
} from './categorizer';

export interface PayeeMappingEntry {
  pattern: string;
  matchType: RuleMatchType;
  priority: number;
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

function normalizeMatchType(raw: string | undefined): RuleMatchType | undefined {
  if (!raw) return undefined;
  const v = raw.trim().toLowerCase();
  if (v === 'contains' || v === 'startswith' || v === 'exact' || v === 'regex') {
    return v === 'startswith' ? 'startsWith' : (v as RuleMatchType);
  }
  return undefined;
}

/**
 * Single Pattern Mapping CSV (`payee-mappings.csv`):
 * Maps simple text/regex payee patterns directly to Category & Subcategory.
 */
export function buildPayeeMappingCsv(
  transactions: CategorizedTransaction[],
  mappingConfig: MappingConfig,
  excludePayments: boolean
): string {
  const activeTxs = filterActiveSpending(transactions, excludePayments);

  const statsByRuleId = new Map<
    string,
    { count: number; spend: number; samples: Set<string> }
  >();
  for (const tx of activeTxs) {
    if (!tx.matchedRuleId) continue;
    let st = statsByRuleId.get(tx.matchedRuleId);
    if (!st) {
      st = { count: 0, spend: 0, samples: new Set<string>() };
      statsByRuleId.set(tx.matchedRuleId, st);
    }
    st.count += 1;
    st.spend += tx.amount;
    if (st.samples.size < 3) st.samples.add(tx.description.trim());
  }

  const header = [
    'Pattern',
    'MatchType',
    'Priority',
    'Category',
    'Subcategory',
    'MatchCount',
    'TotalSpend',
    'SamplePayees',
  ].join(',');

  const sortedRules = sortMappingRules(mappingConfig.mappings);
  const rows = sortedRules.map((rule) => {
    const st = statsByRuleId.get(rule.id);
    return [
      csvEscape(rule.pattern.trim()),
      csvEscape(rule.matchType || 'contains'),
      rule.priority ?? 50,
      csvEscape(rule.category || UNKNOWN_CATEGORY),
      csvEscape(rule.subcategory || UNKNOWN_SUBCATEGORY),
      st?.count ?? 0,
      (st?.spend ?? 0).toFixed(2),
      csvEscape(st ? Array.from(st.samples).join(' | ') : ''),
    ].join(',');
  });

  return [header, ...rows].join('\n');
}

/**
 * Exports unique original Payee strings aggregated and sorted by TotalSpend descending
 * so an external AI agent can prioritize the highest-dollar payees first.
 */
export function buildPayeesBySpendCsv(
  transactions: CategorizedTransaction[],
  excludePayments: boolean
): string {
  const payees = computePayeesBySpend(transactions, excludePayments);
  const header = [
    'Payee',
    'TotalSpend',
    'TransactionCount',
    'Category',
    'Subcategory',
    'MatchedPattern',
    'OverriddenCount',
    'FirstYear',
    'LastYear',
  ].join(',');

  const rows = payees.map((p) =>
    [
      csvEscape(p.payee),
      p.totalSpend.toFixed(2),
      p.transactionCount,
      csvEscape(p.category),
      csvEscape(p.subcategory),
      csvEscape(p.matchedPattern || ''),
      p.overriddenCount,
      p.firstYear,
      p.lastYear,
    ].join(',')
  );

  return [header, ...rows].join('\n');
}

/**
 * Generates instructions for an external AI assistant to extend payee-mappings.csv
 * using payees-by-spend.csv and categories.csv.
 */
export function buildAiMappingInstructions(params: {
  totalPayees: number;
  unmappedPayees: number;
  unmappedSpend: number;
  ruleCount: number;
}): string {
  const formattedUnmappedSpend = params.unmappedSpend.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return `# AI Assistant Instructions: Extending payee-mappings.csv

## Goal
Extend the user's \`payee-mappings.csv\` file so that unmapped credit card payees in \`payees-by-spend.csv\` are accurately categorized using the smallest reliable matching pattern and valid categories from \`categories.csv\`.

## Summary of Current Workspace
- Unique Payees: ${params.totalPayees.toLocaleString()}
- Unmapped Payees (Category = Unknown): ${params.unmappedPayees.toLocaleString()} ($${formattedUnmappedSpend} total spend)
- Existing Pattern Rules: ${params.ruleCount.toLocaleString()}

## Companion Files Provided
1. \`payees-by-spend.csv\` — All unique original payee strings **sorted strictly by \`TotalSpend\` descending** (highest dollar value first). Focus on rows where \`Category\` is \`Unknown\`, starting from the top of the file so you map the highest-impact spend first, while also using the already-mapped rows to verify that new patterns do not cause collisions.
2. \`payee-mappings.csv\` — Current pattern mapping rules with columns:
   \`Pattern,MatchType,Priority,Category,Subcategory\`
   (Optional informational columns like \`MatchCount\`, \`TotalSpend\`, \`SamplePayees\` may be omitted or left blank on new rows—see CSV formatting rules below.)
3. \`categories.csv\` — Complete list of valid \`Category,Subcategory\` pairs configured by the user.

## How Matching Works
- Each transaction's original \`Payee\` string is tested against rules in \`payee-mappings.csv\`.
- Rules are evaluated by **\`Priority\` ascending** (lower numbers run first; default \`50\`).
- At equal \`Priority\`, **longer \`Pattern\` values match before shorter ones**.
- If two rules have the exact same \`Priority\` and \`Pattern\` length, **CSV row order** breaks the tie (first matching row wins).
- \`MatchType\` supports:
  - \`contains\` *(default & recommended)* — case-insensitive substring match
  - \`startsWith\` — case-insensitive prefix match
  - \`exact\` — case-insensitive full string match
  - \`regex\` — case-insensitive regular expression

## Guidelines for Writing New Rules
1. **Use the smallest reliable pattern**: Strip store numbers, city/state suffixes, dates, and reference IDs so one concise pattern covers all locations/variants of a merchant.
   - Example: \`WESTJET 883821542398020CALGARY AB\` -> Pattern: \`WESTJET\`
   - Example: \`TRADER JOES #142 SEATTLE WA\` -> Pattern: \`TRADER JOE\`
   - Example: \`AMZN MKTP US*2K8X91\` -> Pattern: \`AMZN\`
2. **Never match on payment wrappers or processors**: Bank descriptors frequently prepend or append payment wrappers such as \`(GOOGLE PAY)\`, \`(GOOGLE\`, \`PAYPAL *\`, \`SQ *\`, \`SP*\`, \`STRIPE\`, or \`APPLE PAY\`.
   - Never create broad \`contains\` rules for generic processors (e.g., \`GOOGLE\`, \`PAYPAL\`, \`SQ *\`), as they will hijack unrelated restaurants, retailers, and service providers.
   - Strip the wrapper to target the underlying merchant name instead (e.g., \`PAYPAL *STEAM GAMES\` -> \`STEAM GAMES\`). For genuine Google or Apple charges, use specific patterns (e.g., \`GOOGLE*GOOGLEPLAY\`, \`GOOGLE *Google Store\`) or \`startsWith\`.
3. **Test every candidate pattern against *all* payees in \`payees-by-spend.csv\`**:
   - Before adding a rule, check every row in \`payees-by-spend.csv\` (both \`Unknown\` and already-categorized payees) that matches your candidate pattern.
   - Ensure the pattern does not accidentally match inside unrelated words or hijack previously mapped payees (for example, \`UBER\` matching \`SQ *CAFE HUBERT\`, or \`RONA\` matching \`GIRONA\`).
   - Prefer \`startsWith\` when a merchant name reliably appears at the beginning of the string, or \`regex\` with word boundaries (e.g., \`\\bUBER\\b\`) when a short word could appear inside other words.
   - Use a lower \`Priority\` number (e.g., \`40\`) for specific exceptions (such as \`COSTCO GAS\`) so they evaluate before broader rules (\`COSTCO\` at \`50\`).
4. **Match exact categories from \`categories.csv\`**: Always pick a \`Category\` and \`Subcategory\` pair that exists verbatim in \`categories.csv\`. Only suggest a new category/subcategory if none fit, and clearly note any additions for the user.
5. **Audit and preserve existing rules**:
   - Validate all existing rows in \`payee-mappings.csv\` against \`categories.csv\`. If any existing rule uses a stale or renamed \`Category\`/\`Subcategory\` pair, update it to the current valid pair in \`categories.csv\` and note the fix.
   - Otherwise, keep all existing rules intact unless refining a broken or overly broad pattern.
6. **Do not include \`Unknown\` rows**: Only include rules with an assigned \`Category\` and \`Subcategory\`. Leave genuinely ambiguous merchants (e.g., generic personal transfers or unidentifiable codes) unmapped in \`payee-mappings.csv\`.

## Expected Output
1. **Updated \`payee-mappings.csv\` file** (downloadable CSV block or attachment):
   - Use columns \`Pattern,MatchType,Priority,Category,Subcategory\` (or preserve the existing optional \`MatchCount,TotalSpend,SamplePayees\` header if present, ensuring every row has the exact same number of columns by adding trailing commas \`,,,\` to new rows if needed).
   - Ensure all fields containing commas are properly double-quoted.
2. **Brief Verification Summary** alongside the file:
   - Total newly mapped payees and total dollar spend covered.
   - Confirmation that **0 previously categorized payees** were unintentionally reclassified.
   - A short list of top high-spend \`Unknown\` payees intentionally left unmapped due to ambiguity (with suggested mappings if the user confirms them).

Once generated, the user can upload the updated \`payee-mappings.csv\` directly on the **Import & Export** page in Spending Explorer.
`;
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

    const payeeCol = findHeader(['Pattern', 'Payee', 'Merchant']);
    const catCol = findHeader(['Category', 'Categories']);
    const subCol = findHeader(['Subcategory', 'Subcategories', 'Sub-category', 'Sub Category']);

    if (payeeCol) {
      return {
        categoryCount: 0,
        subcategoryCount: 0,
        error:
          'That file has a Pattern / Payee column (it looks like payee-mappings.csv). Upload a Category,Subcategory CSV here.',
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

    const patternCol = findHeader([
      'Pattern',
      'Payee',
      'Merchant',
      'Name',
    ]);
    const matchTypeCol = findHeader(['MatchType', 'Type']);
    const priorityCol = findHeader(['Priority', 'Pri']);
    const catCol = findHeader(['Category']);
    const subCol = findHeader(['Subcategory', 'Sub-category', 'Sub Category']);

    if (!patternCol || !catCol) {
      return {
        entries: [],
        error:
          'Could not find Pattern (or Payee) and Category columns in the uploaded CSV.',
      };
    }

    const entries: PayeeMappingEntry[] = [];
    for (const row of parsed.data) {
      const pattern = (row[patternCol] || '').trim();
      if (!pattern) continue;
      const category = (row[catCol] || UNKNOWN_CATEGORY).trim() || UNKNOWN_CATEGORY;
      if (category.toLowerCase() === UNKNOWN_CATEGORY.toLowerCase()) continue;
      const subcategory =
        (subCol ? row[subCol] : '')?.trim() || 'General';
      const matchType =
        (matchTypeCol ? normalizeMatchType(row[matchTypeCol]) : undefined) || 'contains';
      const rawPri = priorityCol ? Number(row[priorityCol]) : NaN;
      const priority = Number.isFinite(rawPri) && rawPri > 0 ? rawPri : 50;

      entries.push({ pattern, matchType, priority, category, subcategory });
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
      } else if (Array.isArray(parsed.rules)) {
        rawList = parsed.rules;
      } else if (Array.isArray(parsed.payees)) {
        rawList = parsed.payees;
      }
    } else if (Array.isArray(parsed)) {
      rawList = parsed;
    }

    const entries: PayeeMappingEntry[] = rawList
      .map((m) => {
        const pattern = String(
          m.pattern || m.Pattern || m.payee || m.Payee || m.merchant || ''
        ).trim();
        const category = String(m.category || m.Category || UNKNOWN_CATEGORY).trim();
        const subcategory = String(
          m.subcategory ||
            m.Subcategory ||
            (category.toLowerCase() === UNKNOWN_CATEGORY.toLowerCase()
              ? UNKNOWN_SUBCATEGORY
              : 'General')
        ).trim();
        const matchType =
          normalizeMatchType(
            typeof m.matchType === 'string'
              ? m.matchType
              : typeof m.MatchType === 'string'
              ? m.MatchType
              : undefined
          ) || 'contains';
        const rawPri = Number(m.priority ?? m.Priority);
        const priority = Number.isFinite(rawPri) && rawPri > 0 ? rawPri : 50;
        return { pattern, matchType, priority, category, subcategory };
      })
      .filter((e) => e.pattern && e.category.toLowerCase() !== UNKNOWN_CATEGORY.toLowerCase());

    if (entries.length === 0 && !importedCategoriesConfig) {
      return {
        entries: [],
        error: 'No payee pattern mappings found in uploaded file.',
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
