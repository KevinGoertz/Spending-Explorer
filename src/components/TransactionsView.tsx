import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Check,
  Download,
  Eye,
  EyeOff,
  Layers,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  CategorizedTransaction,
  CategoryConfig,
  MappingConfig,
  PayeeCategoryMapping,
  RuleMatchType,
  TransactionFilterState,
} from '../types/finance';
import {
  formatCurrency,
  mergeCategoriesIntoConfig,
  testPatternMatches,
  UNKNOWN_CATEGORY,
  UNKNOWN_SUBCATEGORY,
} from '../utils/categorizer';
import { downloadTextFile } from '../utils/download';
import { generateCsvExport } from '../utils/reportGenerator';
import { CategoryCombobox } from './CategoryCombobox';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const SHOW_ACCOUNT_COL_KEY = 'ledgerspan_show_account_col_v1';

function formatExactCurrency(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Object.is(amount, -0) ? 0 : amount);
}

type SortKey =
  | 'date-desc'
  | 'date-asc'
  | 'payee-asc'
  | 'payee-desc'
  | 'pattern-asc'
  | 'pattern-desc'
  | 'account-asc'
  | 'account-desc'
  | 'count-desc'
  | 'count-asc'
  | 'category-asc'
  | 'category-desc'
  | 'amount-desc'
  | 'amount-asc';

interface RowDraft {
  scope: 'rule' | 'override';
  pattern: string;
  matchType: RuleMatchType;
  category: string;
  subcategory: string;
}

interface GroupedPayeeRow {
  key: string;
  matchedRuleId?: string;
  matchedPattern: string;
  sampleDescription: string;
  distinctPayeeCount: number;
  count: number;
  includedCount: number;
  excludedCount: number;
  txIds: string[];
  totalSpend: number;
  firstDate: string;
  lastDate: string;
  firstYear: number;
  lastYear: number;
  accountSummary: string;
  category: string;
  subcategory: string;
  hasMixedCategories: boolean;
  overriddenCount: number;
}

interface TransactionsViewProps {
  transactions: CategorizedTransaction[];
  categoryConfig: CategoryConfig;
  mappingConfig: MappingConfig;
  excludePayments: boolean;
  filter: TransactionFilterState;
  onChangeFilter: (next: TransactionFilterState) => void;
  groupTransactions: boolean;
  onToggleGroupTransactions: (grouped: boolean) => void;
  onBackToOrigin?: () => void;
  onManualCategorize: (txId: string, category: string, subcategory: string) => void;
  onClearManualCategorize?: (txId: string) => void;
  onToggleIncludeTransaction?: (txId: string, included: boolean) => void;
  onToggleIncludeTransactionsBulk?: (txIds: string[], included: boolean) => void;
  onUpdateCategories: (next: CategoryConfig) => void;
  onSavePatternMapping: (params: {
    existingRuleId?: string;
    pattern: string;
    matchType: RuleMatchType;
    priority?: number;
    category: string;
    subcategory: string;
  }) => { ruleId: string; clearedOverrides: number };
}

const PAGE_SIZE = 200;

export const TransactionsView: React.FC<TransactionsViewProps> = ({
  transactions,
  categoryConfig,
  mappingConfig,
  excludePayments,
  filter,
  onChangeFilter,
  groupTransactions,
  onToggleGroupTransactions,
  onBackToOrigin,
  onManualCategorize,
  onClearManualCategorize,
  onToggleIncludeTransaction,
  onToggleIncludeTransactionsBulk,
  onUpdateCategories,
  onSavePatternMapping,
}) => {
  const [sortBy, setSortBy] = useState<SortKey>('date-desc');
  const [page, setPage] = useState(1);
  const [showAllRows, setShowAllRows] = useState(false);
  const [rowDrafts, setRowDrafts] = useState<Record<string, RowDraft>>({});
  const [showAccountColumn, setShowAccountColumn] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(SHOW_ACCOUNT_COL_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [lastEditNotice, setLastEditNotice] = useState<string | null>(null);

  const [inlineNewCatRowId, setInlineNewCatRowId] = useState<string | null>(null);
  const [inlineCatInput, setInlineCatInput] = useState('');
  const [inlineCatSubInput, setInlineCatSubInput] = useState('');
  const [inlineNewSubRowId, setInlineNewSubRowId] = useState<string | null>(null);
  const [inlineSubTargetCat, setInlineSubTargetCat] = useState('');
  const [inlineSubInput, setInlineSubInput] = useState('');

  const handleToggleAccountColumn = () => {
    setShowAccountColumn((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SHOW_ACCOUNT_COL_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      if (!next && (sortBy === 'account-asc' || sortBy === 'account-desc')) {
        setSortBy('date-desc');
      }
      return next;
    });
  };

  const inclusionFilter = filter.inclusion || 'all';

  useEffect(() => {
    setPage(1);
    setShowAllRows(false);
  }, [
    filter.year,
    filter.month,
    filter.category,
    filter.subcategory,
    filter.account,
    filter.search,
    inclusionFilter,
    groupTransactions,
    sortBy,
  ]);

  useEffect(() => {
    if (!groupTransactions && (sortBy === 'count-desc' || sortBy === 'count-asc')) {
      setSortBy('date-desc');
    }
  }, [groupTransactions, sortBy]);

  const ruleById = useMemo(() => {
    const map = new Map<string, PayeeCategoryMapping>();
    for (const r of mappingConfig.mappings) {
      map.set(r.id, r);
    }
    return map;
  }, [mappingConfig.mappings]);

  const isTxIncluded = (tx: CategorizedTransaction) =>
    !excludePayments || !tx.isPaymentOrCredit;

  const { totalIncludedAll, totalExcludedAll } = useMemo(() => {
    let included = 0;
    let excluded = 0;
    for (const tx of transactions) {
      if (!excludePayments || !tx.isPaymentOrCredit) {
        included += 1;
      } else {
        excluded += 1;
      }
    }
    return { totalIncludedAll: included, totalExcludedAll: excluded };
  }, [transactions, excludePayments]);

  const availableYears = useMemo(() => {
    const set = new Set<number>();
    for (const tx of transactions) {
      set.add(tx.year);
    }
    return Array.from(set).sort((a, b) => b - a);
  }, [transactions]);

  const availableCategories = useMemo(() => {
    const names = new Set<string>(categoryConfig.categories.map((c) => c.name));
    for (const tx of transactions) {
      if (tx.category && tx.category !== UNKNOWN_CATEGORY) {
        names.add(tx.category);
      }
    }
    const sorted = Array.from(names).sort((a, b) => a.localeCompare(b));
    sorted.push(UNKNOWN_CATEGORY);
    return sorted;
  }, [categoryConfig.categories, transactions]);

  const availableSubcategories = useMemo(() => {
    if (filter.category === 'ALL') return [];
    if (filter.category === UNKNOWN_CATEGORY) return [UNKNOWN_SUBCATEGORY];
    const set = new Set<string>();
    const cfgCat = categoryConfig.categories.find((c) => c.name === filter.category);
    if (cfgCat) {
      for (const s of cfgCat.subcategories) set.add(s);
    }
    for (const tx of transactions) {
      if (tx.category === filter.category && tx.subcategory) {
        set.add(tx.subcategory);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [filter.category, categoryConfig.categories, transactions]);

  const availableAccounts = useMemo(() => {
    const set = new Set<string>();
    for (const tx of transactions) {
      const acct = (tx.accountName || tx.cardName || '').trim();
      if (acct) set.add(acct);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [transactions]);

  const filteredTransactions = useMemo(() => {
    const q = filter.search.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (inclusionFilter === 'included' && excludePayments && tx.isPaymentOrCredit) {
        return false;
      }
      if (inclusionFilter === 'excluded' && !tx.isPaymentOrCredit) {
        return false;
      }
      if (filter.year !== 'ALL' && tx.year !== filter.year) return false;
      if (filter.month !== 'ALL' && tx.month !== filter.month) return false;
      if (filter.category !== 'ALL' && tx.category !== filter.category) return false;
      if (filter.subcategory !== 'ALL' && tx.subcategory !== filter.subcategory) return false;
      if (filter.account !== 'ALL') {
        const acct = (tx.accountName || tx.cardName || '').trim();
        if (acct !== filter.account) return false;
      }
      if (q) {
        const amtExact = tx.amount.toFixed(2);
        const amtRounded = String(Math.round(tx.amount));
        const haystack = [
          tx.description,
          tx.matchedPattern || '',
          tx.cardName,
          tx.accountName || '',
          tx.accountNumber || '',
          tx.sourceFile,
          tx.category,
          tx.subcategory,
          amtExact,
          amtRounded,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, filter, inclusionFilter, excludePayments]);

  const sortedTransactions = useMemo(() => {
    return [...filteredTransactions].sort((a, b) => {
      const rawA = a.description.trim();
      const rawB = b.description.trim();
      const patA = a.matchedPattern || '';
      const patB = b.matchedPattern || '';
      const acctA = (a.accountName || a.cardName || '').trim();
      const acctB = (b.accountName || b.cardName || '').trim();
      const catA = `${a.category} / ${a.subcategory}`;
      const catB = `${b.category} / ${b.subcategory}`;

      switch (sortBy) {
        case 'date-asc':
          return a.date.localeCompare(b.date) || b.amount - a.amount;
        case 'payee-asc':
          return rawA.localeCompare(rawB, undefined, { sensitivity: 'base' }) || b.amount - a.amount;
        case 'payee-desc':
          return rawB.localeCompare(rawA, undefined, { sensitivity: 'base' }) || b.amount - a.amount;
        case 'pattern-asc':
          if (Boolean(patA) !== Boolean(patB)) return patA ? -1 : 1;
          return (
            patA.localeCompare(patB, undefined, { sensitivity: 'base' }) ||
            rawA.localeCompare(rawB, undefined, { sensitivity: 'base' })
          );
        case 'pattern-desc':
          if (Boolean(patA) !== Boolean(patB)) return patA ? -1 : 1;
          return (
            patB.localeCompare(patA, undefined, { sensitivity: 'base' }) ||
            rawA.localeCompare(rawB, undefined, { sensitivity: 'base' })
          );
        case 'account-asc':
          return acctA.localeCompare(acctB, undefined, { sensitivity: 'base' }) || b.date.localeCompare(a.date);
        case 'account-desc':
          return acctB.localeCompare(acctA, undefined, { sensitivity: 'base' }) || b.date.localeCompare(a.date);
        case 'category-asc':
          return catA.localeCompare(catB, undefined, { sensitivity: 'base' }) || b.amount - a.amount;
        case 'category-desc':
          return catB.localeCompare(catA, undefined, { sensitivity: 'base' }) || b.amount - a.amount;
        case 'amount-desc':
          return b.amount - a.amount || b.date.localeCompare(a.date);
        case 'amount-asc':
          return a.amount - b.amount || b.date.localeCompare(a.date);
        case 'date-desc':
        default:
          return b.date.localeCompare(a.date) || b.amount - a.amount;
      }
    });
  }, [filteredTransactions, sortBy]);

  const groupedPayees = useMemo<GroupedPayeeRow[]>(() => {
    if (!groupTransactions) return [];

    const map = new Map<
      string,
      {
        matchedRuleId?: string;
        matchedPattern: string;
        sampleDescription: string;
        distinctPayees: Set<string>;
        count: number;
        includedCount: number;
        excludedCount: number;
        txIds: string[];
        totalSpend: number;
        firstDate: string;
        lastDate: string;
        firstYear: number;
        lastYear: number;
        accounts: Set<string>;
        categoryCounts: Map<string, { category: string; subcategory: string; spend: number; fromRule: boolean }>;
        overriddenCount: number;
      }
    >();

    for (const tx of filteredTransactions) {
      const key = tx.matchedRuleId
        ? `RULE:${tx.matchedRuleId}`
        : `PAYEE:${tx.description.trim().toUpperCase()}`;
      let bucket = map.get(key);
      if (!bucket) {
        bucket = {
          matchedRuleId: tx.matchedRuleId,
          matchedPattern: tx.matchedPattern || '',
          sampleDescription: tx.description.trim(),
          distinctPayees: new Set<string>(),
          count: 0,
          includedCount: 0,
          excludedCount: 0,
          txIds: [],
          totalSpend: 0,
          firstDate: tx.date,
          lastDate: tx.date,
          firstYear: tx.year,
          lastYear: tx.year,
          accounts: new Set<string>(),
          categoryCounts: new Map(),
          overriddenCount: 0,
        };
        map.set(key, bucket);
      }

      const included = !excludePayments || !tx.isPaymentOrCredit;
      bucket.distinctPayees.add(tx.description.trim());
      bucket.count += 1;
      bucket.txIds.push(tx.id);
      if (included) {
        bucket.includedCount += 1;
        bucket.totalSpend += tx.amount;
      } else {
        bucket.excludedCount += 1;
      }
      if (tx.date < bucket.firstDate) bucket.firstDate = tx.date;
      if (tx.date > bucket.lastDate) bucket.lastDate = tx.date;
      if (tx.year < bucket.firstYear) bucket.firstYear = tx.year;
      if (tx.year > bucket.lastYear) bucket.lastYear = tx.year;

      const acct = (tx.accountName || tx.cardName || '').trim();
      if (acct) bucket.accounts.add(acct);
      if (tx.isOverridden) bucket.overriddenCount += 1;

      const catKey = `${tx.category}\u0000${tx.subcategory}`;
      const existingCat = bucket.categoryCounts.get(catKey);
      const contrib = Math.abs(tx.amount);
      if (existingCat) {
        existingCat.spend += contrib;
        if (!tx.isOverridden && tx.mappingSource === 'rule') existingCat.fromRule = true;
      } else {
        bucket.categoryCounts.set(catKey, {
          category: tx.category,
          subcategory: tx.subcategory,
          spend: contrib,
          fromRule: !tx.isOverridden && tx.mappingSource === 'rule',
        });
      }
    }

    const rows: GroupedPayeeRow[] = [];
    for (const [key, b] of map.entries()) {
      const catChoices = Array.from(b.categoryCounts.values()).sort((a, c) => {
        if (a.fromRule !== c.fromRule) return a.fromRule ? -1 : 1;
        return c.spend - a.spend;
      });
      const primary = catChoices[0] || {
        category: UNKNOWN_CATEGORY,
        subcategory: UNKNOWN_SUBCATEGORY,
      };
      const acctList = Array.from(b.accounts).sort((a, c) => a.localeCompare(c));
      rows.push({
        key,
        matchedRuleId: b.matchedRuleId,
        matchedPattern: b.matchedPattern,
        sampleDescription: b.sampleDescription,
        distinctPayeeCount: b.distinctPayees.size,
        count: b.count,
        includedCount: b.includedCount,
        excludedCount: b.excludedCount,
        txIds: b.txIds,
        totalSpend: b.totalSpend,
        firstDate: b.firstDate,
        lastDate: b.lastDate,
        firstYear: b.firstYear,
        lastYear: b.lastYear,
        accountSummary: acctList.join(', '),
        category: primary.category,
        subcategory: primary.subcategory,
        hasMixedCategories: catChoices.length > 1,
        overriddenCount: b.overriddenCount,
      });
    }

    return rows.sort((a, b) => {
      const catA = `${a.category} / ${a.subcategory}`;
      const catB = `${b.category} / ${b.subcategory}`;
      switch (sortBy) {
        case 'date-asc':
          return a.firstDate.localeCompare(b.firstDate) || b.totalSpend - a.totalSpend;
        case 'payee-asc':
          return (
            a.sampleDescription.localeCompare(b.sampleDescription, undefined, {
              sensitivity: 'base',
            }) || b.totalSpend - a.totalSpend
          );
        case 'payee-desc':
          return (
            b.sampleDescription.localeCompare(a.sampleDescription, undefined, {
              sensitivity: 'base',
            }) || b.totalSpend - a.totalSpend
          );
        case 'pattern-asc':
          if (Boolean(a.matchedPattern) !== Boolean(b.matchedPattern)) {
            return a.matchedPattern ? -1 : 1;
          }
          return (
            a.matchedPattern.localeCompare(b.matchedPattern, undefined, {
              sensitivity: 'base',
            }) || b.totalSpend - a.totalSpend
          );
        case 'pattern-desc':
          if (Boolean(a.matchedPattern) !== Boolean(b.matchedPattern)) {
            return a.matchedPattern ? -1 : 1;
          }
          return (
            b.matchedPattern.localeCompare(a.matchedPattern, undefined, {
              sensitivity: 'base',
            }) || b.totalSpend - a.totalSpend
          );
        case 'account-asc':
          return (
            a.accountSummary.localeCompare(b.accountSummary, undefined, {
              sensitivity: 'base',
            }) || b.totalSpend - a.totalSpend
          );
        case 'account-desc':
          return (
            b.accountSummary.localeCompare(a.accountSummary, undefined, {
              sensitivity: 'base',
            }) || b.totalSpend - a.totalSpend
          );
        case 'count-desc':
          return b.count - a.count || b.totalSpend - a.totalSpend;
        case 'count-asc':
          return a.count - b.count || b.totalSpend - a.totalSpend;
        case 'category-asc':
          return (
            catA.localeCompare(catB, undefined, { sensitivity: 'base' }) ||
            b.totalSpend - a.totalSpend
          );
        case 'category-desc':
          return (
            catB.localeCompare(catA, undefined, { sensitivity: 'base' }) ||
            b.totalSpend - a.totalSpend
          );
        case 'amount-asc':
          return a.totalSpend - b.totalSpend || b.lastDate.localeCompare(a.lastDate);
        case 'amount-desc':
          return b.totalSpend - a.totalSpend || b.lastDate.localeCompare(a.lastDate);
        case 'date-desc':
        default:
          return b.lastDate.localeCompare(a.lastDate) || b.totalSpend - a.totalSpend;
      }
    });
  }, [groupTransactions, filteredTransactions, sortBy, excludePayments]);

  const summaryStats = useMemo(() => {
    let totalSpend = 0;
    let maxTx: number | null = null;
    let includedCount = 0;
    let excludedCount = 0;
    const payees = new Set<string>();
    for (const tx of filteredTransactions) {
      payees.add(tx.description.trim().toUpperCase());
      if (!excludePayments || !tx.isPaymentOrCredit) {
        includedCount += 1;
        totalSpend += tx.amount;
        if (maxTx === null || tx.amount > maxTx) maxTx = tx.amount;
      } else {
        excludedCount += 1;
      }
    }
    return {
      totalSpend,
      includedCount,
      excludedCount,
      avg: includedCount > 0 ? totalSpend / includedCount : 0,
      maxTx: maxTx ?? 0,
      uniquePayees: payees.size,
    };
  }, [filteredTransactions, excludePayments]);

  const hasActiveFilter =
    filter.year !== 'ALL' ||
    filter.month !== 'ALL' ||
    filter.category !== 'ALL' ||
    filter.subcategory !== 'ALL' ||
    filter.account !== 'ALL' ||
    inclusionFilter !== 'all' ||
    filter.search.trim().length > 0;

  const activeRowTotal = groupTransactions ? groupedPayees.length : sortedTransactions.length;
  const totalPages = Math.max(1, Math.ceil(activeRowTotal / PAGE_SIZE));
  const clampedPage = Math.min(page, totalPages);

  const displayedTransactions = useMemo(() => {
    if (groupTransactions) return [];
    if (showAllRows) return sortedTransactions;
    const start = (clampedPage - 1) * PAGE_SIZE;
    return sortedTransactions.slice(start, start + PAGE_SIZE);
  }, [groupTransactions, sortedTransactions, showAllRows, clampedPage]);

  const displayedGroups = useMemo(() => {
    if (!groupTransactions) return [];
    if (showAllRows) return groupedPayees;
    const start = (clampedPage - 1) * PAGE_SIZE;
    return groupedPayees.slice(start, start + PAGE_SIZE);
  }, [groupTransactions, groupedPayees, showAllRows, clampedPage]);

  const activeScopeSummary = useMemo(() => {
    const parts: string[] = [];
    if (filter.year !== 'ALL') {
      parts.push(
        filter.month !== 'ALL'
          ? `${MONTH_NAMES[filter.month - 1]} ${filter.year}`
          : String(filter.year)
      );
    } else if (filter.month !== 'ALL') {
      parts.push(`${MONTH_NAMES[filter.month - 1]} (All Years)`);
    } else {
      parts.push('All Years');
    }
    if (filter.category !== 'ALL') {
      parts.push(
        filter.subcategory !== 'ALL'
          ? `${filter.category} / ${filter.subcategory}`
          : filter.category
      );
    }
    if (filter.account !== 'ALL') {
      parts.push(filter.account);
    }
    return parts.join(' · ');
  }, [filter]);

  const toggleColumnSort = (
    col: 'date' | 'payee' | 'pattern' | 'account' | 'count' | 'category' | 'amount'
  ) => {
    setSortBy((prev) => {
      if (col === 'date') return prev === 'date-desc' ? 'date-asc' : 'date-desc';
      if (col === 'amount') return prev === 'amount-desc' ? 'amount-asc' : 'amount-desc';
      if (col === 'count') return prev === 'count-desc' ? 'count-asc' : 'count-desc';
      return prev === `${col}-asc` ? `${col}-desc` : `${col}-asc`;
    });
  };

  const renderSortIcon = (
    col: 'date' | 'payee' | 'pattern' | 'account' | 'count' | 'category' | 'amount'
  ) => {
    if (sortBy === `${col}-asc`) return <ArrowUp className="w-3 h-3 text-teal-700 shrink-0" />;
    if (sortBy === `${col}-desc`) return <ArrowDown className="w-3 h-3 text-teal-700 shrink-0" />;
    return <ArrowUpDown className="w-3 h-3 text-slate-400 shrink-0" />;
  };

  const getTxBaselineDraft = (tx: CategorizedTransaction): RowDraft => {
    const rule = tx.matchedRuleId ? ruleById.get(tx.matchedRuleId) : undefined;
    return {
      scope: tx.isOverridden ? 'override' : 'rule',
      pattern: rule?.pattern ?? '',
      matchType: rule?.matchType ?? 'contains',
      category: tx.category,
      subcategory: tx.subcategory,
    };
  };

  const getGroupBaselineDraft = (group: GroupedPayeeRow): RowDraft => {
    const rule = group.matchedRuleId ? ruleById.get(group.matchedRuleId) : undefined;
    return {
      scope: 'rule',
      pattern: rule?.pattern ?? '',
      matchType: rule?.matchType ?? 'contains',
      category: group.category,
      subcategory: group.subcategory,
    };
  };

  const updateRowDraft = (rowKey: string, baseline: RowDraft, patch: Partial<RowDraft>) => {
    setRowDrafts((prev) => ({
      ...prev,
      [rowKey]: {
        ...(prev[rowKey] || baseline),
        ...patch,
      },
    }));
  };

  const clearRowDraft = (rowKey: string) => {
    setRowDrafts((prev) => {
      if (!(rowKey in prev)) return prev;
      const next = { ...prev };
      delete next[rowKey];
      return next;
    });
  };

  const handleApplyRow = (
    rowKey: string,
    target:
      | { kind: 'tx'; tx: CategorizedTransaction; baseline: RowDraft }
      | { kind: 'group'; group: GroupedPayeeRow; baseline: RowDraft }
  ) => {
    const draft = rowDrafts[rowKey] || target.baseline;

    if (draft.scope === 'override' && target.kind === 'tx') {
      onManualCategorize(target.tx.id, draft.category, draft.subcategory);
      clearRowDraft(rowKey);
      setLastEditNotice(
        `Overrode this transaction (${target.tx.description}) → ${draft.category} / ${draft.subcategory}.`
      );
      return;
    }

    const pattern = draft.pattern.trim();
    const category = draft.category.trim();
    const subcategory = draft.subcategory.trim();
    if (!pattern || !category || category === UNKNOWN_CATEGORY || !subcategory) return;

    const existingRuleId =
      target.kind === 'tx' ? target.tx.matchedRuleId : target.group.matchedRuleId;
    const matchCount = transactions.filter(
      (t) =>
        isTxIncluded(t) &&
        testPatternMatches({ pattern, matchType: draft.matchType }, t.description)
    ).length;

    onSavePatternMapping({
      existingRuleId,
      pattern,
      matchType: draft.matchType,
      category,
      subcategory,
    });
    clearRowDraft(rowKey);
    setLastEditNotice(
      `Applied mapping rule "${pattern}" → ${category} / ${subcategory} (${matchCount.toLocaleString()} included transaction${matchCount === 1 ? '' : 's'}).`
    );
  };

  const handleResetFilters = () => {
    onChangeFilter({
      year: 'ALL',
      month: 'ALL',
      category: 'ALL',
      subcategory: 'ALL',
      account: 'ALL',
      inclusion: 'all',
      search: '',
      originSection: undefined,
    });
  };

  const handleDrillIntoGroup = (group: GroupedPayeeRow) => {
    onChangeFilter({
      ...filter,
      search: group.matchedPattern || group.sampleDescription,
    });
    onToggleGroupTransactions(false);
  };

  const handleSaveInlineNewCategory = (
    rowKey: string,
    baseline: RowDraft
  ) => {
    const catName = inlineCatInput.trim();
    if (!catName || catName.toLowerCase() === UNKNOWN_CATEGORY.toLowerCase()) return;
    const subName = inlineCatSubInput.trim() || 'General';

    const { next } = mergeCategoriesIntoConfig(categoryConfig, [
      { category: catName, subcategory: subName },
    ]);
    onUpdateCategories(next);

    const canonicalCat =
      next.categories.find((c) => c.name.toLowerCase() === catName.toLowerCase())?.name ||
      catName;
    const canonicalObj = next.categories.find((c) => c.name === canonicalCat);
    const canonicalSub =
      canonicalObj?.subcategories.find((s) => s.toLowerCase() === subName.toLowerCase()) ||
      canonicalObj?.subcategories[0] ||
      subName;

    updateRowDraft(rowKey, baseline, {
      category: canonicalCat,
      subcategory: canonicalSub,
    });
    setInlineNewCatRowId(null);
    setInlineCatInput('');
    setInlineCatSubInput('');
  };

  const handleSaveInlineNewSubcategory = (
    rowKey: string,
    baseline: RowDraft,
    targetCatName: string
  ) => {
    const cleanCat = targetCatName.trim();
    const subName = inlineSubInput.trim();
    if (!cleanCat || cleanCat.toLowerCase() === UNKNOWN_CATEGORY.toLowerCase()) return;
    if (!subName || subName.toLowerCase() === 'unknown') return;

    const { next } = mergeCategoriesIntoConfig(categoryConfig, [
      { category: cleanCat, subcategory: subName },
    ]);
    onUpdateCategories(next);

    const catObj = next.categories.find(
      (c) => c.name.toLowerCase() === cleanCat.toLowerCase()
    );
    const canonicalCat = catObj?.name || cleanCat;
    const canonicalSub =
      catObj?.subcategories.find((s) => s.toLowerCase() === subName.toLowerCase()) || subName;

    updateRowDraft(rowKey, baseline, {
      category: canonicalCat,
      subcategory: canonicalSub,
    });
    setInlineNewSubRowId(null);
    setInlineSubTargetCat('');
    setInlineSubInput('');
  };

  const renderCategoryCell = (
    rowKey: string,
    baseline: RowDraft,
    draft: RowDraft,
    labelSubject: string
  ) => {
    if (inlineNewCatRowId === rowKey) {
      return (
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="text"
            autoFocus
            value={inlineCatInput}
            onChange={(e) => setInlineCatInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSaveInlineNewCategory(rowKey, baseline);
              } else if (e.key === 'Escape') {
                setInlineNewCatRowId(null);
              }
            }}
            placeholder="New category..."
            className="px-2 py-1 text-xs bg-white border border-teal-500 rounded w-32 focus:outline-none"
          />
          <input
            type="text"
            value={inlineCatSubInput}
            onChange={(e) => setInlineCatSubInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSaveInlineNewCategory(rowKey, baseline);
              } else if (e.key === 'Escape') {
                setInlineNewCatRowId(null);
              }
            }}
            placeholder="Subcategory"
            className="px-2 py-1 text-xs bg-white border border-slate-300 rounded w-32 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => handleSaveInlineNewCategory(rowKey, baseline)}
            className="px-2 py-1 text-[11px] font-medium text-white bg-teal-700 hover:bg-teal-800 rounded"
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => setInlineNewCatRowId(null)}
            className="px-2 py-1 text-[11px] text-slate-600 hover:text-slate-900"
          >
            Cancel
          </button>
        </div>
      );
    }

    if (inlineNewSubRowId === rowKey) {
      return (
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="Select existing category for new subcategory"
            value={inlineSubTargetCat}
            onChange={(e) => setInlineSubTargetCat(e.target.value)}
            className="px-2 py-1 text-xs bg-white border border-slate-300 rounded max-w-[140px] focus:outline-none focus:ring-1 focus:ring-teal-600"
          >
            {categoryConfig.categories.map((c) => (
              <option key={c.id} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>
          <span className="text-slate-400">/</span>
          <input
            type="text"
            autoFocus
            value={inlineSubInput}
            onChange={(e) => setInlineSubInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSaveInlineNewSubcategory(rowKey, baseline, inlineSubTargetCat);
              } else if (e.key === 'Escape') {
                setInlineNewSubRowId(null);
              }
            }}
            placeholder="New subcategory..."
            className="px-2 py-1 text-xs bg-white border border-teal-500 rounded w-32 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => handleSaveInlineNewSubcategory(rowKey, baseline, inlineSubTargetCat)}
            className="px-2 py-1 text-[11px] font-medium text-white bg-teal-700 hover:bg-teal-800 rounded"
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => setInlineNewSubRowId(null)}
            className="px-2 py-1 text-[11px] text-slate-600 hover:text-slate-900"
          >
            Cancel
          </button>
        </div>
      );
    }

    return (
      <CategoryCombobox
        categoryConfig={categoryConfig}
        category={draft.category}
        subcategory={draft.subcategory}
        ariaLabel={`Category for ${labelSubject}`}
        onChange={(cat, sub) =>
          updateRowDraft(rowKey, baseline, { category: cat, subcategory: sub })
        }
        onRequestNewCategory={(typed) => {
          setInlineNewSubRowId(null);
          setInlineNewCatRowId(rowKey);
          setInlineCatInput(typed || '');
          setInlineCatSubInput('');
        }}
        onRequestNewSubcategory={(cat, typed) => {
          const fallbackCat = categoryConfig.categories[0]?.name || '';
          setInlineNewCatRowId(null);
          setInlineNewSubRowId(rowKey);
          setInlineSubTargetCat(cat && cat !== UNKNOWN_CATEGORY ? cat : fallbackCat);
          setInlineSubInput(typed || '');
        }}
      />
    );
  };

  return (
    <div className="space-y-6">
      {/* Header & Filter Controls */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              {onBackToOrigin && filter.originSection && (
                <button
                  type="button"
                  onClick={onBackToOrigin}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to {filter.originSection === 'year' ? 'Year Breakdown' : 'Overview'}
                </button>
              )}
              <h3 className="text-base font-semibold text-slate-900">
                Filters &amp; Scope
              </h3>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Scope: <span className="font-medium text-slate-700">{activeScopeSummary}</span>
              {excludePayments
                ? ' · Bill payments & transfers excluded from totals · Refunds reduce spend'
                : ' · Including payments & transfers'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={filter.category === UNKNOWN_CATEGORY}
              onClick={() =>
                onChangeFilter({
                  ...filter,
                  category: filter.category === UNKNOWN_CATEGORY ? 'ALL' : UNKNOWN_CATEGORY,
                  subcategory: 'ALL',
                })
              }
              className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                filter.category === UNKNOWN_CATEGORY
                  ? 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {filter.category === UNKNOWN_CATEGORY ? 'Showing Unknown Only' : 'Unknown Only'}
            </button>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Clear Filters
              </button>
            )}
            <button
              type="button"
              disabled={filteredTransactions.length === 0}
              onClick={() => {
                const csv = generateCsvExport(filteredTransactions);
                const parts = [
                  filter.year === 'ALL' ? 'all-years' : String(filter.year),
                  filter.category === 'ALL'
                    ? 'all-categories'
                    : filter.category.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
                ];
                downloadTextFile(csv, `transactions-${parts.join('-')}.csv`, 'text/csv');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 rounded-md whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export Filtered (.csv)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 pt-3 border-t border-slate-100">
          <div>
            <label htmlFor="tx-filter-year" className="block text-[11px] font-medium text-slate-600 mb-1">
              Year
            </label>
            <select
              id="tx-filter-year"
              value={filter.year}
              onChange={(e) => {
                const val = e.target.value;
                onChangeFilter({
                  ...filter,
                  year: val === 'ALL' ? 'ALL' : Number(val),
                });
              }}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="ALL">All Years</option>
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="tx-filter-month" className="block text-[11px] font-medium text-slate-600 mb-1">
              Month
            </label>
            <select
              id="tx-filter-month"
              value={filter.month}
              onChange={(e) => {
                const val = e.target.value;
                onChangeFilter({
                  ...filter,
                  month: val === 'ALL' ? 'ALL' : Number(val),
                });
              }}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="ALL">All Months</option>
              {MONTH_NAMES.map((name, idx) => (
                <option key={name} value={idx + 1}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="tx-filter-category" className="block text-[11px] font-medium text-slate-600 mb-1">
              Category
            </label>
            <select
              id="tx-filter-category"
              value={filter.category}
              onChange={(e) => {
                onChangeFilter({
                  ...filter,
                  category: e.target.value,
                  subcategory: 'ALL',
                });
              }}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="ALL">All Categories</option>
              {availableCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="tx-filter-subcategory" className="block text-[11px] font-medium text-slate-600 mb-1">
              Subcategory
            </label>
            <select
              id="tx-filter-subcategory"
              value={filter.subcategory}
              disabled={filter.category === 'ALL'}
              onChange={(e) =>
                onChangeFilter({
                  ...filter,
                  subcategory: e.target.value,
                })
              }
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-md text-slate-900 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="ALL">
                {filter.category === 'ALL' ? 'Select category first' : 'All Subcategories'}
              </option>
              {availableSubcategories.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="tx-filter-account" className="block text-[11px] font-medium text-slate-600 mb-1">
              Card / Account
            </label>
            <select
              id="tx-filter-account"
              value={filter.account}
              onChange={(e) =>
                onChangeFilter({
                  ...filter,
                  account: e.target.value,
                })
              }
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="ALL">All Accounts</option>
              {availableAccounts.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="tx-filter-search" className="block text-[11px] font-medium text-slate-600 mb-1">
              Search
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                id="tx-filter-search"
                type="text"
                value={filter.search}
                onChange={(e) =>
                  onChangeFilter({
                    ...filter,
                    search: e.target.value,
                  })
                }
                placeholder="Payee, pattern, amount..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Totals Verification KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Filtered Spend Total</div>
          <div className="text-2xl font-semibold font-mono text-teal-800 tabular-nums mt-1">
            {formatCurrency(summaryStats.totalSpend)}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1 tabular-nums">
            Exact: {formatExactCurrency(summaryStats.totalSpend)}
            {summaryStats.excludedCount > 0 && (
              <span className="font-sans text-slate-400">
                {' '}· {summaryStats.excludedCount.toLocaleString()} excluded omitted
              </span>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Included in Spend</div>
          <div className="text-2xl font-semibold font-mono text-slate-900 tabular-nums mt-1">
            {summaryStats.includedCount.toLocaleString()}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {summaryStats.excludedCount > 0
              ? `+ ${summaryStats.excludedCount.toLocaleString()} excluded in view`
              : `of ${totalIncludedAll.toLocaleString()} included transactions`}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Average / Largest</div>
          <div className="text-2xl font-semibold font-mono text-slate-900 tabular-nums mt-1">
            {formatCurrency(summaryStats.avg)}
          </div>
          <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            Largest: {formatExactCurrency(summaryStats.maxTx)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Unique Payees</div>
          <div className="text-2xl font-semibold font-mono text-slate-900 tabular-nums mt-1">
            {summaryStats.uniquePayees.toLocaleString()}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {groupTransactions ? 'Grouped in table below' : 'Across matching rows'}
          </div>
        </div>
      </div>

      {/* Unified Transactions & Pattern Mapping Table */}
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              {groupTransactions
                ? `Grouped Payees & Rules (${groupedPayees.length.toLocaleString()})`
                : `Transactions (${filteredTransactions.length.toLocaleString()})`}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Uncheck <strong>Include</strong> to exclude bill payments or bank transfers from spend totals. Refunds from merchants remain checked and reduce spend. Click <strong>Apply</strong> to save pattern rules.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Filter by spend inclusion"
              value={inclusionFilter}
              onChange={(e) =>
                onChangeFilter({
                  ...filter,
                  inclusion: e.target.value as 'all' | 'included' | 'excluded',
                })
              }
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="all">
                All ({transactions.length.toLocaleString()})
              </option>
              <option value="included">
                Included in spend ({totalIncludedAll.toLocaleString()})
              </option>
              <option value="excluded">
                Excluded ({totalExcludedAll.toLocaleString()})
              </option>
            </select>

            <button
              type="button"
              role="switch"
              aria-checked={groupTransactions}
              onClick={() => onToggleGroupTransactions(!groupTransactions)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap ${
                groupTransactions
                  ? 'bg-teal-700 text-white border-teal-700 hover:bg-teal-800'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Group transactions</span>
            </button>

            <button
              type="button"
              aria-pressed={showAccountColumn}
              onClick={handleToggleAccountColumn}
              title={
                showAccountColumn
                  ? 'Hide Account / Source column'
                  : 'Show Account / Source column'
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap ${
                showAccountColumn
                  ? 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
              }`}
            >
              {showAccountColumn ? (
                <EyeOff className="w-3.5 h-3.5 text-slate-500" />
              ) : (
                <Eye className="w-3.5 h-3.5 text-slate-500" />
              )}
              <span>{showAccountColumn ? 'Hide Account' : 'Show Account'}</span>
            </button>
          </div>
        </div>

        {lastEditNotice && (
          <div className="mb-4 px-3.5 py-2.5 bg-teal-50 border border-teal-200 rounded-md flex flex-wrap items-center justify-between gap-3 text-xs text-teal-950">
            <span>{lastEditNotice}</span>
            <button
              type="button"
              onClick={() => setLastEditNotice(null)}
              className="p-1 text-teal-700 hover:text-teal-950 rounded"
              aria-label="Dismiss notification"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {activeRowTotal === 0 ? (
          <div className="py-12 text-center border border-dashed border-slate-200 rounded-md">
            <p className="text-sm font-medium text-slate-700">
              No transactions match the current filter.
            </p>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="mt-3 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md"
              >
                Clear Filters
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto max-h-[640px] overflow-y-auto border border-slate-200 rounded-md">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 z-10">
                  <tr>
                    <th
                      className="text-center font-medium py-2.5 px-2.5 whitespace-nowrap"
                      title="Checked = included in spending totals; unchecked = excluded (e.g. bill payment or bank transfer)"
                    >
                      Include
                    </th>
                    <th className="text-left font-medium py-2.5 px-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleColumnSort('date')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        <span>{groupTransactions ? 'Span' : 'Date'}</span>
                        {renderSortIcon('date')}
                      </button>
                    </th>
                    <th className="text-left font-medium py-2.5 px-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleColumnSort('payee')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        <span>{groupTransactions ? 'Payee / Sample' : 'Payee'}</span>
                        {renderSortIcon('payee')}
                      </button>
                    </th>
                    <th className="text-left font-medium py-2.5 px-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleColumnSort('pattern')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        <span>Pattern</span>
                        {renderSortIcon('pattern')}
                      </button>
                    </th>
                    {showAccountColumn && (
                      <th className="text-left font-medium py-2.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleColumnSort('account')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          <span>Account / Source</span>
                          {renderSortIcon('account')}
                        </button>
                      </th>
                    )}
                    {groupTransactions && (
                      <th className="text-right font-medium py-2.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleColumnSort('count')}
                          className="inline-flex items-center justify-end gap-1 hover:text-slate-900 ml-auto"
                        >
                          <span>Tx</span>
                          {renderSortIcon('count')}
                        </button>
                      </th>
                    )}
                    <th className="text-left font-medium py-2.5 px-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleColumnSort('category')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        <span>Category / Subcategory</span>
                        {renderSortIcon('category')}
                      </button>
                    </th>
                    <th className="text-right font-medium py-2.5 px-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleColumnSort('amount')}
                        className="inline-flex items-center justify-end gap-1 hover:text-slate-900 ml-auto"
                      >
                        <span>Amount</span>
                        {renderSortIcon('amount')}
                      </button>
                    </th>
                    <th className="text-right font-medium py-2.5 px-3 whitespace-nowrap">
                      Apply / Scope
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {groupTransactions
                    ? displayedGroups.map((group) => {
                        const rowKey = group.key;
                        const baseline = getGroupBaselineDraft(group);
                        const draft = rowDrafts[rowKey] || baseline;
                        const isDirty = rowKey in rowDrafts;
                        const cleanPattern = draft.pattern.trim();
                        const hasValidCategory =
                          Boolean(draft.category) &&
                          draft.category !== UNKNOWN_CATEGORY &&
                          Boolean(draft.subcategory.trim());
                        const patternMatchesSample =
                          cleanPattern.length > 0 &&
                          testPatternMatches(
                            { pattern: cleanPattern, matchType: draft.matchType },
                            group.sampleDescription
                          );
                        const hasChangedFromBaseline =
                          cleanPattern !== baseline.pattern.trim() ||
                          draft.matchType !== baseline.matchType ||
                          draft.category !== baseline.category ||
                          draft.subcategory !== baseline.subcategory ||
                          !group.matchedRuleId;
                        const canApply =
                          cleanPattern.length > 0 &&
                          hasValidCategory &&
                          patternMatchesSample &&
                          hasChangedFromBaseline;

                        const liveMatchCount =
                          isDirty && cleanPattern.length > 0 && patternMatchesSample
                            ? transactions.filter(
                                (t) =>
                                  isTxIncluded(t) &&
                                  testPatternMatches(
                                    { pattern: cleanPattern, matchType: draft.matchType },
                                    t.description
                                  )
                              ).length
                            : null;

                        const spanText =
                          group.firstYear === group.lastYear
                            ? String(group.firstYear)
                            : `${group.firstYear}–${group.lastYear}`;
                        const spanTooltip =
                          group.firstDate === group.lastDate
                            ? group.firstDate
                            : `${group.firstDate} to ${group.lastDate}`;

                        const allExcluded = excludePayments && group.includedCount === 0;
                        const mixedInclusion =
                          group.includedCount > 0 && group.excludedCount > 0;
                        const isChecked = group.excludedCount === 0 && group.includedCount > 0;

                        return (
                          <tr
                            key={rowKey}
                            className={`align-top ${
                              allExcluded
                                ? 'bg-slate-50/80 text-slate-400 hover:bg-slate-100/70'
                                : 'hover:bg-slate-50'
                            }`}
                          >
                            <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                ref={(el) => {
                                  if (el) el.indeterminate = mixedInclusion;
                                }}
                                disabled={!onToggleIncludeTransactionsBulk}
                                onChange={() =>
                                  onToggleIncludeTransactionsBulk?.(
                                    group.txIds,
                                    group.excludedCount > 0
                                  )
                                }
                                title={
                                  isChecked
                                    ? 'All transactions in group included — uncheck to exclude all'
                                    : mixedInclusion
                                    ? `${group.includedCount} included, ${group.excludedCount} excluded — check to include all`
                                    : 'All transactions in group excluded — check to include in spend'
                                }
                                aria-label={`Include group ${group.sampleDescription} in spend totals`}
                                className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 cursor-pointer"
                              />
                            </td>
                            <td
                              className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap tabular-nums"
                              title={spanTooltip}
                            >
                              {spanText}
                            </td>
                            <td className="py-2.5 px-3 max-w-[260px]">
                              <div
                                className={`font-mono truncate ${
                                  allExcluded ? 'text-slate-500' : 'text-slate-900'
                                }`}
                                title={group.sampleDescription}
                              >
                                {group.sampleDescription}
                              </div>
                              {group.distinctPayeeCount > 1 && (
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  +{group.distinctPayeeCount - 1} other payee variant
                                  {group.distinctPayeeCount - 1 === 1 ? '' : 's'}
                                </div>
                              )}
                              {allExcluded ? (
                                <div className="mt-1">
                                  <span className="inline-block text-[10px] font-medium text-slate-600 bg-slate-200/80 px-1.5 py-0.5 rounded">
                                    Excluded (Payment / Transfer)
                                  </span>
                                </div>
                              ) : group.excludedCount > 0 ? (
                                <div className="text-[10px] text-slate-500 mt-0.5">
                                  {group.excludedCount} excluded tx omitted from total
                                </div>
                              ) : group.totalSpend < 0 ? (
                                <div className="mt-1">
                                  <span className="inline-block text-[10px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                                    Net refund / credit (reduces spend)
                                  </span>
                                </div>
                              ) : null}
                            </td>
                            <td className="py-2 px-3 min-w-[175px] max-w-[230px]">
                              <input
                                type="text"
                                value={draft.pattern}
                                onChange={(e) =>
                                  updateRowDraft(rowKey, baseline, {
                                    pattern: e.target.value,
                                  })
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && canApply) {
                                    e.preventDefault();
                                    handleApplyRow(rowKey, { kind: 'group', group, baseline });
                                  } else if (e.key === 'Escape' && isDirty) {
                                    clearRowDraft(rowKey);
                                  }
                                }}
                                placeholder="Enter pattern..."
                                aria-label={`Pattern for ${group.sampleDescription}`}
                                className={`w-full px-2 py-1 text-xs font-mono bg-white border rounded focus:outline-none focus:ring-2 focus:ring-teal-500 ${
                                  cleanPattern.length > 0 && !patternMatchesSample
                                    ? 'border-amber-400 text-amber-800'
                                    : isDirty
                                    ? 'border-teal-600 text-slate-900'
                                    : 'border-slate-300 text-slate-900'
                                }`}
                              />
                              {cleanPattern.length > 0 && !patternMatchesSample && (
                                <div className="text-[10px] text-amber-700 mt-0.5">
                                  Does not match sample payee
                                </div>
                              )}
                              {liveMatchCount !== null && (
                                <div className="text-[10px] text-teal-700 mt-0.5 tabular-nums">
                                  Matches {liveMatchCount.toLocaleString()} tx
                                </div>
                              )}
                            </td>
                            {showAccountColumn && (
                              <td className="py-2.5 px-3 text-slate-600 max-w-[180px]">
                                <div className="truncate" title={group.accountSummary}>
                                  {group.accountSummary || '—'}
                                </div>
                              </td>
                            )}
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleDrillIntoGroup(group)}
                                title={`Show ${group.count} individual transactions`}
                                className="text-teal-700 hover:underline font-medium"
                              >
                                {group.count.toLocaleString()}
                              </button>
                            </td>
                            <td className="py-2 px-3">
                              {renderCategoryCell(
                                rowKey,
                                baseline,
                                draft,
                                group.sampleDescription
                              )}
                              {group.overriddenCount > 0 && (
                                <div className="text-[10px] text-amber-700 mt-0.5">
                                  {group.overriddenCount} overridden tx in group
                                </div>
                              )}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-mono font-semibold whitespace-nowrap tabular-nums ${
                                allExcluded
                                  ? 'text-slate-400'
                                  : group.totalSpend < 0
                                  ? 'text-emerald-700'
                                  : group.category === UNKNOWN_CATEGORY
                                  ? 'text-amber-800'
                                  : 'text-slate-900'
                              }`}
                            >
                              {allExcluded ? '$0.00' : formatExactCurrency(group.totalSpend)}
                            </td>
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={!canApply}
                                  onClick={() =>
                                    handleApplyRow(rowKey, { kind: 'group', group, baseline })
                                  }
                                  title={
                                    canApply
                                      ? 'Save pattern mapping rule'
                                      : 'Enter a matching Pattern and select a Category / Subcategory, then click Apply'
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-200 disabled:text-slate-400 rounded transition-colors"
                                >
                                  <Check className="w-3 h-3" />
                                  Apply
                                </button>
                                {isDirty && (
                                  <button
                                    type="button"
                                    onClick={() => clearRowDraft(rowKey)}
                                    className="p-1 text-slate-400 hover:text-slate-700 rounded"
                                    title="Discard pending edits"
                                    aria-label="Discard pending edits"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    : displayedTransactions.map((tx) => {
                        const rowKey = tx.id;
                        const baseline = getTxBaselineDraft(tx);
                        const draft = rowDrafts[rowKey] || baseline;
                        const isDirty = rowKey in rowDrafts;
                        const isOverrideMode = draft.scope === 'override';
                        const cleanPattern = draft.pattern.trim();
                        const hasValidCategory =
                          Boolean(draft.category) &&
                          draft.category !== UNKNOWN_CATEGORY &&
                          Boolean(draft.subcategory.trim());
                        const patternMatchesRow =
                          isOverrideMode ||
                          cleanPattern.length === 0 ||
                          testPatternMatches(
                            { pattern: cleanPattern, matchType: draft.matchType },
                            tx.description
                          );

                        const hasRuleChanges =
                          cleanPattern !== baseline.pattern.trim() ||
                          draft.matchType !== baseline.matchType ||
                          draft.category !== baseline.category ||
                          draft.subcategory !== baseline.subcategory ||
                          tx.isOverridden ||
                          !tx.matchedRuleId;

                        const hasOverrideChanges =
                          draft.category !== tx.category ||
                          draft.subcategory !== tx.subcategory ||
                          !tx.isOverridden;

                        const canApply = isOverrideMode
                          ? hasOverrideChanges && Boolean(draft.category)
                          : cleanPattern.length > 0 &&
                            hasValidCategory &&
                            patternMatchesRow &&
                            hasRuleChanges;

                        const liveMatchCount =
                          !isOverrideMode &&
                          isDirty &&
                          cleanPattern.length > 0 &&
                          patternMatchesRow
                            ? transactions.filter(
                                (t) =>
                                  isTxIncluded(t) &&
                                  testPatternMatches(
                                    { pattern: cleanPattern, matchType: draft.matchType },
                                    t.description
                                  )
                              ).length
                            : null;

                        const isChecked = !tx.isPaymentOrCredit;
                        const isExcludedFromSpend = excludePayments && Boolean(tx.isPaymentOrCredit);
                        const isIncludedRefund = !isExcludedFromSpend && tx.amount < 0;

                        return (
                          <tr
                            key={rowKey}
                            className={`align-top ${
                              isExcludedFromSpend
                                ? 'bg-slate-50/80 text-slate-400 hover:bg-slate-100/70'
                                : 'hover:bg-slate-50'
                            }`}
                          >
                            <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                disabled={!onToggleIncludeTransaction}
                                onChange={(e) =>
                                  onToggleIncludeTransaction?.(tx.id, e.target.checked)
                                }
                                title={
                                  isChecked
                                    ? 'Included in spend totals — uncheck to exclude (e.g. bill payment or bank transfer)'
                                    : excludePayments
                                    ? 'Excluded from spend totals — check to include'
                                    : 'Marked as payment/transfer (global exclusion setting is off)'
                                }
                                aria-label={`Include ${tx.description} (${formatExactCurrency(tx.amount)}) in spend totals`}
                                className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 cursor-pointer"
                              />
                            </td>
                            <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap tabular-nums">
                              {tx.date}
                            </td>
                            <td className="py-2.5 px-3 max-w-[260px]">
                              <div
                                className={`font-mono truncate ${
                                  isExcludedFromSpend ? 'text-slate-500' : 'text-slate-900'
                                }`}
                                title={tx.description}
                              >
                                {tx.description}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                {isExcludedFromSpend && (
                                  <span className="inline-block text-[10px] font-medium text-slate-600 bg-slate-200/80 px-1.5 py-0.5 rounded">
                                    Excluded (Payment / Transfer)
                                  </span>
                                )}
                                {!excludePayments && tx.isPaymentOrCredit && (
                                  <span className="inline-block text-[10px] font-medium text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded">
                                    Payment / Transfer (included by setting)
                                  </span>
                                )}
                                {isIncludedRefund && (
                                  <span className="inline-block text-[10px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                                    Refund / credit (reduces spend)
                                  </span>
                                )}
                                {tx.isOverridden && (
                                  <span className="text-[10px] text-amber-700">
                                    Overridden
                                    {tx.matchedPattern ? ` (rule: ${tx.matchedPattern})` : ''}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2 px-3 min-w-[170px] max-w-[225px]">
                              {isOverrideMode ? (
                                <div className="px-2 py-1 text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded italic">
                                  Single-tx override
                                </div>
                              ) : (
                                <>
                                  <input
                                    type="text"
                                    value={draft.pattern}
                                    onChange={(e) =>
                                      updateRowDraft(rowKey, baseline, {
                                        pattern: e.target.value,
                                      })
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' && canApply) {
                                        e.preventDefault();
                                        handleApplyRow(rowKey, { kind: 'tx', tx, baseline });
                                      } else if (e.key === 'Escape' && isDirty) {
                                        clearRowDraft(rowKey);
                                      }
                                    }}
                                    placeholder="Enter pattern..."
                                    aria-label={`Pattern for ${tx.description}`}
                                    className={`w-full px-2 py-1 text-xs font-mono bg-white border rounded focus:outline-none focus:ring-2 focus:ring-teal-500 ${
                                      cleanPattern.length > 0 && !patternMatchesRow
                                        ? 'border-amber-400 text-amber-800'
                                        : isDirty
                                        ? 'border-teal-600 text-slate-900'
                                        : 'border-slate-300 text-slate-900'
                                    }`}
                                  />
                                  {cleanPattern.length > 0 && !patternMatchesRow && (
                                    <div className="text-[10px] text-amber-700 mt-0.5">
                                      Does not match payee
                                    </div>
                                  )}
                                  {liveMatchCount !== null && (
                                    <div className="text-[10px] text-teal-700 mt-0.5 tabular-nums">
                                      Matches {liveMatchCount.toLocaleString()} tx
                                    </div>
                                  )}
                                </>
                              )}
                            </td>
                            {showAccountColumn && (
                              <td className="py-2.5 px-3 text-slate-600 max-w-[200px]">
                                <div
                                  className="truncate font-medium text-slate-700"
                                  title={tx.accountName || tx.cardName}
                                >
                                  {tx.accountName || tx.cardName}
                                </div>
                                <div
                                  className="text-[10px] font-mono text-slate-400 truncate"
                                  title={tx.sourceFile}
                                >
                                  {tx.accountNumber ? `${tx.accountNumber} · ` : ''}
                                  {tx.sourceFile}
                                </div>
                              </td>
                            )}
                            <td className="py-2 px-3">
                              {renderCategoryCell(rowKey, baseline, draft, tx.description)}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-mono font-semibold whitespace-nowrap tabular-nums ${
                                isExcludedFromSpend
                                  ? 'text-slate-400 line-through font-medium'
                                  : isIncludedRefund
                                  ? 'text-emerald-700'
                                  : 'text-slate-900'
                              }`}
                            >
                              {formatExactCurrency(tx.amount)}
                            </td>
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <select
                                  aria-label={`Apply scope for ${tx.description}`}
                                  value={draft.scope}
                                  onChange={(e) =>
                                    updateRowDraft(rowKey, baseline, {
                                      scope: e.target.value as 'rule' | 'override',
                                    })
                                  }
                                  className="px-1.5 py-1 text-[11px] bg-white border border-slate-300 rounded text-slate-700 focus:outline-none focus:ring-1 focus:ring-teal-600"
                                >
                                  <option value="rule">Rule</option>
                                  <option value="override">Override tx</option>
                                </select>
                                <button
                                  type="button"
                                  disabled={!canApply}
                                  onClick={() =>
                                    handleApplyRow(rowKey, { kind: 'tx', tx, baseline })
                                  }
                                  title={
                                    isOverrideMode
                                      ? 'Apply category override to this transaction only'
                                      : canApply
                                      ? 'Apply pattern mapping rule'
                                      : 'Enter a matching Pattern and choose a Category / Subcategory first'
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-200 disabled:text-slate-400 rounded transition-colors"
                                >
                                  <Check className="w-3 h-3" />
                                  Apply
                                </button>
                                {isDirty && (
                                  <button
                                    type="button"
                                    onClick={() => clearRowDraft(rowKey)}
                                    className="p-1 text-slate-400 hover:text-slate-700 rounded"
                                    title="Discard pending edits"
                                    aria-label="Discard pending edits"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {tx.isOverridden && onClearManualCategorize && !isDirty && (
                                  <button
                                    type="button"
                                    onClick={() => onClearManualCategorize(tx.id)}
                                    className="text-[11px] text-slate-500 hover:text-rose-700 hover:underline pl-1"
                                    title="Clear transaction override and revert to rule"
                                  >
                                    Reset
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                </tbody>
              </table>
            </div>

            {activeRowTotal > PAGE_SIZE && (
              <div className="flex flex-wrap items-center justify-between gap-3 mt-4 text-xs text-slate-600">
                <div className="tabular-nums">
                  {showAllRows
                    ? `Showing all ${activeRowTotal.toLocaleString()} ${
                        groupTransactions ? 'groups' : 'transactions'
                      }`
                    : `Showing ${((clampedPage - 1) * PAGE_SIZE + 1).toLocaleString()}–${Math.min(
                        clampedPage * PAGE_SIZE,
                        activeRowTotal
                      ).toLocaleString()} of ${activeRowTotal.toLocaleString()} ${
                        groupTransactions ? 'groups' : 'transactions'
                      }`}
                </div>
                <div className="flex items-center gap-2">
                  {!showAllRows && (
                    <>
                      <button
                        type="button"
                        disabled={clampedPage <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="px-2.5 py-1 bg-white border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-40"
                      >
                        Previous
                      </button>
                      <span className="font-mono tabular-nums">
                        Page {clampedPage} / {totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={clampedPage >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        className="px-2.5 py-1 bg-white border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-40"
                      >
                        Next
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowAllRows((prev) => !prev)}
                    className="px-2.5 py-1 font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded"
                  >
                    {showAllRows
                      ? 'Paginate (200 / page)'
                      : `Show All (${activeRowTotal.toLocaleString()})`}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
