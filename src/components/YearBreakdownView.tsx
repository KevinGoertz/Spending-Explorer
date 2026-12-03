import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink } from 'lucide-react';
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
  UNKNOWN_CATEGORY,
} from '../utils/categorizer';
import { CategoryPieChart } from './CategoryPieChart';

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

function formatExactCurrency(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Object.is(amount, -0) ? 0 : amount);
}

interface YearBreakdownViewProps {
  selectedYear: number;
  onSelectYear: (year: number) => void;
  annualSummaries: AnnualSummary[];
  transactions: CategorizedTransaction[];
  categoryConfig: CategoryConfig;
  excludePayments: boolean;
  onNavigateToMapping: () => void;
  onInspectTransactions: (filter: TransactionFilterState) => void;
}

const SUB_TX_PREVIEW_LIMIT = 50;

export const YearBreakdownView: React.FC<YearBreakdownViewProps> = ({
  selectedYear,
  onSelectYear,
  annualSummaries,
  transactions,
  categoryConfig,
  excludePayments,
  onNavigateToMapping,
  onInspectTransactions,
}) => {
  const [selectedMonth, setSelectedMonth] = useState<number | 'ALL'>('ALL');
  const [treeMonth, setTreeMonth] = useState<number | 'ALL'>('ALL');
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(
    () => new Set(categoryConfig.categories.map((c) => c.name).concat(UNKNOWN_CATEGORY))
  );
  const [expandedSubcategories, setExpandedSubcategories] = useState<Set<string>>(
    () => new Set()
  );
  const [showAllSubTx, setShowAllSubTx] = useState<Set<string>>(() => new Set());
  const [filterCategory, setFilterCategory] = useState<string>('ALL');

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

  const treeActiveMonthNum = treeMonth === 'ALL' ? null : treeMonth;
  const treePeriodLabel =
    treeMonth === 'ALL'
      ? `${selectedYear}`
      : `${MONTH_NAMES[treeMonth - 1].slice(0, 3)} ${selectedYear}`;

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

  const treeBreakdown = useMemo(
    () =>
      computeYearCategoryBreakdown(
        transactions,
        selectedYear,
        excludePayments,
        treeActiveMonthNum
      ),
    [transactions, selectedYear, excludePayments, treeActiveMonthNum]
  );

  const treePeriodTotal = useMemo(
    () => treeBreakdown.reduce((sum, c) => sum + c.totalSpend, 0),
    [treeBreakdown]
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

  const txBySubcategory = useMemo(() => {
    const map = new Map<string, CategorizedTransaction[]>();
    for (const tx of activeAllTransactions) {
      if (tx.year !== selectedYear) continue;
      if (treeActiveMonthNum !== null && tx.month !== treeActiveMonthNum) continue;
      const key = `${tx.category}\u0000${tx.subcategory}`;
      const list = map.get(key);
      if (list) {
        list.push(tx);
      } else {
        map.set(key, [tx]);
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => b.amount - a.amount || b.date.localeCompare(a.date));
    }
    return map;
  }, [activeAllTransactions, selectedYear, treeActiveMonthNum]);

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
      const key = tx.matchedPattern || tx.description;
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

  const toggleCategory = (catName: string) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(catName)) next.delete(catName);
      else next.add(catName);
      return next;
    });
  };

  const toggleSubcategory = (subKey: string) => {
    setExpandedSubcategories((prev) => {
      const next = new Set(prev);
      if (next.has(subKey)) next.delete(subKey);
      else next.add(subKey);
      return next;
    });
  };

  const handleSelectPageMonth = (nextMonth: number | 'ALL') => {
    setSelectedMonth(nextMonth);
    setTreeMonth(nextMonth);
    setFilterCategory('ALL');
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
            Category, subcategory, monthly cadence, and account breakdown for {periodLabel}.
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
                handleSelectPageMonth(val === 'ALL' ? 'ALL' : Number(val));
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
              onClick={() => handleSelectPageMonth('ALL')}
              className="px-2.5 py-2 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md whitespace-nowrap"
            >
              Full {selectedYear}
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              onInspectTransactions({
                year: selectedYear,
                month: selectedMonth,
                category: filterCategory,
                subcategory: 'ALL',
                account: 'ALL',
                inclusion: 'included',
                search: '',
                originSection: 'year',
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md transition-colors whitespace-nowrap"
          >
            <span>Open Transactions</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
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
          if (cat !== 'ALL') {
            setExpandedCategories((prev) => new Set(prev).add(cat));
          }
        }}
      />

      {/* Category/Subcategory Expandable Tree + Monthly Distribution */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Spending by Category & Subcategory ({treePeriodLabel})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Expand categories and subcategories to inspect individual transactions inline.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="tree-month-filter"
                  className="text-[11px] font-medium text-slate-600"
                >
                  Month
                </label>
                <select
                  id="tree-month-filter"
                  value={treeMonth}
                  onChange={(e) => {
                    const val = e.target.value;
                    setTreeMonth(val === 'ALL' ? 'ALL' : Number(val));
                  }}
                  className="px-2.5 py-1.5 text-xs font-medium bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  <option value="ALL">All Months ({selectedYear})</option>
                  {monthly.map((m) => (
                    <option key={m.month} value={m.month}>
                      {MONTH_NAMES[m.month - 1]} ({m.count} tx)
                    </option>
                  ))}
                </select>
              </div>

              {filterCategory !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setFilterCategory('ALL')}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
                >
                  Clear Category Highlight
                </button>
              )}
            </div>
          </div>

          {treeBreakdown.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              No spending transactions recorded for {treePeriodLabel}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="text-left font-medium py-2.5 pr-4">
                      Category / Subcategory
                    </th>
                    <th className="text-right font-medium py-2.5 px-3">Count</th>
                    <th className="text-right font-medium py-2.5 px-3">Share</th>
                    <th className="text-left font-medium py-2.5 px-3 w-32 hidden sm:table-cell">
                      Distribution
                    </th>
                    <th className="text-right font-medium py-2.5 pl-3">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {treeBreakdown.map((cat) => {
                    const isCatExpanded = expandedCategories.has(cat.category);
                    const isUnknown = cat.category === UNKNOWN_CATEGORY;
                    const isSelectedCat = filterCategory === cat.category;

                    return (
                      <React.Fragment key={cat.category}>
                        <tr
                          onClick={() => toggleCategory(cat.category)}
                          className={`group border-b border-slate-100 transition-colors cursor-pointer ${
                            isSelectedCat
                              ? 'bg-teal-50/70'
                              : 'bg-slate-50/60 hover:bg-slate-100/70'
                          }`}
                        >
                          <td className="py-2.5 pr-4">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className="p-0.5 text-slate-500 group-hover:text-slate-900 rounded shrink-0"
                                  aria-hidden="true"
                                >
                                  {isCatExpanded ? (
                                    <ChevronDown className="w-4 h-4" />
                                  ) : (
                                    <ChevronRight className="w-4 h-4" />
                                  )}
                                </span>
                                <span
                                  className={`font-semibold text-left truncate ${
                                    isUnknown ? 'text-amber-800' : 'text-slate-900'
                                  }`}
                                >
                                  {cat.category}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onInspectTransactions({
                                    year: selectedYear,
                                    month: treeMonth,
                                    category: cat.category,
                                    subcategory: 'ALL',
                                    account: 'ALL',
                                    inclusion: 'included',
                                    search: '',
                                    originSection: 'year',
                                  });
                                }}
                                title={`Open ${cat.category} in Transactions`}
                                className="opacity-0 group-hover:opacity-100 focus:opacity-100 px-1.5 py-0.5 text-[11px] font-medium text-teal-700 hover:underline rounded whitespace-nowrap shrink-0 transition-opacity"
                              >
                                Transactions →
                              </button>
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
                                style={{
                                  width: `${Math.min(100, Math.max(2, cat.pctOfYear))}%`,
                                }}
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

                        {isCatExpanded &&
                          cat.subcategories.map((sub) => {
                            const subKey = `${cat.category}\u0000${sub.subcategory}`;
                            const isSubExpanded = expandedSubcategories.has(subKey);
                            const subTransactions = txBySubcategory.get(subKey) || [];
                            const showingAllForSub = showAllSubTx.has(subKey);
                            const visibleSubTx = showingAllForSub
                              ? subTransactions
                              : subTransactions.slice(0, SUB_TX_PREVIEW_LIMIT);

                            return (
                              <React.Fragment key={subKey}>
                                <tr
                                  onClick={() => toggleSubcategory(subKey)}
                                  className={`group border-b border-slate-100 cursor-pointer transition-colors ${
                                    isSubExpanded ? 'bg-slate-50/70' : 'hover:bg-slate-50'
                                  }`}
                                >
                                  <td className="py-2 pr-4 pl-6">
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        <span
                                          className="p-0.5 text-slate-400 group-hover:text-slate-700 rounded shrink-0"
                                          aria-hidden="true"
                                        >
                                          {isSubExpanded ? (
                                            <ChevronDown className="w-3.5 h-3.5" />
                                          ) : (
                                            <ChevronRight className="w-3.5 h-3.5" />
                                          )}
                                        </span>
                                        <span className="text-slate-700 text-xs font-medium truncate">
                                          {sub.subcategory}
                                        </span>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onInspectTransactions({
                                            year: selectedYear,
                                            month: treeMonth,
                                            category: cat.category,
                                            subcategory: sub.subcategory,
                                            account: 'ALL',
                                            inclusion: 'included',
                                            search: '',
                                            originSection: 'year',
                                          });
                                        }}
                                        title={`Open ${sub.subcategory} in Transactions`}
                                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 px-1.5 py-0.5 text-[11px] font-medium text-teal-700 hover:underline rounded whitespace-nowrap shrink-0 transition-opacity"
                                      >
                                        Transactions →
                                      </button>
                                    </div>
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

                                {isSubExpanded &&
                                  visibleSubTx.map((tx) => {
                                    const txPctOfPeriod =
                                      treePeriodTotal !== 0
                                        ? (tx.amount / treePeriodTotal) * 100
                                        : 0;
                                    const txPctOfSub =
                                      sub.totalSpend !== 0
                                        ? (tx.amount / sub.totalSpend) * 100
                                        : 0;
                                    const shareText =
                                      Math.abs(txPctOfPeriod) > 0 &&
                                      Math.abs(txPctOfPeriod) < 0.05
                                        ? `${txPctOfPeriod.toFixed(2)}%`
                                        : `${txPctOfPeriod.toFixed(1)}%`;

                                    return (
                                      <tr
                                        key={tx.id}
                                        onClick={() =>
                                          onInspectTransactions({
                                            year: selectedYear,
                                            month: treeMonth,
                                            category: cat.category,
                                            subcategory: sub.subcategory,
                                            account: 'ALL',
                                            inclusion: 'included',
                                            search: tx.description,
                                            originSection: 'year',
                                          })
                                        }
                                        title={`Click to open in Transactions (${txPctOfSub.toFixed(
                                          1
                                        )}% of ${sub.subcategory})`}
                                        className="border-b border-slate-100/80 bg-white hover:bg-teal-50/40 cursor-pointer transition-colors"
                                      >
                                        <td className="py-1.5 pr-4 pl-11 max-w-[300px]">
                                          <div className="flex items-center gap-2.5 min-w-0">
                                            <span className="font-mono text-[11px] text-slate-500 whitespace-nowrap tabular-nums shrink-0">
                                              {tx.date}
                                            </span>
                                            <span
                                              className="font-mono text-xs text-slate-800 truncate"
                                              title={tx.description}
                                            >
                                              {tx.description}
                                            </span>
                                            {tx.amount < 0 && (
                                              <span className="text-[10px] font-medium text-emerald-700 shrink-0">
                                                Refund
                                              </span>
                                            )}
                                          </div>
                                        </td>
                                        <td className="py-1.5 px-3 text-right font-mono text-[11px] text-slate-400 tabular-nums">
                                          —
                                        </td>
                                        <td
                                          className="py-1.5 px-3 text-right font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap"
                                          title={`${txPctOfSub.toFixed(1)}% of ${sub.subcategory}`}
                                        >
                                          {shareText}
                                        </td>
                                        <td className="py-1.5 px-3 hidden sm:table-cell">
                                          <div className="w-full h-1.5 bg-slate-100 rounded-xs overflow-hidden">
                                            {tx.amount > 0 && (
                                              <div
                                                className={`h-full ${
                                                  isUnknown ? 'bg-amber-300' : 'bg-slate-300'
                                                }`}
                                                style={{
                                                  width: `${Math.min(
                                                    100,
                                                    Math.max(1, txPctOfPeriod)
                                                  )}%`,
                                                }}
                                              />
                                            )}
                                          </div>
                                        </td>
                                        <td
                                          className={`py-1.5 pl-3 text-right font-mono text-xs tabular-nums whitespace-nowrap ${
                                            tx.amount < 0
                                              ? 'text-emerald-700'
                                              : 'text-slate-700'
                                          }`}
                                        >
                                          {formatExactCurrency(tx.amount)}
                                        </td>
                                      </tr>
                                    );
                                  })}

                                {isSubExpanded &&
                                  !showingAllForSub &&
                                  subTransactions.length > SUB_TX_PREVIEW_LIMIT && (
                                    <tr className="border-b border-slate-100 bg-slate-50/40">
                                      <td colSpan={5} className="py-1.5 pl-11 pr-3 text-xs">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setShowAllSubTx((prev) => new Set(prev).add(subKey))
                                          }
                                          className="text-teal-700 hover:underline font-medium"
                                        >
                                          Show all {subTransactions.length.toLocaleString()}{' '}
                                          transactions in {sub.subcategory}
                                        </button>
                                      </td>
                                    </tr>
                                  )}
                              </React.Fragment>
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

        {/* Right Column: Monthly Cadence, Accounts & Top Merchants */}
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-base font-semibold text-slate-900">
                {selectedYear} Monthly Spending
              </h3>
              {selectedMonth !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => handleSelectPageMonth('ALL')}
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
                    onClick={() => handleSelectPageMonth(isActiveMonth ? 'ALL' : m.month)}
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
                        inclusion: 'included',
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
                        inclusion: 'included',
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
    </div>
  );
};
