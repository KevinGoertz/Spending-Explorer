import React, { useMemo, useState } from 'react';
import { Download, FileText, Printer } from 'lucide-react';
import {
  AnnualSummary,
  CategorizedTransaction,
} from '../types/finance';
import {
  computeMonthlyBreakdown,
  computeYearCategoryBreakdown,
  filterActiveSpending,
  formatCurrency,
  UNKNOWN_CATEGORY,
} from '../utils/categorizer';
import {
  generateCsvExport,
  generateMarkdownReport,
  generateStandaloneHtmlReport,
} from '../utils/reportGenerator';
import { downloadTextFile } from '../utils/download';
import { AnnualBarChart } from './AnnualBarChart';
import { CategoryPieChart } from './CategoryPieChart';

const REPORT_MONTH_NAMES = [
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

interface ReportViewProps {
  annualSummaries: AnnualSummary[];
  selectedYear: number;
  onSelectYear: (year: number) => void;
  transactions: CategorizedTransaction[];
  excludePayments: boolean;
}

export const ReportView: React.FC<ReportViewProps> = ({
  annualSummaries,
  selectedYear,
  onSelectYear,
  transactions,
  excludePayments,
}) => {
  const [selectedMonth, setSelectedMonth] = useState<number | 'ALL'>('ALL');
  const activeMonthNum = selectedMonth === 'ALL' ? null : selectedMonth;
  const periodLabel =
    selectedMonth === 'ALL'
      ? `${selectedYear}`
      : `${REPORT_MONTH_NAMES[selectedMonth - 1].slice(0, 3)} ${selectedYear}`;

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

  const activeAll = useMemo(
    () => filterActiveSpending(transactions, excludePayments),
    [transactions, excludePayments]
  );

  const years = useMemo(
    () => annualSummaries.map((a) => a.year).sort((a, b) => b - a),
    [annualSummaries]
  );

  const totalAllYears = annualSummaries.reduce((s, a) => s + a.totalSpend, 0);
  const yearSummary = annualSummaries.find((a) => a.year === selectedYear);

  const yearSpan =
    annualSummaries.length > 0
      ? annualSummaries[0].year === annualSummaries[annualSummaries.length - 1].year
        ? `${annualSummaries[0].year}`
        : `${annualSummaries[0].year}–${annualSummaries[annualSummaries.length - 1].year}`
      : `${selectedYear}`;

  const handleDownloadHtml = () => {
    const html = generateStandaloneHtmlReport({
      annualSummaries,
      selectedYear,
      categoryBreakdown,
      transactions,
      excludePayments,
    });
    downloadTextFile(html, `spending-report-${selectedYear}.html`, 'text/html');
  };

  const handleDownloadMarkdown = () => {
    const md = generateMarkdownReport({
      annualSummaries,
      selectedYear,
      categoryBreakdown,
    });
    downloadTextFile(md, `spending-report-${selectedYear}.md`, 'text/markdown');
  };

  const handleDownloadCsv = () => {
    const csv = generateCsvExport(activeAll);
    downloadTextFile(csv, `all-transactions-${yearSpan}.csv`, 'text/csv');
  };

  return (
    <div className="space-y-6">
      {/* Export Action Bar (hidden when printing) */}
      <div className="no-print bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Output Report Generator
            </h2>
            <p className="text-xs text-slate-500">
              Includes the multi-year bar graph and complete category/subcategory breakdown for the requested year.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="report-year-select" className="text-xs font-medium text-slate-600">
            Year:
          </label>
          <select
            id="report-year-select"
            value={selectedYear}
            onChange={(e) => onSelectYear(Number(e.target.value))}
            className="px-2.5 py-1.5 text-xs font-mono font-semibold bg-slate-50 border border-slate-300 rounded-md text-slate-900"
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>

          <label htmlFor="report-month-select" className="text-xs font-medium text-slate-600">
            Month:
          </label>
          <select
            id="report-month-select"
            value={selectedMonth}
            onChange={(e) =>
              setSelectedMonth(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))
            }
            className="px-2.5 py-1.5 text-xs font-medium bg-slate-50 border border-slate-300 rounded-md text-slate-900 mr-2"
          >
            <option value="ALL">All Months</option>
            {monthly.map((m) => (
              <option key={m.month} value={m.month}>
                {REPORT_MONTH_NAMES[m.month - 1]}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleDownloadHtml}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Download HTML Report
          </button>
          <button
            type="button"
            onClick={handleDownloadMarkdown}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-md whitespace-nowrap shrink-0"
          >
            <FileText className="w-3.5 h-3.5" />
            Markdown (.md)
          </button>
          <button
            type="button"
            onClick={handleDownloadCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-md whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Transactions (.csv)
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-md whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / PDF
          </button>
        </div>
      </div>

      {/* Printable Report Document */}
      <div className="bg-white border border-slate-200 rounded-lg p-8 space-y-8 print-full">
        <div className="border-b border-slate-200 pb-6">
          <h1 className="text-2xl font-bold text-slate-900">
            Credit Card Spending Analysis Report
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-2">
            <span>Archive Span: {yearSpan}</span>
            <span aria-hidden="true">·</span>
            <span>Focus Year: {selectedYear}</span>
            <span aria-hidden="true">·</span>
            <span>
              {excludePayments
                ? 'Card payments & credits excluded'
                : 'Includes credits and payments'}
            </span>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-6">
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md">
              <div className="text-[11px] text-slate-500">All-Time Total ({yearSpan})</div>
              <div className="text-lg font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                {formatCurrency(totalAllYears)}
              </div>
            </div>
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md">
              <div className="text-[11px] text-slate-500">{selectedYear} Total Spend</div>
              <div className="text-lg font-mono font-bold text-teal-800 tabular-nums mt-0.5">
                {formatCurrency(yearSummary?.totalSpend ?? 0)}
              </div>
            </div>
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md">
              <div className="text-[11px] text-slate-500">{selectedYear} Transactions</div>
              <div className="text-lg font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                {(yearSummary?.transactionCount ?? 0).toLocaleString()}
              </div>
            </div>
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md">
              <div className="text-[11px] text-slate-500">{selectedYear} Unknown Spend</div>
              <div
                className={`text-lg font-mono font-bold tabular-nums mt-0.5 ${
                  (yearSummary?.unknownSpend ?? 0) > 0 ? 'text-amber-700' : 'text-slate-900'
                }`}
              >
                {formatCurrency(yearSummary?.unknownSpend ?? 0)}
              </div>
            </div>
          </div>
        </div>

        {/* Multi-Year Bar Chart */}
        <div className="print-break-inside-avoid">
          <AnnualBarChart
            summaries={annualSummaries}
            selectedYear={selectedYear}
            onSelectYear={onSelectYear}
          />
        </div>

        {/* Focus Period Top-Level Category Pie Chart & Breakdown */}
        <div className="print-break-inside-avoid space-y-6">
          <CategoryPieChart breakdown={categoryBreakdown} periodLabel={periodLabel} />

          <div>
            <h3 className="text-base font-semibold text-slate-900 mb-3">
              {periodLabel} Spending by Category & Subcategory
            </h3>
            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-xs border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="text-left font-medium py-2.5 px-3">Category / Subcategory</th>
                    <th className="text-right font-medium py-2.5 px-3">Transactions</th>
                    <th className="text-right font-medium py-2.5 px-3">Share of {periodLabel}</th>
                    <th className="text-right font-medium py-2.5 px-3">Total Spend</th>
                  </tr>
                </thead>
              <tbody>
                {categoryBreakdown.map((cat) => {
                  const isUnk = cat.category === UNKNOWN_CATEGORY;
                  return (
                    <React.Fragment key={cat.category}>
                      <tr className="bg-slate-50/80 border-b border-slate-200 font-semibold">
                        <td
                          className={`py-2.5 px-3 ${
                            isUnk ? 'text-amber-800' : 'text-slate-900'
                          }`}
                        >
                          {cat.category}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {cat.transactionCount.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {cat.pctOfYear.toFixed(1)}%
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                            isUnk ? 'text-amber-800' : 'text-slate-900'
                          }`}
                        >
                          {formatCurrency(cat.totalSpend)}
                        </td>
                      </tr>
                      {cat.subcategories.map((sub) => (
                        <tr
                          key={`${cat.category}-${sub.subcategory}`}
                          className="border-b border-slate-100"
                        >
                          <td className="py-2 px-3 pl-8 text-slate-600">{sub.subcategory}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">
                            {sub.transactionCount.toLocaleString()}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">
                            {sub.pctOfYear.toFixed(1)}%
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                            {formatCurrency(sub.totalSpend)}
                          </td>
                        </tr>
                      ))}
                    </React.Fragment>
                  );
                })}
              </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Monthly Breakdown & All-Years Table */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 print-break-inside-avoid">
          <div>
            <h3 className="text-base font-semibold text-slate-900 mb-3">
              {selectedYear} Monthly Totals
            </h3>
            <div className="border border-slate-200 rounded-md overflow-hidden">
              <table className="w-full text-xs border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="text-left font-medium py-2 px-3">Month</th>
                    <th className="text-right font-medium py-2 px-3">Count</th>
                    <th className="text-right font-medium py-2 px-3">Spend</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {monthly.map((m) => (
                    <tr key={m.month}>
                      <td className="py-1.5 px-3 text-slate-700">
                        {m.label} {selectedYear}
                      </td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-500">
                        {m.count}
                      </td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-900">
                        {formatCurrency(m.totalSpend)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <h3 className="text-base font-semibold text-slate-900 mb-3">
              Annual History ({yearSpan})
            </h3>
            <div className="border border-slate-200 rounded-md overflow-hidden max-h-[380px] overflow-y-auto">
              <table className="w-full text-xs border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                  <tr>
                    <th className="text-left font-medium py-2 px-3">Year</th>
                    <th className="text-right font-medium py-2 px-3">Tx</th>
                    <th className="text-right font-medium py-2 px-3">Unknown</th>
                    <th className="text-right font-medium py-2 px-3">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {annualSummaries.map((a) => (
                    <tr
                      key={a.year}
                      onClick={() => onSelectYear(a.year)}
                      className={`cursor-pointer ${
                        a.year === selectedYear ? 'bg-teal-50 font-semibold' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-1.5 px-3 font-mono text-slate-800">{a.year}</td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-600">
                        {a.transactionCount}
                      </td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums text-amber-700">
                        {formatCurrency(a.unknownSpend)}
                      </td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-900">
                        {formatCurrency(a.totalSpend)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
