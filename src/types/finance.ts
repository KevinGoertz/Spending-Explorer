export interface Transaction {
  id: string;
  date: string; // YYYY-MM-DD
  year: number;
  month: number; // 1-12
  postDate?: string;
  description: string; // Original payee directly from statement / transactions.csv
  amount: number; // Positive = charge/spend, Negative = refund/credit
  isPaymentOrCredit: boolean;
  cardName: string;
  accountName?: string;
  accountNumber?: string;
  sourceFile: string;
  sourcePath: string;
  referenceId?: string;
  manualCategory?: string;
  manualSubcategory?: string;
}

export interface CategorizedTransaction extends Transaction {
  category: string;
  subcategory: string;
  mappingSource: 'manual' | 'rule' | 'unknown';
  isOverridden: boolean;
  matchedRuleId?: string;
  matchedPattern?: string;
}

export interface CategoryGroup {
  id: string;
  name: string;
  subcategories: string[];
}

export interface CategoryConfig {
  version: number;
  updatedAt: string;
  categories: CategoryGroup[];
}

export type RuleMatchType = 'contains' | 'startsWith' | 'exact' | 'regex';

/** Single pattern mapping rule: Payee pattern -> Category & Subcategory */
export interface PayeeCategoryMapping {
  id: string;
  pattern: string;
  matchType: RuleMatchType;
  priority: number;
  category: string;
  subcategory: string;
  caseSensitive?: boolean;
}

export interface MappingConfig {
  version: number;
  updatedAt: string;
  mappings: PayeeCategoryMapping[];
}

export interface ImportedFileRecord {
  id: string;
  name: string;
  relativePath: string;
  size: number;
  type: 'csv' | 'pdf' | 'ofx' | 'json' | 'unknown';
  status: 'parsed' | 'skipped' | 'error';
  transactionCount: number;
  errorMessage?: string;
  parsedAt: string;
}

export interface ScanSettings {
  includePatterns: string; // comma-separated globs, e.g. "**/*.pdf"
  excludePatterns: string; // comma-separated globs, e.g. "*tax*, *receipt*"
  directoryKeywords: string[]; // e.g. ["VISA", "Mastercard", "American Express"]
  requireDirectoryMatch: boolean;
  excludePayments: boolean;
  invertCsvSigns: boolean;
}

export interface AnnualSummary {
  year: number;
  totalSpend: number;
  transactionCount: number;
  unknownSpend: number;
  unknownCount: number;
  mappedSpend: number;
  mappedCount: number;
  yoyDeltaPct: number | null;
}

export interface SubcategoryBreakdown {
  subcategory: string;
  totalSpend: number;
  transactionCount: number;
  pctOfCategory: number;
  pctOfYear: number;
}

export interface CategoryBreakdown {
  category: string;
  totalSpend: number;
  transactionCount: number;
  pctOfYear: number;
  subcategories: SubcategoryBreakdown[];
}

export interface PayeeSpendSummary {
  payee: string;
  totalSpend: number;
  transactionCount: number;
  firstYear: number;
  lastYear: number;
  category: string;
  subcategory: string;
  matchedPattern?: string;
  matchedRuleId?: string;
  overriddenCount: number;
}

export interface MonthlyCategoryPoint {
  key: string; // YYYY-MM
  year: number;
  month: number; // 1-12
  label: string; // e.g. "Jan 2024"
  shortLabel: string; // e.g. "Jan '24"
  totalSpend: number;
  byCategory: Record<string, number>;
}

export interface MonthlyCategorySeries {
  months: MonthlyCategoryPoint[];
  categories: Array<{
    category: string;
    totalSpend: number;
    monthlyAverage: number;
  }>;
}

export type ActiveSection =
  | 'overview'
  | 'year'
  | 'mapping'
  | 'data'
  | 'categories'
  | 'python-extractor'
  | 'report';

export interface TransactionFilterState {
  year: number | 'ALL';
  month: number | 'ALL';
  category: string;
  subcategory: string;
  account: string;
  search: string;
  inclusion?: 'all' | 'included' | 'excluded';
  originSection?: ActiveSection;
}
