import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Download,
  Search,
} from 'lucide-react';
import {
  AnnualSummary,
  CategorizedTransaction,
  CategoryConfig,
  TransactionFilterState,
} from '../types/finance';
import {
  computeMonthlyBreakdown,
  computeYearCategoryBreakdown,
  filterActiveSpending,
  formatCompactCurrency,
  formatCurrency,
  mergeCategoriesIntoConfig,
  UNKNOWN_CATEGORY,
} from '../utils/categorizer';
import { downloadTextFile } from '../utils/download';
import { generateCsvExport } from '../utils/reportGenerator';
import { CategoryPieChart } from './CategoryPieChart';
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

interface YearBreakdownViewProps {
  selectedYear: number;
  onSelectYear: (year: number) => void;
  annualSummaries: AnnualSummary[];
  transactions: CategorizedTransaction[];
  categoryConfig: CategoryConfig;
  excludePayments: boolean;
  onManualCategorize: (txId: string, category: string, subcategory: string) => void;
  onUpdateCategories: (next: CategoryConfig) => void;
  onQuickMapNormalizedPayee: (
    normalizedPayee: string,
    category: string,
    subcategory: string
  ) => void;
  onNavigateToMapping: () => void;
  onInspectTransactions: (filter: TransactionFilterState) => void;
}

export const YearBreakdownView: React.FC<YearBreakdownViewProps> = ({
  selectedYear,
  onSelectYear,
  annualSummaries,
  transactions,
  categoryConfig,
  excludePayments,
  onManualCategorize,
  onUpdateCategories,
  onQuickMapNormalizedPayee,
  onNavigateToMapping,
  onInspectTransactions,
}) => {
  const [selectedMonth, setSelectedMonth] = useState<number | 'ALL'>('ALL');
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(
    () => new Set(categoryConfig.categories.map((c) => c.name).concat(UNKNOWN_CATEGORY))
  );
  const [filterCategory, setFilterCategory] = useState<string>('ALL');
  const [filterSubcategory, setFilterSubcategory] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyUnknown, setOnlyUnknown] = useState(false);
  const [ledgerSort, setLedgerSort] = useState<
    'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc' | 'merchant-asc'
  >('date-desc');
  const [inlineNewCatTxId, setInlineNewCatTxId] = useState<string | null>(null);
  const [inlineCatInput, setInlineCatInput] = useState('');
  const [inlineCatSubInput, setInlineCatSubInput] = useState('');
  const [inlineNewSubTxId, setInlineNewSubTxId] = useState<string | null>(null);
  const [inlineSubTargetCat, setInlineSubTargetCat] = useState('');
  const [inlineSubInput, setInlineSubInput] = useState('');

  const years = useMemo(
    () => annualSummaries.map((a) => a.year).sort((a, b) => b - a),
    [annualSummaries]
  );

  const yearSummary = annualSummaries.find((a) => a.year === selectedYear);

  const activeMonthNum = selectedMonth === 'ALL' ? null : selectedMonth;
  const periodLabel =
    selectedMonth === 'ALL'
      ? `${selectedYear}`
      : `${MONTH_NAMES[selectedMonth - 1].slice(0, 3)} ${selectedYear}`;

  const categoryBreakdown = useMemo(
    () =>
      computeYearCategoryBreakdown(
        transactions,
        selectedYear,
        excludePayments,
        activeMonthNum
      ),
    [transactions, selectedYear, excludePayments, activeMonthNum]
  );

  const monthly = useMemo(
    () => computeMonthlyBreakdown(transactions, selectedYear, excludePayments),
    [transactions, selectedYear, excludePayments]
  );

  const maxMonthSpend = Math.max(...monthly.map((m) => m.totalSpend), 1);

  const activeAllTransactions = useMemo(
    () => filterActiveSpending(transactions, excludePayments),
    [transactions, excludePayments]
  );

  const periodTransactions = useMemo(() => {
    return activeAllTransactions.filter(
      (tx) => tx.year === selectedYear && (activeMonthNum === null || tx.month === activeMonthNum)
    );
  }, [activeAllTransactions, selectedYear, activeMonthNum]);

  const periodStats = useMemo(() => {
    let totalSpend = 0;
    let mappedSpend = 0;
    let unknownSpend = 0;
    let unknownCount = 0;
    for (const tx of periodTransactions) {
      totalSpend += tx.amount;
      if (tx.category === UNKNOWN_CATEGORY) {
        unknownSpend += tx.amount;
        unknownCount += 1;
      } else {
        mappedSpend += tx.amount;
      }
    }
    return { totalSpend, mappedSpend, unknownSpend, unknownCount };
  }, [periodTransactions]);

  const topMerchants = useMemo(() => {
    const map = new Map<
      string,
      { name: string; total: number; count: number; category: string; subcategory: string }
    >();
    for (const tx of periodTransactions) {
      const key = tx.normalizedMerchant || tx.description;
      const cur = map.get(key) || {
        name: key,
        total: 0,
        count: 0,
        category: tx.category,
        subcategory: tx.subcategory,
      };
      cur.total += tx.amount;
      cur.count += 1;
      map.set(key, cur);
    }
    return Array.from(map.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 10);
  }, [periodTransactions]);

  const accountBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { label: string; accountNumber: string; total: number; count: number }
    >();
    for (const tx of periodTransactions) {
      const label = tx.accountName || tx.cardName;
      const acctNum = tx.accountNumber || '';
      const key = `${label}|||${acctNum}`;
      const cur = map.get(key) || { label, accountNumber: acctNum, total: 0, count: 0 };
      cur.total += tx.amount;
      cur.count += 1;
      map.set(key, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [periodTransactions]);

  const filteredLedger = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = periodTransactions.filter((tx) => {
      if (onlyUnknown && tx.category !== UNKNOWN_CATEGORY) return false;
      if (filterCategory !== 'ALL' && tx.category !== filterCategory) return false;
      if (filterSubcategory !== 'ALL' && tx.subcategory !== filterSubcategory) return false;
      if (
        q &&
        !tx.description.toLowerCase().includes(q) &&
        !tx.normalizedMerchant.toLowerCase().includes(q) &&
        !tx.cardName.toLowerCase().includes(q) &&
        !(tx.accountName || '').toLowerCase().includes(q) &&
        !(tx.accountNumber || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      switch (ledgerSort) {
        case 'amount-desc':
          return b.amount - a.amount || b.date.localeCompare(a.date);
        case 'amount-asc':
          return a.amount - b.amount || b.date.localeCompare(a.date);
        case 'date-asc':
          return a.date.localeCompare(b.date) || b.amount - a.amount;
        case 'merchant-asc':
          return (
            (a.normalizedMerchant || a.description).localeCompare(
              b.normalizedMerchant || b.description
            ) || b.amount - a.amount
          );
        case 'date-desc':
        default:
          return b.date.localeCompare(a.date) || b.amount - a.amount;
      }
    });
  }, [periodTransactions, onlyUnknown, filterCategory, filterSubcategory, searchQuery, ledgerSort]);

  const toggleCategory = (catName: string) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(catName)) next.delete(catName);
      else next.add(catName);
      return next;
    });
  };

  const handleSaveLedgerNewCategory = (txId: string) => {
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

    onManualCategorize(txId, canonicalCat, canonicalSub);
    setInlineNewCatTxId(null);
    setInlineCatInput('');
    setInlineCatSubInput('');
  };

  const handleSaveLedgerNewSubcategory = (txId: string, targetCatName: string) => {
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

    onManualCategorize(txId, canonicalCat, canonicalSub);
    setInlineNewSubTxId(null);
    setInlineSubTargetCat('');
    setInlineSubInput('');
  };

  const mappedPct =
    periodStats.totalSpend > 0
      ? (periodStats.mappedSpend / periodStats.totalSpend) * 100
      : 0;

  return (
    <div className="space-y-6">
      {/* Year & Month Selector Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-lg p-5">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            {selectedMonth === 'ALL'
              ? `${selectedYear} Annual Spending Breakdown`
              : `${MONTH_NAMES[selectedMonth - 1]} ${selectedYear} Spending Breakdown`}
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Category, subcategory, monthly cadence, and transaction-level detail for {periodLabel}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <label htmlFor="year-focus-select" className="text-xs font-medium text-slate-600">
              Year
            </label>
            <select
              id="year-focus-select"
              value={selectedYear}
              onChange={(e) => {
                onSelectYear(Number(e.target.value));
                setFilterCategory('ALL');
                setFilterSubcategory('ALL');
              }}
              className="px-3 py-2 text-sm font-mono font-semibold bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="month-focus-select" className="text-xs font-medium text-slate-600">
              Month
            </label>
            <select
              id="month-focus-select"
              value={selectedMonth}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedMonth(val === 'ALL' ? 'ALL' : Number(val));
                setFilterCategory('ALL');
                setFilterSubcategory('ALL');
              }}
              className="px-3 py-2 text-sm font-medium bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="ALL">All Months ({selectedYear})</option>
              {monthly.map((m) => (
                <option key={m.month} value={m.month}>
                  {MONTH_NAMES[m.month - 1]} ({m.count} tx)
                </option>
              ))}
            </select>
          </div>

          {selectedMonth !== 'ALL' && (
            <button
              type="button"
              onClick={() => {
                setSelectedMonth('ALL');
                setFilterCategory('ALL');
                setFilterSubcategory('ALL');
              }}
              className="px-2.5 py-2 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md whitespace-nowrap"
            >
              Full {selectedYear}
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total {periodLabel} Spend</div>
          <div className="text-2xl font-semibold font-mono text-slate-900 tabular-nums mt-1">
            {formatCurrency(periodStats.totalSpend)}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {selectedMonth === 'ALL'
              ? yearSummary?.yoyDeltaPct !== null && yearSummary?.yoyDeltaPct !== undefined
                ? `${yearSummary.yoyDeltaPct >= 0 ? '+' : ''}${yearSummary.yoyDeltaPct.toFixed(1)}% vs ${selectedYear - 1}`
                : 'Baseline year'
              : yearSummary && yearSummary.totalSpend > 0
              ? `${((periodStats.totalSpend / yearSummary.totalSpend) * 100).toFixed(1)}% of ${selectedYear} total`
              : `Month ${selectedMonth} of ${selectedYear}`}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Transactions</div>
          <div className="text-2xl font-semibold font-mono text-slate-900 tabular-nums mt-1">
            {periodTransactions.length.toLocaleString()}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            Avg{' '}
            {periodTransactions.length > 0
              ? formatCurrency(periodStats.totalSpend / periodTransactions.length)
              : '$0'}{' '}
            / tx
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Categorized Spend</div>
          <div className="text-2xl font-semibold font-mono text-teal-700 tabular-nums mt-1">
            {mappedPct.toFixed(1)}%
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {formatCurrency(periodStats.mappedSpend)} mapped
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Unknown / Unknown</div>
          <div
            className={`text-2xl font-semibold font-mono tabular-nums mt-1 ${
              periodStats.unknownCount > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {formatCurrency(periodStats.unknownSpend)}
          </div>
          <div className="flex items-center justify-between gap-2 mt-1">
            <span className="text-xs text-slate-500 tabular-nums">
              {periodStats.unknownCount.toLocaleString()} unmapped
            </span>
            {periodStats.unknownCount > 0 && (
              <button
                type="button"
                onClick={onNavigateToMapping}
                className="text-xs font-medium text-teal-700 hover:underline whitespace-nowrap"
              >
                Map Now
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Full-Width Top-Level Category Pie Chart */}
      <CategoryPieChart
        breakdown={categoryBreakdown}
        periodLabel={periodLabel}
        selectedCategory={filterCategory}
        onSelectCategory={(cat) => {
          setFilterCategory(cat);
          setFilterSubcategory('ALL');
        }}
      />

      {/* Category/Subcategory Breakdown + Monthly Distribution */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 bg-white border border-slate-200 rounded-lg p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Spending by Category & Subcategory ({periodLabel})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Click any category or subcategory to inspect all included transactions.
                </p>
              </div>
              {(filterCategory !== 'ALL' || filterSubcategory !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => {
                    setFilterCategory('ALL');
                    setFilterSubcategory('ALL');
                  }}
                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors whitespace-nowrap"
                >
                  Clear Category Filter
                </button>
              )}
            </div>

            {categoryBreakdown.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500">
                No spending transactions recorded for {periodLabel}.
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="text-left font-medium py-2.5 pr-4">Category / Subcategory</th>
                    <th className="text-right font-medium py-2.5 px-3">Count</th>
                    <th className="text-right font-medium py-2.5 px-3">Share</th>
                    <th className="text-left font-medium py-2.5 px-3 w-32 hidden sm:table-cell">
                      Distribution
                    </th>
                    <th className="text-right font-medium py-2.5 pl-3">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {categoryBreakdown.map((cat) => {
                    const isExpanded = expandedCategories.has(cat.category);
                    const isUnknown = cat.category === UNKNOWN_CATEGORY;
                    const isSelectedCat =
                      filterCategory === cat.category && filterSubcategory === 'ALL';

                    const openCategoryTransactions = () => {
                      onInspectTransactions({
                        year: selectedYear,
                        month: selectedMonth,
                        category: cat.category,
                        subcategory: 'ALL',
                        account: 'ALL',
                        search: '',
                        originSection: 'year',
                      });
                    };

                    return (
                      <React.Fragment key={cat.category}>
                        <tr
                          onClick={openCategoryTransactions}
                          title={`View all ${cat.transactionCount} transactions in ${cat.category}`}
                          className={`group border-b border-slate-100 transition-colors cursor-pointer ${
                            isSelectedCat ? 'bg-teal-50/70' : 'bg-slate-50/60 hover:bg-teal-50/60'
                          }`}
                        >
                          <td className="py-2.5 pr-4">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleCategory(cat.category);
                                }}
                                className="p-0.5 text-slate-500 hover:text-slate-900 rounded"
                                aria-label={`Toggle ${cat.category} subcategories`}
                              >
                                {isExpanded ? (
                                  <ChevronDown className="w-4 h-4" />
                                ) : (
                                  <ChevronRight className="w-4 h-4" />
                                )}
                              </button>
                              <span
                                className={`font-semibold text-left group-hover:underline ${
                                  isUnknown ? 'text-amber-800' : 'text-slate-900'
                                }`}
                              >
                                {cat.category}
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-600 tabular-nums">
                            {cat.transactionCount.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-600 tabular-nums">
                            {cat.pctOfYear.toFixed(1)}%
                          </td>
                          <td className="py-2.5 px-3 hidden sm:table-cell">
                            <div className="w-full h-2 bg-slate-200 rounded-xs overflow-hidden">
                              <div
                                className={`h-full ${
                                  isUnknown ? 'bg-amber-500' : 'bg-teal-700'
                                }`}
                                style={{ width: `${Math.min(100, Math.max(2, cat.pctOfYear))}%` }}
                              />
                            </div>
                          </td>
                          <td
                            className={`py-2.5 pl-3 text-right font-mono font-semibold tabular-nums ${
                              isUnknown ? 'text-amber-800' : 'text-slate-900'
                            }`}
                          >
                            {formatCurrency(cat.totalSpend)}
                          </td>
                        </tr>

                        {isExpanded &&
                          cat.subcategories.map((sub) => {
                            const isSubSelected =
                              filterCategory === cat.category &&
                              filterSubcategory === sub.subcategory;
                            return (
                              <tr
                                key={`${cat.category}-${sub.subcategory}`}
                                onClick={() =>
                                  onInspectTransactions({
                                    year: selectedYear,
                                    month: selectedMonth,
                                    category: cat.category,
                                    subcategory: sub.subcategory,
                                    account: 'ALL',
                                    search: '',
                                    originSection: 'year',
                                  })
                                }
                                title={`View all ${sub.transactionCount} transactions in ${cat.category} / ${sub.subcategory}`}
                                className={`group border-b border-slate-100 cursor-pointer transition-colors ${
                                  isSubSelected ? 'bg-teal-50' : 'hover:bg-teal-50/50'
                                }`}
                              >
                                <td className="py-2 pr-4 pl-9 text-slate-600 text-xs group-hover:text-teal-900 group-hover:underline">
                                  {sub.subcategory}
                                </td>
                                <td className="py-2 px-3 text-right font-mono text-xs text-slate-500 tabular-nums">
                                  {sub.transactionCount.toLocaleString()}
                                </td>
                                <td className="py-2 px-3 text-right font-mono text-xs text-slate-500 tabular-nums">
                                  {sub.pctOfYear.toFixed(1)}%
                                </td>
                                <td className="py-2 px-3 hidden sm:table-cell">
                                  <div className="w-full h-1.5 bg-slate-100 rounded-xs overflow-hidden">
                                    <div
                                      className={`h-full ${
                                        isUnknown ? 'bg-amber-400' : 'bg-slate-400'
                                      }`}
                                      style={{
                                        width: `${Math.min(100, Math.max(1.5, sub.pctOfYear))}%`,
                                      }}
                                    />
                                  </div>
                                </td>
                                <td className="py-2 pl-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                                  {formatCurrency(sub.totalSpend)}
                                </td>
                              </tr>
                            );
                          })}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right Column: Monthly Cadence & Top Merchants */}
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-base font-semibold text-slate-900">
                {selectedYear} Monthly Spending
              </h3>
              {selectedMonth !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMonth('ALL');
                    setFilterCategory('ALL');
                    setFilterSubcategory('ALL');
                  }}
                  className="text-[11px] font-medium text-teal-700 hover:underline"
                >
                  All months
                </button>
              )}
            </div>
            <div className="space-y-1">
              {monthly.map((m) => {
                const pct = (m.totalSpend / maxMonthSpend) * 100;
                const isActiveMonth = selectedMonth === m.month;
                return (
                  <button
                    key={m.month}
                    type="button"
                    onClick={() => {
                      setSelectedMonth(isActiveMonth ? 'ALL' : m.month);
                      setFilterCategory('ALL');
                      setFilterSubcategory('ALL');
                    }}
                    className={`w-full grid grid-cols-[36px_1fr_80px] items-center gap-2 text-xs px-1.5 py-1 rounded transition-colors text-left ${
                      isActiveMonth
                        ? 'bg-teal-50 ring-1 ring-teal-600/30'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className={`font-mono ${
                        isActiveMonth ? 'text-teal-800 font-semibold' : 'text-slate-500'
                      }`}
                    >
                      {m.label}
                    </span>
                    <div className="h-2.5 bg-slate-100 rounded-xs overflow-hidden">
                      <div
                        className={`h-full ${isActiveMonth ? 'bg-teal-700' : 'bg-slate-700'}`}
                        style={{ width: `${Math.max(m.totalSpend > 0 ? 2 : 0, pct)}%` }}
                      />
                    </div>
                    <span
                      className={`font-mono text-right tabular-nums ${
                        isActiveMonth ? 'text-teal-900 font-semibold' : 'text-slate-800'
                      }`}
                    >
                      {formatCompactCurrency(m.totalSpend)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="text-base font-semibold text-slate-900 mb-3">
              Spending by Account in {periodLabel}
            </h3>
            {accountBreakdown.length === 0 ? (
              <p className="text-xs text-slate-500">No account data for {periodLabel}.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {accountBreakdown.map((acct) => (
                  <button
                    key={`${acct.label}-${acct.accountNumber}`}
                    type="button"
                    onClick={() =>
                      onInspectTransactions({
                        year: selectedYear,
                        month: selectedMonth,
                        category: 'ALL',
                        subcategory: 'ALL',
                        account: acct.label,
                        search: '',
                        originSection: 'year',
                      })
                    }
                    className="w-full py-2 px-1.5 -mx-1.5 rounded flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 truncate">
                        {acct.label}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 truncate">
                        {acct.accountNumber ? `${acct.accountNumber} · ` : ''}
                        {acct.count.toLocaleString()} tx
                      </div>
                    </div>
                    <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums shrink-0">
                      {formatCurrency(acct.total)}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="text-base font-semibold text-slate-900 mb-3">
              Top Merchants in {periodLabel}
            </h3>
            {topMerchants.length === 0 ? (
              <p className="text-xs text-slate-500">No merchants found for {periodLabel}.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {topMerchants.map((m) => (
                  <button
                    key={m.name}
                    type="button"
                    onClick={() =>
                      onInspectTransactions({
                        year: selectedYear,
                        month: selectedMonth,
                        category: 'ALL',
                        subcategory: 'ALL',
                        account: 'ALL',
                        search: m.name,
                        originSection: 'year',
                      })
                    }
                    className="w-full py-2 px-1.5 -mx-1.5 rounded flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 truncate">{m.name}</div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {m.category} · {m.count} tx
                      </div>
                    </div>
                    <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums shrink-0">
                      {formatCurrency(m.total)}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Transaction Ledger for Selected Period */}
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              {periodLabel} Transaction Ledger
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              Showing {filteredLedger.length.toLocaleString()} of {periodTransactions.length.toLocaleString()} transactions
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search merchant or card..."
                className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 w-52"
              />
            </div>

            <select
              aria-label="Sort transaction ledger"
              value={ledgerSort}
              onChange={(e) =>
                setLedgerSort(
                  e.target.value as
                    | 'date-desc'
                    | 'date-asc'
                    | 'amount-desc'
                    | 'amount-asc'
                    | 'merchant-asc'
                )
              }
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="date-desc">Sort: Date (Newest First)</option>
              <option value="date-asc">Sort: Date (Oldest First)</option>
              <option value="amount-desc">Sort: Amount (Largest First)</option>
              <option value="amount-asc">Sort: Amount (Smallest First)</option>
              <option value="merchant-asc">Sort: Merchant (A–Z)</option>
            </select>

            <button
              type="button"
              onClick={() => setOnlyUnknown((v) => !v)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                onlyUnknown
                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {onlyUnknown ? 'Showing Unknown Only' : 'Filter Unknown Only'}
            </button>

            <button
              type="button"
              disabled={filteredLedger.length === 0}
              onClick={() => {
                const csv = generateCsvExport(filteredLedger);
                const slug =
                  selectedMonth === 'ALL'
                    ? `${selectedYear}`
                    : `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
                downloadTextFile(csv, `transactions-${slug}.csv`, 'text/csv');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white hover:bg-slate-50 disabled:opacity-50 border border-slate-300 rounded-md whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export View (.csv)
            </button>

            <button
              type="button"
              disabled={activeAllTransactions.length === 0}
              onClick={() => {
                const csv = generateCsvExport(activeAllTransactions);
                downloadTextFile(csv, 'all-transactions-categorized.csv', 'text/csv');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 rounded-md whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export All (.csv)
            </button>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[460px] overflow-y-auto border border-slate-200 rounded-md">
          <table className="w-full text-xs border-collapse">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 z-10">
              <tr>
                <th className="text-left font-medium py-2.5 px-3">
                  <button
                    type="button"
                    onClick={() =>
                      setLedgerSort((prev) => (prev === 'date-desc' ? 'date-asc' : 'date-desc'))
                    }
                    className="inline-flex items-center gap-1 hover:text-slate-900"
                  >
                    <span>Date</span>
                    {ledgerSort === 'date-desc' ? (
                      <ArrowDown className="w-3 h-3 text-teal-700" />
                    ) : ledgerSort === 'date-asc' ? (
                      <ArrowUp className="w-3 h-3 text-teal-700" />
                    ) : (
                      <ArrowUpDown className="w-3 h-3 text-slate-400" />
                    )}
                  </button>
                </th>
                <th className="text-left font-medium py-2.5 px-3">
                  <button
                    type="button"
                    onClick={() => setLedgerSort('merchant-asc')}
                    className="inline-flex items-center gap-1 hover:text-slate-900"
                  >
                    <span>Merchant / Description</span>
                    {ledgerSort === 'merchant-asc' ? (
                      <ArrowUp className="w-3 h-3 text-teal-700" />
                    ) : (
                      <ArrowUpDown className="w-3 h-3 text-slate-400" />
                    )}
                  </button>
                </th>
                <th className="text-left font-medium py-2.5 px-3">Card</th>
                <th className="text-left font-medium py-2.5 px-3">Category / Subcategory</th>
                <th className="text-right font-medium py-2.5 px-3">
                  <button
                    type="button"
                    onClick={() =>
                      setLedgerSort((prev) =>
                        prev === 'amount-desc' ? 'amount-asc' : 'amount-desc'
                      )
                    }
                    className="inline-flex items-center justify-end gap-1 hover:text-slate-900 ml-auto"
                  >
                    <span>Amount</span>
                    {ledgerSort === 'amount-desc' ? (
                      <ArrowDown className="w-3 h-3 text-teal-700" />
                    ) : ledgerSort === 'amount-asc' ? (
                      <ArrowUp className="w-3 h-3 text-teal-700" />
                    ) : (
                      <ArrowUpDown className="w-3 h-3 text-slate-400" />
                    )}
                  </button>
                </th>
                <th className="text-right font-medium py-2.5 px-3">Quick Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredLedger.slice(0, 250).map((tx) => {
                return (
                  <tr key={tx.id} className="hover:bg-slate-50">
                    <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap tabular-nums">
                      {tx.date}
                    </td>
                    <td className="py-2 px-3 max-w-xs">
                      <div
                        className="font-medium text-slate-900 truncate"
                        title={tx.normalizedMerchant || tx.description}
                      >
                        {tx.normalizedMerchant || tx.description}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate" title={tx.description}>
                        {tx.normalizedMerchant &&
                        tx.normalizedMerchant !== tx.description
                          ? `${tx.description} · ${tx.sourceFile}`
                          : tx.sourceFile}
                      </div>
                    </td>
                    <td className="py-2 px-3 text-slate-600 max-w-[180px]">
                      <div className="truncate font-medium text-slate-700" title={tx.accountName || tx.cardName}>
                        {tx.accountName || tx.cardName}
                      </div>
                      {tx.accountNumber && (
                        <div className="text-[10px] font-mono text-slate-400 truncate">
                          {tx.accountNumber}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-3">
                      {inlineNewCatTxId === tx.id ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <input
                            type="text"
                            autoFocus
                            value={inlineCatInput}
                            onChange={(e) => setInlineCatInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleSaveLedgerNewCategory(tx.id);
                              } else if (e.key === 'Escape') {
                                setInlineNewCatTxId(null);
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
                                handleSaveLedgerNewCategory(tx.id);
                              } else if (e.key === 'Escape') {
                                setInlineNewCatTxId(null);
                              }
                            }}
                            placeholder="Subcategory (General)"
                            className="px-2 py-1 text-xs bg-white border border-slate-300 rounded w-36 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveLedgerNewCategory(tx.id)}
                            className="px-2 py-1 text-[11px] font-medium text-white bg-teal-700 hover:bg-teal-800 rounded"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setInlineNewCatTxId(null)}
                            className="px-2 py-1 text-[11px] text-slate-600 hover:text-slate-900"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : inlineNewSubTxId === tx.id ? (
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
                                handleSaveLedgerNewSubcategory(tx.id, inlineSubTargetCat);
                              } else if (e.key === 'Escape') {
                                setInlineNewSubTxId(null);
                              }
                            }}
                            placeholder="New subcategory..."
                            className="px-2 py-1 text-xs bg-white border border-teal-500 rounded w-36 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              handleSaveLedgerNewSubcategory(tx.id, inlineSubTargetCat)
                            }
                            className="px-2 py-1 text-[11px] font-medium text-white bg-teal-700 hover:bg-teal-800 rounded"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setInlineNewSubTxId(null)}
                            className="px-2 py-1 text-[11px] text-slate-600 hover:text-slate-900"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <CategoryCombobox
                          categoryConfig={categoryConfig}
                          category={tx.category}
                          subcategory={tx.subcategory}
                          ariaLabel={`Category for ${tx.description}`}
                          onChange={(cat, sub) => onManualCategorize(tx.id, cat, sub)}
                          onRequestNewCategory={(typed) => {
                            setInlineNewSubTxId(null);
                            setInlineNewCatTxId(tx.id);
                            setInlineCatInput(typed || '');
                            setInlineCatSubInput('');
                          }}
                          onRequestNewSubcategory={(cat, typed) => {
                            const fallbackCat = categoryConfig.categories[0]?.name || '';
                            setInlineNewCatTxId(null);
                            setInlineNewSubTxId(tx.id);
                            setInlineSubTargetCat(
                              cat && cat !== UNKNOWN_CATEGORY ? cat : fallbackCat
                            );
                            setInlineSubInput(typed || '');
                          }}
                        />
                      )}
                    </td>
                    <td className="py-2 px-3 text-right font-mono font-semibold text-slate-900 whitespace-nowrap tabular-nums">
                      {formatCurrency(tx.amount)}
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      {tx.category !== UNKNOWN_CATEGORY && tx.mappingSource === 'manual' && (
                        <button
                          type="button"
                          onClick={() =>
                            onQuickMapNormalizedPayee(
                              tx.normalizedMerchant || tx.description,
                              tx.category,
                              tx.subcategory
                            )
                          }
                          className="text-[11px] font-medium text-teal-700 hover:underline"
                          title="Save this category mapping for all transactions with this Payee"
                        >
                          Map Payee
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {filteredLedger.length > 250 && (
          <p className="text-xs text-slate-500 mt-2">
            Displaying first 250 matching rows. Narrow with search or category filter, or export CSV for all rows.
          </p>
        )}
      </div>
    </div>
  );
};
