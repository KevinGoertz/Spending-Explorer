import { describe, expect, it } from 'vitest';
import {
  CategoryConfig,
  CategorizedTransaction,
  PayeeCategoryMapping,
  Transaction,
} from '../types/finance';
import {
  categorizeTransactions,
  computeAnnualSummaries,
  computeMonthlyBreakdown,
  computeMonthlyCategorySeries,
  computePayeesBySpend,
  computeYearCategoryBreakdown,
  filterActiveSpending,
  findMatchingMappingRule,
  formatCompactCurrency,
  formatCurrency,
  mergeCategoriesIntoConfig,
  sortMappingRules,
  testPatternMatches,
  UNKNOWN_CATEGORY,
  UNKNOWN_SUBCATEGORY,
} from './categorizer';

const SAMPLE_CATEGORIES: CategoryConfig = {
  version: 1,
  updatedAt: '2026-01-01T00:00:00.000Z',
  categories: [
    {
      id: 'food',
      name: 'Food & Dining',
      subcategories: ['Groceries & Supermarkets', 'Restaurants & Dining Out'],
    },
    {
      id: 'transport',
      name: 'Transportation',
      subcategories: ['Gas & EV Charging', 'Rideshare & Taxi'],
    },
    {
      id: 'travel',
      name: 'Travel & Lodging',
      subcategories: ['Airlines & Flights'],
    },
  ],
};

function makeTx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 'tx-1',
    date: '2025-05-15',
    year: 2025,
    month: 5,
    description: 'TRADER JOES #142 SEATTLE WA',
    amount: 64.5,
    isPaymentOrCredit: false,
    cardName: 'VISA',
    sourceFile: 'visa.csv',
    sourcePath: 'VISA/2025/visa.csv',
    ...overrides,
  };
}

describe('testPatternMatches', () => {
  it('matches contains case-insensitively by default', () => {
    expect(
      testPatternMatches({ pattern: 'trader joe', matchType: 'contains' }, 'TRADER JOES #142')
    ).toBe(true);
    expect(
      testPatternMatches({ pattern: 'COSTCO', matchType: 'contains' }, 'TRADER JOES #142')
    ).toBe(false);
  });

  it('respects caseSensitive when enabled', () => {
    expect(
      testPatternMatches(
        { pattern: 'Trader', matchType: 'contains', caseSensitive: true },
        'TRADER JOES'
      )
    ).toBe(false);
    expect(
      testPatternMatches(
        { pattern: 'TRADER', matchType: 'contains', caseSensitive: true },
        'TRADER JOES'
      )
    ).toBe(true);
  });

  it('supports startsWith, exact, and regex match types', () => {
    expect(
      testPatternMatches({ pattern: 'WESTJET', matchType: 'startsWith' }, 'WESTJET 883821 CALGARY')
    ).toBe(true);
    expect(
      testPatternMatches({ pattern: 'CALGARY', matchType: 'startsWith' }, 'WESTJET 883821 CALGARY')
    ).toBe(false);

    expect(
      testPatternMatches({ pattern: 'NETFLIX.COM', matchType: 'exact' }, '  netflix.com  ')
    ).toBe(true);
    expect(
      testPatternMatches({ pattern: 'NETFLIX', matchType: 'exact' }, 'NETFLIX.COM')
    ).toBe(false);

    expect(
      testPatternMatches({ pattern: '\\bUBER\\b', matchType: 'regex' }, 'UBER TRIP HELP')
    ).toBe(true);
    expect(
      testPatternMatches({ pattern: '\\bUBER\\b', matchType: 'regex' }, 'SQ *CAFE HUBERT')
    ).toBe(false);
  });

  it('returns false safely for empty inputs or malformed regex', () => {
    expect(testPatternMatches({ pattern: '   ', matchType: 'contains' }, 'COSTCO')).toBe(false);
    expect(testPatternMatches({ pattern: 'COSTCO', matchType: 'contains' }, '  ')).toBe(false);
    expect(testPatternMatches({ pattern: '[unclosed', matchType: 'regex' }, 'COSTCO')).toBe(false);
  });
});

describe('sortMappingRules & findMatchingMappingRule', () => {
  it('prioritizes lower priority numbers, then longer patterns, then alphabetical order', () => {
    const rules: PayeeCategoryMapping[] = [
      {
        id: 'r-costco',
        pattern: 'COSTCO',
        matchType: 'contains',
        priority: 50,
        category: 'Food & Dining',
        subcategory: 'Groceries & Supermarkets',
      },
      {
        id: 'r-costco-gas',
        pattern: 'COSTCO GAS',
        matchType: 'contains',
        priority: 40,
        category: 'Transportation',
        subcategory: 'Gas & EV Charging',
      },
      {
        id: 'r-costco-pharma',
        pattern: 'COSTCO PHARMACY',
        matchType: 'contains',
        priority: 50,
        category: 'Health & Medical',
        subcategory: 'Pharmacy',
      },
    ];

    const sorted = sortMappingRules(rules);
    expect(sorted.map((r) => r.id)).toEqual(['r-costco-gas', 'r-costco-pharma', 'r-costco']);

    expect(findMatchingMappingRule('COSTCO GAS #0012', sorted)?.id).toBe('r-costco-gas');
    expect(findMatchingMappingRule('COSTCO PHARMACY #0012', sorted)?.id).toBe('r-costco-pharma');
    expect(findMatchingMappingRule('COSTCO WHSE #0012', sorted)?.id).toBe('r-costco');
  });
});

describe('categorizeTransactions', () => {
  const rules: PayeeCategoryMapping[] = [
    {
      id: 'rule-tj',
      pattern: 'TRADER JOE',
      matchType: 'contains',
      priority: 50,
      category: 'Food & Dining',
      subcategory: 'Groceries & Supermarkets',
    },
    {
      id: 'rule-stale',
      pattern: 'WESTJET',
      matchType: 'contains',
      priority: 50,
      category: 'Travel & Lodging',
      subcategory: 'Removed Subcategory',
    },
  ];

  it('categorizes matching rules, preserves manual overrides, and falls back to Unknown', () => {
    const txs: Transaction[] = [
      makeTx({ id: 'tx-rule', description: 'TRADER JOES #142' }),
      makeTx({
        id: 'tx-override',
        description: 'TRADER JOES #142',
        manualCategory: 'Food & Dining',
        manualSubcategory: 'Restaurants & Dining Out',
      }),
      makeTx({
        id: 'tx-override-unknown',
        description: 'TRADER JOES #142',
        manualCategory: UNKNOWN_CATEGORY,
        manualSubcategory: UNKNOWN_SUBCATEGORY,
      }),
      makeTx({ id: 'tx-unmapped', description: 'MYSTERY CORNER STORE' }),
      makeTx({ id: 'tx-stale-sub', description: 'WESTJET 883821542' }),
    ];

    const result = categorizeTransactions(txs, rules, SAMPLE_CATEGORIES);

    expect(result[0]).toMatchObject({
      category: 'Food & Dining',
      subcategory: 'Groceries & Supermarkets',
      mappingSource: 'rule',
      isOverridden: false,
      matchedRuleId: 'rule-tj',
      matchedPattern: 'TRADER JOE',
    });

    expect(result[1]).toMatchObject({
      category: 'Food & Dining',
      subcategory: 'Restaurants & Dining Out',
      mappingSource: 'manual',
      isOverridden: true,
      matchedRuleId: 'rule-tj',
    });

    expect(result[2]).toMatchObject({
      category: UNKNOWN_CATEGORY,
      subcategory: UNKNOWN_SUBCATEGORY,
      mappingSource: 'unknown',
      isOverridden: true,
    });

    expect(result[3]).toMatchObject({
      category: UNKNOWN_CATEGORY,
      subcategory: UNKNOWN_SUBCATEGORY,
      mappingSource: 'unknown',
      isOverridden: false,
    });

    // Stale subcategory falls back to first valid subcategory in category
    expect(result[4]).toMatchObject({
      category: 'Travel & Lodging',
      subcategory: 'Airlines & Flights',
      mappingSource: 'rule',
    });
  });
});

describe('analytics & aggregation helpers', () => {
  const sampleCategorized: CategorizedTransaction[] = [
    {
      ...makeTx({ id: '1', date: '2024-01-10', year: 2024, month: 1, amount: 100, description: 'TRADER JOES' }),
      category: 'Food & Dining',
      subcategory: 'Groceries & Supermarkets',
      mappingSource: 'rule',
      isOverridden: false,
      matchedRuleId: 'r1',
      matchedPattern: 'TRADER JOE',
    },
    {
      ...makeTx({ id: '2', date: '2024-02-12', year: 2024, month: 2, amount: -25, description: 'TRADER JOES REFUND' }),
      category: 'Food & Dining',
      subcategory: 'Groceries & Supermarkets',
      mappingSource: 'rule',
      isOverridden: false,
      matchedRuleId: 'r1',
      matchedPattern: 'TRADER JOE',
    },
    {
      ...makeTx({
        id: '3',
        date: '2024-02-20',
        year: 2024,
        month: 2,
        amount: -500,
        description: 'PAYMENT - THANK YOU',
        isPaymentOrCredit: true,
      }),
      category: UNKNOWN_CATEGORY,
      subcategory: UNKNOWN_SUBCATEGORY,
      mappingSource: 'unknown',
      isOverridden: false,
    },
    {
      ...makeTx({ id: '4', date: '2026-03-05', year: 2026, month: 3, amount: 150, description: 'LOCAL CAFE' }),
      category: UNKNOWN_CATEGORY,
      subcategory: UNKNOWN_SUBCATEGORY,
      mappingSource: 'unknown',
      isOverridden: false,
    },
  ];

  it('filterActiveSpending excludes payments when excludePayments=true and preserves refunds', () => {
    const active = filterActiveSpending(sampleCategorized, true);
    expect(active.map((t) => t.id)).toEqual(['1', '2', '4']);
    expect(filterActiveSpending(sampleCategorized, false)).toHaveLength(4);
  });

  it('computeAnnualSummaries fills contiguous years and nets refunds against spend', () => {
    const summaries = computeAnnualSummaries(sampleCategorized, true);
    expect(summaries.map((s) => s.year)).toEqual([2024, 2025, 2026]);
    expect(summaries[0]).toMatchObject({
      year: 2024,
      totalSpend: 75,
      mappedSpend: 75,
      unknownSpend: 0,
      transactionCount: 2,
      yoyDeltaPct: null,
    });
    expect(summaries[1]).toMatchObject({
      year: 2025,
      totalSpend: 0,
      transactionCount: 0,
    });
    expect(summaries[2]).toMatchObject({
      year: 2026,
      totalSpend: 150,
      unknownSpend: 150,
      unknownCount: 1,
      yoyDeltaPct: 100,
    });
  });

  it('computeYearCategoryBreakdown supports month filter and keeps Unknown last', () => {
    const full2024 = computeYearCategoryBreakdown(sampleCategorized, 2024, true, null);
    expect(full2024).toHaveLength(1);
    expect(full2024[0].totalSpend).toBe(75);
    expect(full2024[0].subcategories[0].pctOfYear).toBeCloseTo(100);

    const jan2024 = computeYearCategoryBreakdown(sampleCategorized, 2024, true, 1);
    expect(jan2024[0].totalSpend).toBe(100);
  });

  it('computeMonthlyBreakdown returns 12 months with accurate totals', () => {
    const months = computeMonthlyBreakdown(sampleCategorized, 2024, true);
    expect(months).toHaveLength(12);
    expect(months[0]).toMatchObject({ month: 1, label: 'Jan', totalSpend: 100, count: 1 });
    expect(months[1]).toMatchObject({ month: 2, label: 'Feb', totalSpend: -25, count: 1 });
  });

  it('computeMonthlyCategorySeries produces contiguous monthly buckets across years', () => {
    const series = computeMonthlyCategorySeries(sampleCategorized, true);
    expect(series.months[0].key).toBe('2024-01');
    expect(series.months[series.months.length - 1].key).toBe('2026-03');
    expect(series.months).toHaveLength(27);
    expect(series.categories.map((c) => c.category)).toEqual(['Food & Dining', 'Unknown']);
  });

  it('computePayeesBySpend sorts strictly by totalSpend descending', () => {
    const payees = computePayeesBySpend(sampleCategorized, true);
    expect(payees.map((p) => p.payee)).toEqual([
      'LOCAL CAFE',
      'TRADER JOES',
      'TRADER JOES REFUND',
    ]);
    expect(payees[0].totalSpend).toBe(150);
  });
});

describe('mergeCategoriesIntoConfig & formatting', () => {
  it('merges new categories and subcategories case-insensitively and ignores Unknown', () => {
    const { next, addedCategories, addedSubcategories } = mergeCategoriesIntoConfig(
      SAMPLE_CATEGORIES,
      [
        { category: 'food & dining', subcategory: 'Coffee & Bakery' },
        { category: 'Pets', subcategory: 'Veterinary' },
        { category: 'Unknown', subcategory: 'Unknown' },
      ]
    );

    expect(addedCategories).toBe(1);
    expect(addedSubcategories).toBe(2);
    expect(next.categories.find((c) => c.name === 'Food & Dining')?.subcategories).toContain(
      'Coffee & Bakery'
    );
    expect(next.categories.find((c) => c.name === 'Pets')?.subcategories).toEqual(['Veterinary']);
  });

  it('formats currency and compact currency cleanly without negative zero', () => {
    expect(formatCurrency(-0)).toBe('$0');
    expect(formatCurrency(1234.6)).toBe('$1,235');
    expect(formatCompactCurrency(2500)).toBe('$2.5K');
    expect(formatCompactCurrency(450)).toBe('$450');
  });
});
