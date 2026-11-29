import {
  AnnualSummary,
  CategorizedTransaction,
  CategoryBreakdown,
  CategoryConfig,
  MerchantCluster,
  PayeeAliasRule,
  PayeeCategoryMapping,
  RawPayeeCluster,
  Transaction,
} from '../types/finance';

export const UNKNOWN_CATEGORY = 'Unknown';
export const UNKNOWN_SUBCATEGORY = 'Unknown';

export function testAliasMatches(
  alias: Pick<PayeeAliasRule, 'pattern' | 'matchType' | 'caseSensitive'>,
  rawPayee: string
): boolean {
  const pat = alias.pattern.trim();
  if (!pat) return false;

  const target = rawPayee.trim();
  if (!target) return false;

  if (alias.matchType === 'regex') {
    try {
      const flags = alias.caseSensitive ? '' : 'i';
      const rx = new RegExp(pat, flags);
      return rx.test(target);
    } catch {
      return false;
    }
  }

  const needle = alias.caseSensitive ? pat : pat.toUpperCase();
  const hay = alias.caseSensitive ? target : target.toUpperCase();
  switch (alias.matchType) {
    case 'exact':
      return hay === needle;
    case 'startsWith':
      return hay.startsWith(needle);
    case 'contains':
    default:
      return hay.includes(needle);
  }
}

export function resolveNormalizedPayee(
  rawPayee: string,
  sortedAliases: PayeeAliasRule[]
): {
  normalizedPayee: string;
  aliasSource: 'alias' | 'raw';
  matchedAliasId?: string;
} {
  const trimmedRaw = rawPayee.trim();
  for (const alias of sortedAliases) {
    if (testAliasMatches(alias, trimmedRaw)) {
      const target = alias.normalizedPayee.trim();
      if (target) {
        return {
          normalizedPayee: target,
          aliasSource: 'alias',
          matchedAliasId: alias.id,
        };
      }
    }
  }
  return {
    normalizedPayee: trimmedRaw,
    aliasSource: 'raw',
  };
}

export function categorizeTransactions(
  transactions: Transaction[],
  aliases: PayeeAliasRule[],
  mappings: PayeeCategoryMapping[],
  categoryConfig: CategoryConfig
): CategorizedTransaction[] {
  const sortedAliases = [...aliases].sort(
    (a, b) => a.priority - b.priority || b.pattern.length - a.pattern.length
  );

  // Exact case-insensitive map: UPPER(NormalizedPayee) -> PayeeCategoryMapping
  const mappingLookup = new Map<string, PayeeCategoryMapping>();
  for (const m of mappings) {
    const key = m.normalizedPayee.trim().toUpperCase();
    if (key && !mappingLookup.has(key)) {
      mappingLookup.set(key, m);
    }
  }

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
    const aliasResolved = resolveNormalizedPayee(tx.description, sortedAliases);
    const normalizedMerchant = aliasResolved.normalizedPayee;

    if (tx.manualCategory) {
      if (tx.manualCategory === UNKNOWN_CATEGORY) {
        return {
          ...tx,
          normalizedMerchant,
          aliasSource: aliasResolved.aliasSource,
          matchedAliasId: aliasResolved.matchedAliasId,
          category: UNKNOWN_CATEGORY,
          subcategory: UNKNOWN_SUBCATEGORY,
          mappingSource: 'unknown',
        };
      }
      const resolved = resolveCategoryPair(tx.manualCategory, tx.manualSubcategory);
      return {
        ...tx,
        normalizedMerchant,
        aliasSource: aliasResolved.aliasSource,
        matchedAliasId: aliasResolved.matchedAliasId,
        category: resolved.category,
        subcategory: resolved.subcategory,
        mappingSource: 'manual',
      };
    }

    const matchedMapping = mappingLookup.get(normalizedMerchant.trim().toUpperCase());
    if (matchedMapping) {
      const resolved = resolveCategoryPair(
        matchedMapping.category,
        matchedMapping.subcategory
      );
      if (resolved.valid) {
        return {
          ...tx,
          normalizedMerchant,
          aliasSource: aliasResolved.aliasSource,
          matchedAliasId: aliasResolved.matchedAliasId,
          category: resolved.category,
          subcategory: resolved.subcategory,
          mappingSource: 'rule',
          matchedRuleId: matchedMapping.id,
        };
      }
    }

    // Strict default: until mapped, everything maps to Unknown
    return {
      ...tx,
      normalizedMerchant,
      aliasSource: aliasResolved.aliasSource,
      matchedAliasId: aliasResolved.matchedAliasId,
      category: UNKNOWN_CATEGORY,
      subcategory: UNKNOWN_SUBCATEGORY,
      mappingSource: 'unknown',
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

  // Sort highest spend first, keeping Unknown prominently visible (either sorted by spend or at bottom)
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

function aggregateMerchantClusters(
  list: CategorizedTransaction[]
): MerchantCluster[] {
  const map = new Map<
    string,
    {
      samples: Set<string>;
      totalSpend: number;
      count: number;
      years: Set<number>;
      cards: Set<string>;
      catCounts: Map<string, number>;
      sourceCounts: Map<'manual' | 'rule' | 'unknown', number>;
    }
  >();

  for (const tx of list) {
    const key = tx.normalizedMerchant || tx.description.toUpperCase();
    let entry = map.get(key);
    if (!entry) {
      entry = {
        samples: new Set(),
        totalSpend: 0,
        count: 0,
        years: new Set(),
        cards: new Set(),
        catCounts: new Map(),
        sourceCounts: new Map(),
      };
      map.set(key, entry);
    }
    if (entry.samples.size < 4) entry.samples.add(tx.description);
    entry.totalSpend += tx.amount;
    entry.count += 1;
    entry.years.add(tx.year);
    entry.cards.add(tx.accountName || tx.cardName);
    const catKey = `${tx.category}|||${tx.subcategory}`;
    entry.catCounts.set(catKey, (entry.catCounts.get(catKey) || 0) + 1);
    entry.sourceCounts.set(
      tx.mappingSource,
      (entry.sourceCounts.get(tx.mappingSource) || 0) + 1
    );
  }

  return Array.from(map.entries())
    .map(([normalizedMerchant, d]) => {
      const yearsActive = Array.from(d.years).sort((a, b) => a - b);
      let topCatKey = `${UNKNOWN_CATEGORY}|||${UNKNOWN_SUBCATEGORY}`;
      let topCatVotes = -1;
      for (const [k, v] of d.catCounts.entries()) {
        if (v > topCatVotes) {
          topCatVotes = v;
          topCatKey = k;
        }
      }
      const [currentCategory, currentSubcategory] = topCatKey.split('|||');
      let topSource: 'manual' | 'rule' | 'unknown' = 'unknown';
      let topSourceVotes = -1;
      for (const [s, v] of d.sourceCounts.entries()) {
        if (v > topSourceVotes) {
          topSourceVotes = v;
          topSource = s;
        }
      }

      return {
        normalizedMerchant,
        sampleDescriptions: Array.from(d.samples),
        totalSpend: d.totalSpend,
        transactionCount: d.count,
        yearsActive,
        firstYear: yearsActive[0],
        lastYear: yearsActive[yearsActive.length - 1],
        cardNames: Array.from(d.cards),
        currentCategory,
        currentSubcategory,
        mappingSource: topSource,
      };
    })
    .sort((a, b) => b.totalSpend - a.totalSpend);
}

export function computeUnmappedClusters(
  transactions: CategorizedTransaction[],
  excludePayments = true
): MerchantCluster[] {
  const unmapped = filterActiveSpending(transactions, excludePayments).filter(
    (tx) => tx.category === UNKNOWN_CATEGORY
  );
  return aggregateMerchantClusters(unmapped);
}

export function computeAllMerchantClusters(
  transactions: CategorizedTransaction[],
  excludePayments = true
): MerchantCluster[] {
  const active = filterActiveSpending(transactions, excludePayments);
  return aggregateMerchantClusters(active);
}

export function computeRawPayeeClusters(
  transactions: CategorizedTransaction[],
  excludePayments = true
): RawPayeeCluster[] {
  const active = filterActiveSpending(transactions, excludePayments);
  const map = new Map<
    string,
    {
      resolvedNormalizedPayee: string;
      aliasSource: 'alias' | 'raw';
      matchedAliasId?: string;
      totalSpend: number;
      count: number;
      years: Set<number>;
    }
  >();

  for (const tx of active) {
    const rawPayee = tx.description.trim();
    if (!rawPayee) continue;
    let entry = map.get(rawPayee);
    if (!entry) {
      entry = {
        resolvedNormalizedPayee: tx.normalizedMerchant,
        aliasSource: tx.aliasSource,
        matchedAliasId: tx.matchedAliasId,
        totalSpend: 0,
        count: 0,
        years: new Set(),
      };
      map.set(rawPayee, entry);
    }
    entry.totalSpend += tx.amount;
    entry.count += 1;
    entry.years.add(tx.year);
  }

  return Array.from(map.entries())
    .map(([rawPayee, d]) => {
      const yearsArr = Array.from(d.years).sort((a, b) => a - b);
      return {
        rawPayee,
        resolvedNormalizedPayee: d.resolvedNormalizedPayee,
        aliasSource: d.aliasSource,
        matchedAliasId: d.matchedAliasId,
        totalSpend: d.totalSpend,
        transactionCount: d.count,
        firstYear: yearsArr[0],
        lastYear: yearsArr[yearsArr.length - 1],
      };
    })
    .sort((a, b) => b.totalSpend - a.totalSpend);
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
