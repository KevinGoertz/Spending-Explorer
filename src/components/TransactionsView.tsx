import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  Pencil,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  CategorizedTransaction,
  CategoryConfig,
  PayeeAliasConfig,
  PayeeAliasRule,
  RuleMatchType,
  TransactionFilterState,
} from '../types/finance';
import {
  filterActiveSpending,
  formatCurrency,
  mergeCategoriesIntoConfig,
  testAliasMatches,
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
  | 'alias-asc'
  | 'alias-desc'
  | 'account-asc'
  | 'account-desc'
  | 'count-desc'
  | 'count-asc'
  | 'category-asc'
  | 'category-desc'
  | 'amount-desc'
  | 'amount-asc';

interface GroupedPayeeRow {
  key: string;
  normalizedPayee: string;
  sampleDescription: string;
  count: number;
  totalSpend: number;
  firstDate: string;
  lastDate: string;
  firstYear: number;
  lastYear: number;
  accountSummary: string;
  category: string;
  subcategory: string;
  hasMixedCategories: boolean;
  manualOverrideCount: number;
}

interface TransactionsViewProps {
  transactions: CategorizedTransaction[];
  categoryConfig: CategoryConfig;
  aliasConfig: PayeeAliasConfig;
  excludePayments: boolean;
  filter: TransactionFilterState;
  onChangeFilter: (next: TransactionFilterState) => void;
  groupTransactions: boolean;
  onToggleGroupTransactions: (grouped: boolean) => void;
  onBackToOrigin?: () => void;
  onManualCategorize: (txId: string, category: string, subcategory: string) => void;
  onClearManualCategorize?: (txId: string) => void;
  onUpdateCategories: (next: CategoryConfig) => void;
  onQuickMapNormalizedPayee: (
    normalizedPayee: string,
    category: string,
    subcategory: string
  ) => void;
  onBulkApplyAliases: (
    entries: Array<{
      pattern: string;
      matchType: RuleMatchType;
      priority: number;
      normalizedPayee: string;
    }>
  ) => { added: number; updated: number; removed: number };
  onUpdateAlias: (aliasId: string, updates: Partial<PayeeAliasRule>) => void;
  onDeleteAlias: (aliasId: string) => void;
}

const PAGE_SIZE = 200;

export const TransactionsView: React.FC<TransactionsViewProps> = ({
  transactions,
  categoryConfig,
  aliasConfig,
  excludePayments,
  filter,
  onChangeFilter,
  groupTransactions,
  onToggleGroupTransactions,
  onBackToOrigin,
  onManualCategorize,
  onClearManualCategorize,
  onUpdateCategories,
  onQuickMapNormalizedPayee,
  onBulkApplyAliases,
  onUpdateAlias,
  onDeleteAlias,
}) => {
  const [sortBy, setSortBy] = useState<SortKey>('date-desc');
  const [page, setPage] = useState(1);
  const [showAllRows, setShowAllRows] = useState(false);
  const [editScope, setEditScope] = useState<'transaction' | 'payee'>('transaction');
  const [showAccountColumn, setShowAccountColumn] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(SHOW_ACCOUNT_COL_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [lastEditNotice, setLastEditNotice] = useState<
    | {
        mode: 'transaction' | 'payee';
        txId?: string;
        normalizedPayee: string;
        matchingCount: number;
        category: string;
        subcategory: string;
      }
    | {
        mode: 'alias-save' | 'alias-remove';
        pattern: string;
        normalizedPayee: string;
        matchingCount: number;
      }
    | null
  >(null);

  const [editingAliasTxId, setEditingAliasTxId] = useState<string | null>(null);
  const [editingAliasText, setEditingAliasText] = useState('');
  const [editingAliasPattern, setEditingAliasPattern] = useState('');
  const [isPatternManuallyEdited, setIsPatternManuallyEdited] = useState(false);
  const cancelAliasEditRef = useRef(false);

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

  // Reset pagination whenever filter, grouping, or sort changes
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
    groupTransactions,
    sortBy,
  ]);

  // Keep sort key valid when switching between grouped and ungrouped views
  useEffect(() => {
    if (!groupTransactions && (sortBy === 'count-desc' || sortBy === 'count-asc')) {
      setSortBy('date-desc');
    } else if (groupTransactions && (sortBy === 'alias-asc' || sortBy === 'alias-desc')) {
      setSortBy('payee-asc');
    }
  }, [groupTransactions, sortBy]);

  const aliasRuleById = useMemo(() => {
    const map = new Map<string, PayeeAliasRule>();
    for (const rule of aliasConfig.rules) {
      map.set(rule.id, rule);
    }
    return map;
  }, [aliasConfig.rules]);

  const activeTransactions = useMemo(
    () => filterActiveSpending(transactions, excludePayments),
    [transactions, excludePayments]
  );

  const availableYears = useMemo(() => {
    const set = new Set<number>();
    for (const tx of activeTransactions) {
      set.add(tx.year);
    }
    return Array.from(set).sort((a, b) => b - a);
  }, [activeTransactions]);

  const availableCategories = useMemo(() => {
    const names = new Set<string>(categoryConfig.categories.map((c) => c.name));
    for (const tx of activeTransactions) {
      if (tx.category && tx.category !== UNKNOWN_CATEGORY) {
        names.add(tx.category);
      }
    }
    const sorted = Array.from(names).sort((a, b) => a.localeCompare(b));
    sorted.push(UNKNOWN_CATEGORY);
    return sorted;
  }, [categoryConfig.categories, activeTransactions]);

  const availableSubcategories = useMemo(() => {
    if (filter.category === 'ALL') return [];
    if (filter.category === UNKNOWN_CATEGORY) return [UNKNOWN_SUBCATEGORY];
    const set = new Set<string>();
    const cfgCat = categoryConfig.categories.find((c) => c.name === filter.category);
    if (cfgCat) {
      for (const s of cfgCat.subcategories) set.add(s);
    }
    for (const tx of activeTransactions) {
      if (tx.category === filter.category && tx.subcategory) {
        set.add(tx.subcategory);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [filter.category, categoryConfig.categories, activeTransactions]);

  const availableAccounts = useMemo(() => {
    const set = new Set<string>();
    for (const tx of activeTransactions) {
      const acct = (tx.accountName || tx.cardName || '').trim();
      if (acct) set.add(acct);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeTransactions]);

  const filteredTransactions = useMemo(() => {
    const q = filter.search.trim().toLowerCase();
    return activeTransactions.filter((tx) => {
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
          tx.normalizedMerchant,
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
  }, [activeTransactions, filter]);

  const sortedTransactions = useMemo(() => {
    return [...filteredTransactions].sort((a, b) => {
      const rawA = a.description.trim();
      const rawB = b.description.trim();
      const aliasA = a.aliasSource === 'alias' ? a.normalizedMerchant.trim() : '';
      const aliasB = b.aliasSource === 'alias' ? b.normalizedMerchant.trim() : '';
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
        case 'alias-asc':
          if (Boolean(aliasA) !== Boolean(aliasB)) return aliasA ? -1 : 1;
          return (
            aliasA.localeCompare(aliasB, undefined, { sensitivity: 'base' }) ||
            rawA.localeCompare(rawB, undefined, { sensitivity: 'base' })
          );
        case 'alias-desc':
          if (Boolean(aliasA) !== Boolean(aliasB)) return aliasA ? -1 : 1;
          return (
            aliasB.localeCompare(aliasA, undefined, { sensitivity: 'base' }) ||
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
        normalizedPayee: string;
        sampleDescription: string;
        count: number;
        totalSpend: number;
        firstDate: string;
        lastDate: string;
        firstYear: number;
        lastYear: number;
        accounts: Set<string>;
        categoryCounts: Map<string, { category: string; subcategory: string; spend: number; fromRule: boolean }>;
        manualOverrideCount: number;
      }
    >();

    for (const tx of filteredTransactions) {
      const displayPayee = (tx.normalizedMerchant || tx.description).trim();
      const key = displayPayee.toUpperCase();
      let bucket = map.get(key);
      if (!bucket) {
        bucket = {
          normalizedPayee: displayPayee,
          sampleDescription: tx.description,
          count: 0,
          totalSpend: 0,
          firstDate: tx.date,
          lastDate: tx.date,
          firstYear: tx.year,
          lastYear: tx.year,
          accounts: new Set<string>(),
          categoryCounts: new Map(),
          manualOverrideCount: 0,
        };
        map.set(key, bucket);
      }

      bucket.count += 1;
      bucket.totalSpend += tx.amount;
      if (tx.date < bucket.firstDate) bucket.firstDate = tx.date;
      if (tx.date > bucket.lastDate) bucket.lastDate = tx.date;
      if (tx.year < bucket.firstYear) bucket.firstYear = tx.year;
      if (tx.year > bucket.lastYear) bucket.lastYear = tx.year;

      const acct = (tx.accountName || tx.cardName || '').trim();
      if (acct) bucket.accounts.add(acct);
      if (tx.mappingSource === 'manual') bucket.manualOverrideCount += 1;

      const catKey = `${tx.category}\u0000${tx.subcategory}`;
      const existingCat = bucket.categoryCounts.get(catKey);
      if (existingCat) {
        existingCat.spend += tx.amount;
        if (tx.mappingSource === 'rule') existingCat.fromRule = true;
      } else {
        bucket.categoryCounts.set(catKey, {
          category: tx.category,
          subcategory: tx.subcategory,
          spend: tx.amount,
          fromRule: tx.mappingSource === 'rule',
        });
      }
    }

    const rows: GroupedPayeeRow[] = [];
    for (const [key, b] of map.entries()) {
      const catChoices = Array.from(b.categoryCounts.values()).sort((a, c) => {
        if (a.fromRule !== c.fromRule) return a.fromRule ? -1 : 1;
        return Math.abs(c.spend) - Math.abs(a.spend);
      });
      const primary = catChoices[0] || {
        category: UNKNOWN_CATEGORY,
        subcategory: UNKNOWN_SUBCATEGORY,
      };
      const acctList = Array.from(b.accounts).sort((a, c) => a.localeCompare(c));
      rows.push({
        key,
        normalizedPayee: b.normalizedPayee,
        sampleDescription: b.sampleDescription,
        count: b.count,
        totalSpend: b.totalSpend,
        firstDate: b.firstDate,
        lastDate: b.lastDate,
        firstYear: b.firstYear,
        lastYear: b.lastYear,
        accountSummary: acctList.join(', '),
        category: primary.category,
        subcategory: primary.subcategory,
        hasMixedCategories: catChoices.length > 1,
        manualOverrideCount: b.manualOverrideCount,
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
            a.normalizedPayee.localeCompare(b.normalizedPayee, undefined, {
              sensitivity: 'base',
            }) || b.totalSpend - a.totalSpend
          );
        case 'payee-desc':
          return (
            b.normalizedPayee.localeCompare(a.normalizedPayee, undefined, {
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
  }, [groupTransactions, filteredTransactions, sortBy]);

  const summaryStats = useMemo(() => {
    let totalSpend = 0;
    let maxTx = 0;
    const payees = new Set<string>();
    for (const tx of filteredTransactions) {
      totalSpend += tx.amount;
      if (tx.amount > maxTx) maxTx = tx.amount;
      payees.add((tx.normalizedMerchant || tx.description).trim().toUpperCase());
    }
    return {
      totalSpend,
      count: filteredTransactions.length,
      avg: filteredTransactions.length > 0 ? totalSpend / filteredTransactions.length : 0,
      maxTx,
      uniquePayees: payees.size,
    };
  }, [filteredTransactions]);

  const hasActiveFilter =
    filter.year !== 'ALL' ||
    filter.month !== 'ALL' ||
    filter.category !== 'ALL' ||
    filter.subcategory !== 'ALL' ||
    filter.account !== 'ALL' ||
    filter.search.trim().length > 0;

  const activeRowTotal = groupTransactions
    ? groupedPayees.length
    : sortedTransactions.length;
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
    col: 'date' | 'payee' | 'alias' | 'account' | 'count' | 'category' | 'amount'
  ) => {
    setSortBy((prev) => {
      if (col === 'date') return prev === 'date-desc' ? 'date-asc' : 'date-desc';
      if (col === 'amount') return prev === 'amount-desc' ? 'amount-asc' : 'amount-desc';
      if (col === 'count') return prev === 'count-desc' ? 'count-asc' : 'count-desc';
      return prev === `${col}-asc` ? `${col}-desc` : `${col}-asc`;
    });
  };

  const renderSortIcon = (
    col: 'date' | 'payee' | 'alias' | 'account' | 'count' | 'category' | 'amount'
  ) => {
    if (sortBy === `${col}-asc`) return <ArrowUp className="w-3 h-3 text-teal-700 shrink-0" />;
    if (sortBy === `${col}-desc`) return <ArrowDown className="w-3 h-3 text-teal-700 shrink-0" />;
    return <ArrowUpDown className="w-3 h-3 text-slate-400 shrink-0" />;
  };

  const countMatchingPayeeTransactions = (normalizedPayee: string) => {
    const targetUpper = normalizedPayee.trim().toUpperCase();
    return activeTransactions.filter(
      (t) => (t.normalizedMerchant || t.description).trim().toUpperCase() === targetUpper
    ).length;
  };

  const startEditingInlineAlias = (
    tx: CategorizedTransaction,
    matchedRule?: PayeeAliasRule
  ) => {
    cancelAliasEditRef.current = false;
    setEditingAliasTxId(tx.id);
    if (matchedRule) {
      setEditingAliasText(tx.aliasSource === 'alias' ? tx.normalizedMerchant : '');
      setEditingAliasPattern(matchedRule.pattern);
      setIsPatternManuallyEdited(true);
    } else {
      setEditingAliasText('');
      setEditingAliasPattern('');
      setIsPatternManuallyEdited(false);
    }
  };

  const cancelInlineAliasEdit = () => {
    cancelAliasEditRef.current = true;
    setEditingAliasTxId(null);
    setEditingAliasText('');
    setEditingAliasPattern('');
    setIsPatternManuallyEdited(false);
  };

  const commitInlineAliasEdit = (
    _tx: CategorizedTransaction,
    matchedRule?: PayeeAliasRule
  ) => {
    if (cancelAliasEditRef.current) {
      cancelAliasEditRef.current = false;
      setEditingAliasTxId(null);
      return;
    }

    const nextAlias = editingAliasText.trim();
    const nextPattern = (
      isPatternManuallyEdited ? editingAliasPattern : editingAliasText
    ).trim() || nextAlias;

    if (!nextAlias) {
      setEditingAliasTxId(null);
      return;
    }

    if (
      matchedRule &&
      nextAlias === matchedRule.normalizedPayee &&
      nextPattern === matchedRule.pattern
    ) {
      setEditingAliasTxId(null);
      return;
    }

    const matchType: RuleMatchType = matchedRule?.matchType || 'contains';
    const matchingCount = activeTransactions.filter((t) =>
      testAliasMatches(
        {
          pattern: nextPattern,
          matchType,
          caseSensitive: matchedRule?.caseSensitive,
        },
        t.description
      )
    ).length;

    if (matchedRule) {
      const existingOther = aliasConfig.rules.find(
        (r) =>
          r.id !== matchedRule.id &&
          r.pattern.trim().toUpperCase() === nextPattern.toUpperCase() &&
          r.matchType === matchedRule.matchType
      );
      if (existingOther) {
        onUpdateAlias(existingOther.id, {
          normalizedPayee: nextAlias,
          pattern: nextPattern,
        });
        onDeleteAlias(matchedRule.id);
      } else {
        onUpdateAlias(matchedRule.id, {
          normalizedPayee: nextAlias,
          pattern: nextPattern,
        });
      }
    } else {
      onBulkApplyAliases([
        {
          pattern: nextPattern,
          matchType: 'contains',
          priority: 50,
          normalizedPayee: nextAlias,
        },
      ]);
    }

    setLastEditNotice({
      mode: 'alias-save',
      pattern: nextPattern,
      normalizedPayee: nextAlias,
      matchingCount,
    });
    setEditingAliasTxId(null);
  };

  const handleDeleteInlineAlias = (matchedRule: PayeeAliasRule) => {
    cancelAliasEditRef.current = true;
    const matchingCount = activeTransactions.filter((t) =>
      testAliasMatches(matchedRule, t.description)
    ).length;
    onDeleteAlias(matchedRule.id);
    setEditingAliasTxId(null);
    setLastEditNotice({
      mode: 'alias-remove',
      pattern: matchedRule.pattern,
      normalizedPayee: matchedRule.normalizedPayee,
      matchingCount,
    });
  };

  const applyRowCategorySelection = (
    target:
      | { kind: 'tx'; tx: CategorizedTransaction }
      | { kind: 'group'; group: GroupedPayeeRow },
    category: string,
    subcategory: string
  ) => {
    if (target.kind === 'group') {
      const matchingCount = countMatchingPayeeTransactions(target.group.normalizedPayee);
      onQuickMapNormalizedPayee(target.group.normalizedPayee, category, subcategory);
      setLastEditNotice({
        mode: 'payee',
        normalizedPayee: target.group.normalizedPayee,
        matchingCount,
        category,
        subcategory,
      });
      return;
    }

    const tx = target.tx;
    const payee = (tx.normalizedMerchant || tx.description).trim();
    const matchingCount = countMatchingPayeeTransactions(payee);

    if (editScope === 'payee') {
      onQuickMapNormalizedPayee(payee, category, subcategory);
      setLastEditNotice({
        mode: 'payee',
        txId: tx.id,
        normalizedPayee: payee,
        matchingCount,
        category,
        subcategory,
      });
    } else {
      onManualCategorize(tx.id, category, subcategory);
      setLastEditNotice({
        mode: 'transaction',
        txId: tx.id,
        normalizedPayee: payee,
        matchingCount,
        category,
        subcategory,
      });
    }
  };

  const handleSaveInlineNewCategory = (
    target:
      | { kind: 'tx'; tx: CategorizedTransaction }
      | { kind: 'group'; group: GroupedPayeeRow }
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

    applyRowCategorySelection(target, canonicalCat, canonicalSub);
    setInlineNewCatRowId(null);
    setInlineCatInput('');
    setInlineCatSubInput('');
  };

  const handleSaveInlineNewSubcategory = (
    target:
      | { kind: 'tx'; tx: CategorizedTransaction }
      | { kind: 'group'; group: GroupedPayeeRow },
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

    applyRowCategorySelection(target, canonicalCat, canonicalSub);
    setInlineNewSubRowId(null);
    setInlineSubTargetCat('');
    setInlineSubInput('');
  };

  const handleResetFilters = () => {
    onChangeFilter({
      year: 'ALL',
      month: 'ALL',
      category: 'ALL',
      subcategory: 'ALL',
      account: 'ALL',
      search: '',
      originSection: undefined,
    });
  };

  const handleDrillIntoPayee = (normalizedPayee: string) => {
    onChangeFilter({
      ...filter,
      search: normalizedPayee,
    });
    onToggleGroupTransactions(false);
  };

  const renderCategoryCell = (
    rowId: string,
    target:
      | { kind: 'tx'; tx: CategorizedTransaction }
      | { kind: 'group'; group: GroupedPayeeRow },
    category: string,
    subcategory: string,
    labelSubject: string
  ) => {
    if (inlineNewCatRowId === rowId) {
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
                handleSaveInlineNewCategory(target);
              } else if (e.key === 'Escape') {
                setInlineNewCatRowId(null);
              }
            }}
            placeholder="New category..."
            className="px-2 py-1 text-xs bg-white border border-teal-500 rounded w-36 focus:outline-none"
          />
          <input
            type="text"
            value={inlineCatSubInput}
            onChange={(e) => setInlineCatSubInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSaveInlineNewCategory(target);
              } else if (e.key === 'Escape') {
                setInlineNewCatRowId(null);
              }
            }}
            placeholder="Subcategory (General)"
            className="px-2 py-1 text-xs bg-white border border-slate-300 rounded w-36 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => handleSaveInlineNewCategory(target)}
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

    if (inlineNewSubRowId === rowId) {
      return (
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="Select existing category for new subcategory"
            value={inlineSubTargetCat}
            onChange={(e) => setInlineSubTargetCat(e.target.value)}
            className="px-2 py-1 text-xs bg-white border border-slate-300 rounded max-w-[160px] focus:outline-none focus:ring-1 focus:ring-teal-600"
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
                handleSaveInlineNewSubcategory(target, inlineSubTargetCat);
              } else if (e.key === 'Escape') {
                setInlineNewSubRowId(null);
              }
            }}
            placeholder="New subcategory..."
            className="px-2 py-1 text-xs bg-white border border-teal-500 rounded w-36 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => handleSaveInlineNewSubcategory(target, inlineSubTargetCat)}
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
        category={category}
        subcategory={subcategory}
        ariaLabel={`Category for ${labelSubject}`}
        onChange={(cat, sub) => applyRowCategorySelection(target, cat, sub)}
        onRequestNewCategory={(typed) => {
          setInlineNewSubRowId(null);
          setInlineNewCatRowId(rowId);
          setInlineCatInput(typed || '');
          setInlineCatSubInput('');
        }}
        onRequestNewSubcategory={(cat, typed) => {
          const fallbackCat = categoryConfig.categories[0]?.name || '';
          setInlineNewCatRowId(null);
          setInlineNewSubRowId(rowId);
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
              {excludePayments ? ' · Payments & credits excluded' : ' · Including payments & credits'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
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
                placeholder="Payee, file, amount..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Totals Verification KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Filtered Total</div>
          <div className="text-2xl font-semibold font-mono text-teal-800 tabular-nums mt-1">
            {formatCurrency(summaryStats.totalSpend)}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1 tabular-nums">
            Exact: {formatExactCurrency(summaryStats.totalSpend)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Matching Transactions</div>
          <div className="text-2xl font-semibold font-mono text-slate-900 tabular-nums mt-1">
            {summaryStats.count.toLocaleString()}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            of {activeTransactions.length.toLocaleString()} active transactions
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

      {/* Unified Transactions & Payees Table */}
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              {groupTransactions
                ? `Grouped by Payee (${groupedPayees.length.toLocaleString()})`
                : `Transactions (${filteredTransactions.length.toLocaleString()})`}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {groupTransactions
                ? 'Aggregated by Payee (Raw Payee or matched Payee Alias). Selecting a category updates the payee mapping rule across all matching transactions.'
                : 'Shows Raw Payee and any matched Payee Alias. Click any Payee Alias cell to add or edit an alias rule, or update categories inline.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {!groupTransactions && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-500 whitespace-nowrap">Edits apply to:</span>
                <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md">
                  <button
                    type="button"
                    onClick={() => setEditScope('transaction')}
                    className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                      editScope === 'transaction'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    This Transaction
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditScope('payee')}
                    className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                      editScope === 'payee'
                        ? 'bg-teal-700 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Payee Mapping
                  </button>
                </div>
              </div>
            )}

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
            <div className="flex flex-wrap items-center gap-2">
              {lastEditNotice.mode === 'transaction' ? (
                <>
                  <span>
                    Updated <strong>this transaction only</strong> (
                    <span className="font-mono">{lastEditNotice.normalizedPayee}</span>) →{' '}
                    <strong>
                      {lastEditNotice.category} / {lastEditNotice.subcategory}
                    </strong>
                    .
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onQuickMapNormalizedPayee(
                        lastEditNotice.normalizedPayee,
                        lastEditNotice.category,
                        lastEditNotice.subcategory
                      );
                      setLastEditNotice({
                        ...lastEditNotice,
                        mode: 'payee',
                      });
                    }}
                    className="px-2.5 py-1 font-medium text-white bg-teal-700 hover:bg-teal-800 rounded whitespace-nowrap"
                  >
                    Update Mapping for all {lastEditNotice.matchingCount.toLocaleString()} &ldquo;
                    {lastEditNotice.normalizedPayee}&rdquo; transactions
                  </button>
                </>
              ) : lastEditNotice.mode === 'payee' ? (
                <span>
                  Updated payee mapping:{' '}
                  <span className="font-mono font-medium">{lastEditNotice.normalizedPayee}</span> →{' '}
                  <strong>
                    {lastEditNotice.category} / {lastEditNotice.subcategory}
                  </strong>{' '}
                  ({lastEditNotice.matchingCount.toLocaleString()} matching transaction
                  {lastEditNotice.matchingCount === 1 ? '' : 's'}).
                </span>
              ) : lastEditNotice.mode === 'alias-save' ? (
                <span>
                  Saved Payee Alias: Payee Search Pattern{' '}
                  <span className="font-mono">&ldquo;{lastEditNotice.pattern}&rdquo;</span> →{' '}
                  <strong className="font-medium">{lastEditNotice.normalizedPayee}</strong> (
                  {lastEditNotice.matchingCount.toLocaleString()} matching transaction
                  {lastEditNotice.matchingCount === 1 ? '' : 's'}).
                </span>
              ) : lastEditNotice.mode === 'alias-remove' ? (
                <span>
                  Removed Payee Alias: Payee Search Pattern{' '}
                  <span className="font-mono">&ldquo;{lastEditNotice.pattern}&rdquo;</span> →{' '}
                  {lastEditNotice.normalizedPayee}.
                </span>
              ) : null}
            </div>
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
                        <span>{groupTransactions ? 'Payee' : 'Raw Payee'}</span>
                        {renderSortIcon('payee')}
                      </button>
                    </th>
                    {!groupTransactions && (
                      <th className="text-left font-medium py-2.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleColumnSort('alias')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          <span>Payee Alias</span>
                          {renderSortIcon('alias')}
                        </button>
                      </th>
                    )}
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
                      Scope / Action
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {groupTransactions
                    ? displayedGroups.map((group) => {
                        const spanText =
                          group.firstYear === group.lastYear
                            ? String(group.firstYear)
                            : `${group.firstYear}–${group.lastYear}`;
                        const spanTooltip =
                          group.firstDate === group.lastDate
                            ? group.firstDate
                            : `${group.firstDate} to ${group.lastDate}`;

                        return (
                          <tr key={group.key} className="hover:bg-slate-50">
                            <td
                              className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap tabular-nums"
                              title={spanTooltip}
                            >
                              {spanText}
                            </td>
                            <td className="py-2 px-3 max-w-sm">
                              <div
                                className="font-medium text-slate-900 truncate"
                                title={`Sample statement line: ${group.sampleDescription}`}
                              >
                                {group.normalizedPayee}
                              </div>
                            </td>
                            {showAccountColumn && (
                              <td className="py-2 px-3 text-slate-600 max-w-[200px]">
                                <div className="truncate" title={group.accountSummary}>
                                  {group.accountSummary || '—'}
                                </div>
                              </td>
                            )}
                            <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleDrillIntoPayee(group.normalizedPayee)}
                                title={`Show ${group.count} individual transactions for ${group.normalizedPayee}`}
                                className="text-teal-700 hover:underline font-medium"
                              >
                                {group.count.toLocaleString()}
                              </button>
                            </td>
                            <td className="py-2 px-3">
                              {renderCategoryCell(
                                group.key,
                                { kind: 'group', group },
                                group.category,
                                group.subcategory,
                                group.normalizedPayee
                              )}
                            </td>
                            <td
                              className={`py-2 px-3 text-right font-mono font-semibold whitespace-nowrap tabular-nums ${
                                group.category === UNKNOWN_CATEGORY
                                  ? 'text-amber-800'
                                  : 'text-slate-900'
                              }`}
                            >
                              {formatExactCurrency(group.totalSpend)}
                            </td>
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                {group.hasMixedCategories ? (
                                  <span
                                    className="text-[11px] text-amber-700"
                                    title={`${group.manualOverrideCount} manual transaction override(s) inside this payee group`}
                                  >
                                    Mixed ({group.manualOverrideCount} custom)
                                  </span>
                                ) : group.category === UNKNOWN_CATEGORY ? (
                                  <span className="text-[11px] text-amber-700">Unmapped</span>
                                ) : (
                                  <span className="text-[11px] text-slate-400">Payee rule</span>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleDrillIntoPayee(group.normalizedPayee)}
                                  className="text-[11px] font-medium text-teal-700 hover:underline"
                                >
                                  View Tx
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    : displayedTransactions.map((tx) => {
                        const matchedRule = tx.matchedAliasId
                          ? aliasRuleById.get(tx.matchedAliasId)
                          : undefined;
                        const aliasDisplay =
                          tx.aliasSource === 'alias' ? tx.normalizedMerchant.trim() : '';
                        const isEditingAlias = editingAliasTxId === tx.id;
                        const draftPattern = (
                          isPatternManuallyEdited ? editingAliasPattern : editingAliasText
                        ).trim();
                        const patternMatchesRow =
                          isEditingAlias && draftPattern.length > 0
                            ? testAliasMatches(
                                {
                                  pattern: draftPattern,
                                  matchType: matchedRule?.matchType || 'contains',
                                  caseSensitive: matchedRule?.caseSensitive,
                                },
                                tx.description
                              )
                            : true;

                        return (
                          <tr key={tx.id} className="hover:bg-slate-50">
                            <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap tabular-nums">
                              {tx.date}
                            </td>
                            <td className="py-2 px-3 max-w-[260px]">
                              <div
                                className="font-mono text-slate-900 truncate"
                                title={tx.description}
                              >
                                {tx.description}
                              </div>
                            </td>
                            <td className="py-2 px-3 min-w-[185px] max-w-[260px]">
                              {isEditingAlias ? (
                                <div
                                  className="space-y-1"
                                  onBlur={(e) => {
                                    const nextFocus = e.relatedTarget as Node | null;
                                    if (nextFocus && e.currentTarget.contains(nextFocus)) {
                                      return;
                                    }
                                    commitInlineAliasEdit(tx, matchedRule);
                                  }}
                                >
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="text"
                                      autoFocus
                                      value={editingAliasText}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setEditingAliasText(val);
                                        if (!isPatternManuallyEdited) {
                                          setEditingAliasPattern(val);
                                        }
                                      }}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          commitInlineAliasEdit(tx, matchedRule);
                                        } else if (e.key === 'Escape') {
                                          e.preventDefault();
                                          cancelInlineAliasEdit();
                                        }
                                      }}
                                      placeholder="Payee Alias..."
                                      aria-label={`Payee Alias for ${tx.description}`}
                                      className="w-full min-w-[110px] px-2 py-1 text-xs bg-white border border-teal-600 rounded focus:outline-none focus:ring-2 focus:ring-teal-500"
                                    />
                                    <button
                                      type="button"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() => commitInlineAliasEdit(tx, matchedRule)}
                                      className="p-1 text-teal-700 hover:bg-teal-50 rounded shrink-0"
                                      title="Save Payee Alias"
                                      aria-label="Save Payee Alias"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={cancelInlineAliasEdit}
                                      className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded shrink-0"
                                      title="Cancel editing"
                                      aria-label="Cancel editing"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                    {matchedRule && (
                                      <button
                                        type="button"
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={() => handleDeleteInlineAlias(matchedRule)}
                                        className="p-1 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded shrink-0"
                                        title={`Remove Payee Search Pattern "${matchedRule.pattern}"`}
                                        aria-label="Remove Payee Alias"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1">
                                    <span className="text-[10px] text-slate-400 shrink-0">
                                      Pattern:
                                    </span>
                                    <input
                                      type="text"
                                      value={editingAliasPattern}
                                      onChange={(e) => {
                                        setIsPatternManuallyEdited(true);
                                        setEditingAliasPattern(e.target.value);
                                      }}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          commitInlineAliasEdit(tx, matchedRule);
                                        } else if (e.key === 'Escape') {
                                          e.preventDefault();
                                          cancelInlineAliasEdit();
                                        }
                                      }}
                                      placeholder="Payee Search Pattern..."
                                      aria-label={`Payee Search Pattern for ${tx.description}`}
                                      className={`w-full px-1.5 py-0.5 text-[11px] font-mono bg-slate-50 border rounded focus:outline-none focus:ring-1 focus:ring-teal-500 ${
                                        patternMatchesRow
                                          ? 'border-slate-300 text-slate-700'
                                          : 'border-amber-400 text-amber-800'
                                      }`}
                                    />
                                  </div>
                                  {!patternMatchesRow && (
                                    <div className="text-[10px] text-amber-700">
                                      Payee Search Pattern does not match this Raw Payee.
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => startEditingInlineAlias(tx, matchedRule)}
                                  title={
                                    aliasDisplay
                                      ? `Payee Alias: ${aliasDisplay}${
                                          matchedRule
                                            ? `\nPayee Search Pattern: "${matchedRule.pattern}" (${matchedRule.matchType})`
                                            : ''
                                        }\nClick to edit`
                                      : `Click to add a Payee Alias for "${tx.description}"`
                                  }
                                  className={`group w-full min-h-[28px] flex items-center justify-between gap-1.5 text-left px-2 py-1 -mx-1 rounded border transition-colors ${
                                    aliasDisplay
                                      ? 'border-transparent hover:border-slate-300 hover:bg-white text-slate-900 font-medium'
                                      : 'border-transparent hover:border-dashed hover:border-slate-300 hover:bg-white'
                                  }`}
                                >
                                  <span className="truncate">
                                    {aliasDisplay || '\u00A0'}
                                  </span>
                                  <Pencil className="w-3 h-3 text-slate-400 opacity-0 group-hover:opacity-100 shrink-0 transition-opacity" />
                                </button>
                              )}
                            </td>
                            {showAccountColumn && (
                              <td className="py-2 px-3 text-slate-600 max-w-[210px]">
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
                              {renderCategoryCell(
                                tx.id,
                                { kind: 'tx', tx },
                                tx.category,
                                tx.subcategory,
                                tx.description
                              )}
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-semibold text-slate-900 whitespace-nowrap tabular-nums">
                              {formatExactCurrency(tx.amount)}
                            </td>
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              {tx.mappingSource === 'manual' ? (
                                <div className="inline-flex items-center gap-2">
                                  <span className="text-[11px] text-slate-500">This tx</span>
                                  {tx.category !== UNKNOWN_CATEGORY && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const payee = (
                                          tx.normalizedMerchant || tx.description
                                        ).trim();
                                        const matchingCount =
                                          countMatchingPayeeTransactions(payee);
                                        onQuickMapNormalizedPayee(
                                          payee,
                                          tx.category,
                                          tx.subcategory
                                        );
                                        setLastEditNotice({
                                          mode: 'payee',
                                          txId: tx.id,
                                          normalizedPayee: payee,
                                          matchingCount,
                                          category: tx.category,
                                          subcategory: tx.subcategory,
                                        });
                                      }}
                                      className="px-2 py-0.5 text-[11px] font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded transition-colors"
                                      title="Save this category/subcategory to the payee mapping rule for all matching transactions"
                                    >
                                      Update Mapping
                                    </button>
                                  )}
                                  {onClearManualCategorize && (
                                    <button
                                      type="button"
                                      onClick={() => onClearManualCategorize(tx.id)}
                                      className="text-[11px] text-slate-400 hover:text-rose-700 hover:underline"
                                      title="Clear single-transaction override and revert to payee mapping"
                                    >
                                      Reset
                                    </button>
                                  )}
                                </div>
                              ) : tx.mappingSource === 'rule' ? (
                                <span className="text-[11px] text-slate-400">Payee rule</span>
                              ) : (
                                <span className="text-[11px] text-amber-700">Unmapped</span>
                              )}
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
                        groupTransactions ? 'payees' : 'transactions'
                      }`
                    : `Showing ${((clampedPage - 1) * PAGE_SIZE + 1).toLocaleString()}–${Math.min(
                        clampedPage * PAGE_SIZE,
                        activeRowTotal
                      ).toLocaleString()} of ${activeRowTotal.toLocaleString()} ${
                        groupTransactions ? 'payees' : 'transactions'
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
