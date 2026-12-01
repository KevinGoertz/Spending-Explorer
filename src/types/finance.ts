export interface Transaction {
  id: string;
  date: string; // YYYY-MM-DD
  year: number;
  month: number; // 1-12
  postDate?: string;
  description: string; // Raw payee directly from statement / transactions.csv
  normalizedMerchant: string;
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
  aliasSource: 'alias' | 'raw';
  matchedAliasId?: string;
  category: string;
  subcategory: string;
  mappingSource: 'manual' | 'rule' | 'unknown';
  matchedRuleId?: string;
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

/** Stage 1: Maps raw Payee (via pattern matching) -> Normalized Payee */
export interface PayeeAliasRule {
  id: string;
  pattern: string;
  matchType: RuleMatchType;
  normalizedPayee: string;
  priority: number;
  caseSensitive?: boolean;
}

export interface PayeeAliasConfig {
  version: number;
  updatedAt: string;
  rules: PayeeAliasRule[];
}

/** Stage 2: Exact mapping from Normalized Payee -> Category & Subcategory */
export interface PayeeCategoryMapping {
  id: string;
  normalizedPayee: string;
  category: string;
  subcategory: string;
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

export interface RawPayeeCluster {
  rawPayee: string;
  resolvedNormalizedPayee: string;
  aliasSource: 'alias' | 'raw';
  matchedAliasId?: string;
  totalSpend: number;
  transactionCount: number;
  firstYear: number;
  lastYear: number;
}

export interface MerchantCluster {
  normalizedMerchant: string;
  sampleDescriptions: string[];
  totalSpend: number;
  transactionCount: number;
  yearsActive: number[];
  firstYear: number;
  lastYear: number;
  cardNames: string[];
  currentCategory?: string;
  currentSubcategory?: string;
  mappingSource?: 'manual' | 'rule' | 'unknown';
}

export type ActiveSection =
  | 'overview'
  | 'year'
  | 'mapping'
  | 'data'
  | 'categories'
  | 'python-extractor'
  | 'report';

export type MappingViewMode = 'transactions' | 'aliases';

export interface TransactionFilterState {
  year: number | 'ALL';
  month: number | 'ALL';
  category: string;
  subcategory: string;
  account: string;
  search: string;
  originSection?: ActiveSection;
}
