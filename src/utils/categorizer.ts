import {
  AnnualSummary,
  CategorizedTransaction,
  CategoryBreakdown,
  CategoryConfig,
  MonthlyCategoryPoint,
  MonthlyCategorySeries,
  PayeeCategoryMapping,
  PayeeSpendSummary,
  Transaction,
} from '../types/finance';

export const UNKNOWN_CATEGORY = 'Unknown';
export const UNKNOWN_SUBCATEGORY = 'Unknown';

export function testPatternMatches(
  rule: Pick<PayeeCategoryMapping, 'pattern' | 'matchType' | 'caseSensitive'>,
  rawPayee: string
): boolean {
  const pat = rule.pattern.trim();
  if (!pat) return false;

  const target = rawPayee.trim();
  if (!target) return false;

  if (rule.matchType === 'regex') {
    try {
      const flags = rule.caseSensitive ? '' : 'i';
      const rx = new RegExp(pat, flags);
      return rx.test(target);
    } catch {
      return false;
    }
  }

  const needle = rule.caseSensitive ? pat : pat.toUpperCase();
  const hay = rule.caseSensitive ? target : target.toUpperCase();
  switch (rule.matchType) {
    case 'exact':
      return hay === needle;
    case 'startsWith':
      return hay.startsWith(needle);
    case 'contains':
    default:
      return hay.includes(needle);
  }
}

export function sortMappingRules(mappings: PayeeCategoryMapping[]): PayeeCategoryMapping[] {
  return [...mappings].sort(
    (a, b) =>
      a.priority - b.priority ||
      b.pattern.length - a.pattern.length ||
      a.pattern.localeCompare(b.pattern, undefined, { sensitivity: 'base' })
  );
}

export function findMatchingMappingRule(
  rawPayee: string,
  sortedMappings: PayeeCategoryMapping[]
): PayeeCategoryMapping | undefined {
  const trimmed = rawPayee.trim();
  if (!trimmed) return undefined;
  for (const rule of sortedMappings) {
    if (testPatternMatches(rule, trimmed)) {
      return rule;
    }
  }
  return undefined;
}

export function categorizeTransactions(
  transactions: Transaction[],
  mappings: PayeeCategoryMapping[],
  categoryConfig: CategoryConfig
): CategorizedTransaction[] {
  const sortedRules = sortMappingRules(mappings);

  // Build valid category/subcategory lookup so stale mappings don't orphan categories
  const validCategories = new Map<string, Set<string>>();
  for (const cat of categoryConfig.categories) {
    validCategories.set(cat.name, new Set(cat.subcategories));
  }

  const resolveCategoryPair = (
    catName: string | undefined,
    subName: string | undefined
  ): { category: string; subcategory: string; valid: boolean } => {
    if (!catName || catName === UNKNOWN_CATEGORY) {
      return { category: UNKNOWN_CATEGORY, subcategory: UNKNOWN_SUBCATEGORY, valid: false };
    }
    const subs = validCategories.get(catName);
    if (!subs) {
      return {
        category: catName,
        subcategory: subName || 'General',
        valid: true,
      };
    }
    if (subName && subs.has(subName)) {
      return { category: catName, subcategory: subName, valid: true };
    }
    const firstSub = Array.from(subs)[0] || 'General';
    return { category: catName, subcategory: firstSub, valid: true };
  };

  return transactions.map((tx) => {
    const matched = findMatchingMappingRule(tx.description, sortedRules);

    if (tx.manualCategory) {
      if (tx.manualCategory === UNKNOWN_CATEGORY) {
        return {
          ...tx,
          category: UNKNOWN_CATEGORY,
          subcategory: UNKNOWN_SUBCATEGORY,
          mappingSource: 'unknown',
          isOverridden: true,
          matchedRuleId: matched?.id,
          matchedPattern: matched?.pattern,
        };
      }
      const resolved = resolveCategoryPair(tx.manualCategory, tx.manualSubcategory);
      return {
        ...tx,
        category: resolved.category,
        subcategory: resolved.subcategory,
        mappingSource: 'manual',
        isOverridden: true,
        matchedRuleId: matched?.id,
        matchedPattern: matched?.pattern,
      };
    }

    if (matched) {
      const resolved = resolveCategoryPair(matched.category, matched.subcategory);
      if (resolved.valid) {
        return {
          ...tx,
          category: resolved.category,
          subcategory: resolved.subcategory,
          mappingSource: 'rule',
          isOverridden: false,
          matchedRuleId: matched.id,
          matchedPattern: matched.pattern,
        };
      }
    }

    // Strict default: until mapped, everything maps to Unknown
    return {
      ...tx,
      category: UNKNOWN_CATEGORY,
      subcategory: UNKNOWN_SUBCATEGORY,
      mappingSource: 'unknown',
      isOverridden: false,
    };
  });
}

export function filterActiveSpending(
  transactions: CategorizedTransaction[],
  excludePayments: boolean
): CategorizedTransaction[] {
  return transactions.filter((tx) => {
    if (excludePayments && tx.isPaymentOrCredit) return false;
    return true;
  });
}

export function computeAnnualSummaries(
  transactions: CategorizedTransaction[],
  excludePayments = true
): AnnualSummary[] {
  const active = filterActiveSpending(transactions, excludePayments);
  const byYear = new Map<number, CategorizedTransaction[]>();

  for (const tx of active) {
    const arr = byYear.get(tx.year);
    if (arr) {
      arr.push(tx);
    } else {
      byYear.set(tx.year, [tx]);
    }
  }

  const years = Array.from(byYear.keys()).sort((a, b) => a - b);
  if (years.length === 0) return [];

  // Fill contiguous years between minYear and maxYear so any year gaps are visible
  const minYear = years[0];
  const maxYear = years[years.length - 1];
  const summaries: AnnualSummary[] = [];

  let prevTotal: number | null = null;
  for (let y = minYear; y <= maxYear; y++) {
    const list = byYear.get(y) || [];
    let totalSpend = 0;
    let unknownSpend = 0;
    let unknownCount = 0;
    let mappedSpend = 0;
    let mappedCount = 0;

    for (const tx of list) {
      totalSpend += tx.amount;
      if (tx.category === UNKNOWN_CATEGORY) {
        unknownSpend += tx.amount;
        unknownCount += 1;
      } else {
        mappedSpend += tx.amount;
        mappedCount += 1;
      }
    }

    const yoyDeltaPct =
      prevTotal !== null && prevTotal > 0
        ? ((totalSpend - prevTotal) / prevTotal) * 100
        : null;

    summaries.push({
      year: y,
      totalSpend,
      transactionCount: list.length,
      unknownSpend,
      unknownCount,
      mappedSpend,
      mappedCount,
      yoyDeltaPct,
    });

    prevTotal = totalSpend > 0 ? totalSpend : prevTotal;
  }

  return summaries;
}

export function computeYearCategoryBreakdown(
  transactions: CategorizedTransaction[],
  year: number,
  excludePayments = true,
  month: number | null = null
): CategoryBreakdown[] {
  const active = filterActiveSpending(transactions, excludePayments).filter(
    (tx) => tx.year === year && (month === null || tx.month === month)
  );

  const yearTotal = active.reduce((sum, tx) => sum + tx.amount, 0);
  const catMap = new Map<
    string,
    {
      total: number;
      count: number;
      subs: Map<string, { total: number; count: number }>;
    }
  >();

  for (const tx of active) {
    let catEntry = catMap.get(tx.category);
    if (!catEntry) {
      catEntry = { total: 0, count: 0, subs: new Map() };
      catMap.set(tx.category, catEntry);
    }
    catEntry.total += tx.amount;
    catEntry.count += 1;

    let subEntry = catEntry.subs.get(tx.subcategory);
    if (!subEntry) {
      subEntry = { total: 0, count: 0 };
      catEntry.subs.set(tx.subcategory, subEntry);
    }
    subEntry.total += tx.amount;
    subEntry.count += 1;
  }

  const breakdowns: CategoryBreakdown[] = [];
  for (const [category, data] of catMap.entries()) {
    const subcategories = Array.from(data.subs.entries())
      .map(([subcategory, subData]) => ({
        subcategory,
        totalSpend: subData.total,
        transactionCount: subData.count,
        pctOfCategory: data.total !== 0 ? (subData.total / data.total) * 100 : 0,
        pctOfYear: yearTotal !== 0 ? (subData.total / yearTotal) * 100 : 0,
      }))
      .sort((a, b) => b.totalSpend - a.totalSpend);

    breakdowns.push({
      category,
      totalSpend: data.total,
      transactionCount: data.count,
      pctOfYear: yearTotal !== 0 ? (data.total / yearTotal) * 100 : 0,
      subcategories,
    });
  }

  // Sort highest spend first, keeping Unknown at bottom
  return breakdowns.sort((a, b) => {
    if (a.category === UNKNOWN_CATEGORY && b.category !== UNKNOWN_CATEGORY) return 1;
    if (b.category === UNKNOWN_CATEGORY && a.category !== UNKNOWN_CATEGORY) return -1;
    return b.totalSpend - a.totalSpend;
  });
}

export function computeMonthlyBreakdown(
  transactions: CategorizedTransaction[],
  year: number,
  excludePayments = true
): Array<{ month: number; label: string; totalSpend: number; count: number }> {
  const labels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const totals = Array.from({ length: 12 }, (_, idx) => ({
    month: idx + 1,
    label: labels[idx],
    totalSpend: 0,
    count: 0,
  }));

  const active = filterActiveSpending(transactions, excludePayments).filter(
    (tx) => tx.year === year
  );

  for (const tx of active) {
    const idx = Math.max(0, Math.min(11, tx.month - 1));
    totals[idx].totalSpend += tx.amount;
    totals[idx].count += 1;
  }

  return totals;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Builds a contiguous monthly timeline of category spending totals across the entire
 * loaded dataset (sorted chronologically, categories ranked by total spend descending
 * with Unknown placed at the end).
 */
export function computeMonthlyCategorySeries(
  transactions: CategorizedTransaction[],
  excludePayments = true
): MonthlyCategorySeries {
  const active = filterActiveSpending(transactions, excludePayments);
  if (active.length === 0) {
    return { months: [], categories: [] };
  }

  let minYm = Infinity;
  let maxYm = -Infinity;
  const monthBuckets = new Map<number, { total: number; byCat: Map<string, number> }>();
  const catTotals = new Map<string, number>();

  for (const tx of active) {
    if (!Number.isFinite(tx.year) || !Number.isFinite(tx.month)) continue;
    const m = Math.max(1, Math.min(12, tx.month));
    const ym = tx.year * 12 + (m - 1);
    if (ym < minYm) minYm = ym;
    if (ym > maxYm) maxYm = ym;

    let bucket = monthBuckets.get(ym);
    if (!bucket) {
      bucket = { total: 0, byCat: new Map<string, number>() };
      monthBuckets.set(ym, bucket);
    }
    bucket.total += tx.amount;
    bucket.byCat.set(tx.category, (bucket.byCat.get(tx.category) || 0) + tx.amount);
    catTotals.set(tx.category, (catTotals.get(tx.category) || 0) + tx.amount);
  }

  if (!Number.isFinite(minYm) || !Number.isFinite(maxYm)) {
    return { months: [], categories: [] };
  }

  const months: MonthlyCategoryPoint[] = [];
  for (let ym = minYm; ym <= maxYm; ym++) {
    const year = Math.floor(ym / 12);
    const monthIdx = ym % 12;
    const month = monthIdx + 1;
    const key = `${year}-${String(month).padStart(2, '0')}`;
    const label = `${SHORT_MONTHS[monthIdx]} ${year}`;
    const shortLabel = `${SHORT_MONTHS[monthIdx]} '${String(year).slice(-2)}`;
    const bucket = monthBuckets.get(ym);
    const byCategory: Record<string, number> = {};
    if (bucket) {
      for (const [cat, amt] of bucket.byCat.entries()) {
        byCategory[cat] = amt;
      }
    }
    months.push({
      key,
      year,
      month,
      label,
      shortLabel,
      totalSpend: bucket?.total || 0,
      byCategory,
    });
  }

  const monthCount = Math.max(1, months.length);
  const categories = Array.from(catTotals.entries())
    .map(([category, totalSpend]) => ({
      category,
      totalSpend,
      monthlyAverage: totalSpend / monthCount,
    }))
    .sort((a, b) => {
      if (a.category === UNKNOWN_CATEGORY && b.category !== UNKNOWN_CATEGORY) return 1;
      if (b.category === UNKNOWN_CATEGORY && a.category !== UNKNOWN_CATEGORY) return -1;
      return b.totalSpend - a.totalSpend;
    });

  return { months, categories };
}

/**
 * Aggregates transactions by original Payee string sorted strictly by TotalSpend descending.
 * Used both for AI assistance payee export and unmapped payee inspection.
 */
export function computePayeesBySpend(
  transactions: CategorizedTransaction[],
  excludePayments = true
): PayeeSpendSummary[] {
  const active = filterActiveSpending(transactions, excludePayments);
  const map = new Map<
    string,
    {
      payee: string;
      totalSpend: number;
      count: number;
      firstYear: number;
      lastYear: number;
      catSpend: Map<string, { category: string; subcategory: string; spend: number }>;
      matchedPattern?: string;
      matchedRuleId?: string;
      overriddenCount: number;
    }
  >();

  for (const tx of active) {
    const payee = tx.description.trim();
    if (!payee) continue;
    const key = payee.toUpperCase();
    let entry = map.get(key);
    if (!entry) {
      entry = {
        payee,
        totalSpend: 0,
        count: 0,
        firstYear: tx.year,
        lastYear: tx.year,
        catSpend: new Map(),
        matchedPattern: tx.matchedPattern,
        matchedRuleId: tx.matchedRuleId,
        overriddenCount: 0,
      };
      map.set(key, entry);
    }

    entry.totalSpend += tx.amount;
    entry.count += 1;
    if (tx.year < entry.firstYear) entry.firstYear = tx.year;
    if (tx.year > entry.lastYear) entry.lastYear = tx.year;
    if (tx.isOverridden) entry.overriddenCount += 1;
    if (!entry.matchedPattern && tx.matchedPattern) {
      entry.matchedPattern = tx.matchedPattern;
      entry.matchedRuleId = tx.matchedRuleId;
    }

    const catKey = `${tx.category}\u0000${tx.subcategory}`;
    const prevCat = entry.catSpend.get(catKey);
    if (prevCat) {
      prevCat.spend += tx.amount;
    } else {
      entry.catSpend.set(catKey, {
        category: tx.category,
        subcategory: tx.subcategory,
        spend: tx.amount,
      });
    }
  }

  return Array.from(map.values())
    .map((d) => {
      const topCat = Array.from(d.catSpend.values()).sort(
        (a, b) => Math.abs(b.spend) - Math.abs(a.spend)
      )[0] || { category: UNKNOWN_CATEGORY, subcategory: UNKNOWN_SUBCATEGORY };

      return {
        payee: d.payee,
        totalSpend: d.totalSpend,
        transactionCount: d.count,
        firstYear: d.firstYear,
        lastYear: d.lastYear,
        category: topCat.category,
        subcategory: topCat.subcategory,
        matchedPattern: d.matchedPattern,
        matchedRuleId: d.matchedRuleId,
        overriddenCount: d.overriddenCount,
      };
    })
    .sort((a, b) => b.totalSpend - a.totalSpend || b.transactionCount - a.transactionCount);
}

export function mergeCategoriesIntoConfig(
  current: CategoryConfig,
  pairs: Array<{ category: string; subcategory?: string }>,
  importedConfig?: CategoryConfig
): { next: CategoryConfig; addedCategories: number; addedSubcategories: number } {
  let addedCategories = 0;
  let addedSubcategories = 0;

  const cloned = current.categories.map((c) => ({
    ...c,
    subcategories: [...c.subcategories],
  }));

  const ensurePair = (rawCat: string, rawSub?: string) => {
    const catName = rawCat.trim();
    if (!catName || catName.toLowerCase() === UNKNOWN_CATEGORY.toLowerCase()) return;
    const subName = (rawSub || '').trim();

    let existing = cloned.find((c) => c.name.toLowerCase() === catName.toLowerCase());
    if (!existing) {
      const id =
        catName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') || `cat-${Date.now()}`;
      existing = {
        id,
        name: catName,
        subcategories: [subName && subName.toLowerCase() !== 'unknown' ? subName : 'General'],
      };
      cloned.push(existing);
      addedCategories += 1;
      if (subName && subName.toLowerCase() !== 'unknown') {
        addedSubcategories += 1;
      }
      return;
    }

    if (
      subName &&
      subName.toLowerCase() !== 'unknown' &&
      !existing.subcategories.some((s) => s.toLowerCase() === subName.toLowerCase())
    ) {
      existing.subcategories.push(subName);
      addedSubcategories += 1;
    }
  };

  if (importedConfig && Array.isArray(importedConfig.categories)) {
    for (const c of importedConfig.categories) {
      if (!c.name) continue;
      if (Array.isArray(c.subcategories) && c.subcategories.length > 0) {
        for (const s of c.subcategories) {
          ensurePair(c.name, s);
        }
      } else {
        ensurePair(c.name);
      }
    }
  }

  for (const p of pairs) {
    ensurePair(p.category, p.subcategory);
  }

  return {
    next: {
      ...current,
      updatedAt: new Date().toISOString(),
      categories: cloned,
    },
    addedCategories,
    addedSubcategories,
  };
}

export function formatCurrency(amount: number): string {
  const rounded = Math.round(amount);
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Object.is(rounded, -0) ? 0 : rounded);
}

export function formatCompactCurrency(amount: number): string {
  if (Math.abs(amount) >= 1000) {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(amount);
  }
  return formatCurrency(amount);
}
