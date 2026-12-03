import { describe, expect, it } from 'vitest';
import { CategorizedTransaction, CategoryConfig, MappingConfig } from '../types/finance';
import { UNKNOWN_CATEGORY, UNKNOWN_SUBCATEGORY } from './categorizer';
import {
  buildAiMappingInstructions,
  buildCategoriesCsv,
  buildPayeeMappingCsv,
  buildPayeesBySpendCsv,
  parseCategoriesFile,
  parsePayeeMappingFile,
} from './payeeMappingFile';

const CATEGORY_CONFIG: CategoryConfig = {
  version: 1,
  updatedAt: '2026-01-01T00:00:00.000Z',
  categories: [
    {
      id: 'food',
      name: 'Food & Dining',
      subcategories: ['Groceries & Supermarkets', 'Coffee, Bakery & Snacks'],
    },
    {
      id: 'shopping',
      name: 'Shopping & Retail',
      subcategories: ['General Merchandise'],
    },
  ],
};

const MAPPING_CONFIG: MappingConfig = {
  version: 1,
  updatedAt: '2026-01-01T00:00:00.000Z',
  mappings: [
    {
      id: 'rule-1',
      pattern: 'TRADER JOE',
      matchType: 'contains',
      priority: 50,
      category: 'Food & Dining',
      subcategory: 'Groceries & Supermarkets',
    },
    {
      id: 'rule-2',
      pattern: 'COFFEE, TEA & CO',
      matchType: 'exact',
      priority: 40,
      category: 'Food & Dining',
      subcategory: 'Coffee, Bakery & Snacks',
    },
  ],
};

const SAMPLE_TXS: CategorizedTransaction[] = [
  {
    id: 'tx-1',
    date: '2025-08-01',
    year: 2025,
    month: 8,
    description: 'TRADER JOES #142',
    amount: 92.5,
    isPaymentOrCredit: false,
    cardName: 'VISA',
    sourceFile: 'visa.csv',
    sourcePath: 'visa.csv',
    category: 'Food & Dining',
    subcategory: 'Groceries & Supermarkets',
    mappingSource: 'rule',
    isOverridden: false,
    matchedRuleId: 'rule-1',
    matchedPattern: 'TRADER JOE',
  },
  {
    id: 'tx-2',
    date: '2025-08-03',
    year: 2025,
    month: 8,
    description: 'BIG UNMAPPED VENDOR',
    amount: 420.0,
    isPaymentOrCredit: false,
    cardName: 'VISA',
    sourceFile: 'visa.csv',
    sourcePath: 'visa.csv',
    category: UNKNOWN_CATEGORY,
    subcategory: UNKNOWN_SUBCATEGORY,
    mappingSource: 'unknown',
    isOverridden: false,
  },
];

describe('payeeMappingFile exports & imports', () => {
  it('exports and re-imports payee-mappings.csv with proper escaping and priority sorting', () => {
    const csv = buildPayeeMappingCsv(SAMPLE_TXS, MAPPING_CONFIG, true);
    expect(csv).toContain('"COFFEE, TEA & CO",exact,40,Food & Dining,"Coffee, Bakery & Snacks"');
    expect(csv).toContain('TRADER JOE,contains,50,Food & Dining,Groceries & Supermarkets,1,92.50,TRADER JOES #142');

    const parsed = parsePayeeMappingFile('payee-mappings.csv', csv);
    expect(parsed.error).toBeUndefined();
    expect(parsed.entries).toHaveLength(2);
    expect(parsed.entries[0]).toEqual({
      pattern: 'COFFEE, TEA & CO',
      matchType: 'exact',
      priority: 40,
      category: 'Food & Dining',
      subcategory: 'Coffee, Bakery & Snacks',
    });
  });

  it('ignores Unknown rows and supports JSON mapping files', () => {
    const json = JSON.stringify({
      categoriesConfig: CATEGORY_CONFIG,
      mappings: [
        { pattern: 'AMZN', matchType: 'startsWith', priority: 30, category: 'Shopping & Retail', subcategory: 'General Merchandise' },
        { pattern: 'IGNORE ME', category: 'Unknown', subcategory: 'Unknown' },
      ],
    });

    const parsed = parsePayeeMappingFile('mappings.json', json);
    expect(parsed.error).toBeUndefined();
    expect(parsed.importedCategoriesConfig?.categories).toHaveLength(2);
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.entries[0]).toMatchObject({
      pattern: 'AMZN',
      matchType: 'startsWith',
      priority: 30,
    });
  });

  it('exports payees-by-spend.csv sorted highest spend first', () => {
    const csv = buildPayeesBySpendCsv(SAMPLE_TXS, true);
    const lines = csv.split('\n');
    expect(lines[0]).toBe(
      'Payee,TotalSpend,TransactionCount,Category,Subcategory,MatchedPattern,OverriddenCount,FirstYear,LastYear'
    );
    expect(lines[1].startsWith('BIG UNMAPPED VENDOR,420.00')).toBe(true);
    expect(lines[2].startsWith('TRADER JOES #142,92.50')).toBe(true);
  });

  it('exports and re-imports categories.csv and rejects payee-mapping CSVs', () => {
    const csv = buildCategoriesCsv(CATEGORY_CONFIG);
    const parsed = parseCategoriesFile('categories.csv', csv);
    expect(parsed.error).toBeUndefined();
    expect(parsed.categoryCount).toBe(2);
    expect(parsed.subcategoryCount).toBe(3);

    const wrongFile = parseCategoriesFile(
      'payee-mappings.csv',
      'Pattern,Category,Subcategory\nAMZN,Shopping & Retail,General Merchandise'
    );
    expect(wrongFile.error).toMatch(/Pattern \/ Payee column/);
  });

  it('generates AI mapping instructions containing workspace stats and wrapper warnings', () => {
    const md = buildAiMappingInstructions({
      totalPayees: 120,
      unmappedPayees: 35,
      unmappedSpend: 4321.5,
      ruleCount: 40,
    });
    expect(md).toContain('Unique Payees: 120');
    expect(md).toContain('Unmapped Payees (Category = Unknown): 35 ($4,321.50 total spend)');
    expect(md).toContain('Never match on payment wrappers or processors');
  });
});
