import React, { useMemo, useState } from 'react';
import { MonthlyCategorySeries } from '../types/finance';
import { formatCompactCurrency, formatCurrency, UNKNOWN_CATEGORY } from '../utils/categorizer';

interface CategoryTrendChartProps {
  series: MonthlyCategorySeries;
  selectedYear: number;
  onInspectPeriod?: (year: number, month: number | null) => void;
}

const CATEGORY_PALETTE = [
  '#0f766e', // teal-700
  '#0284c7', // sky-600
  '#4f46e5', // indigo-600
  '#7c3aed', // violet-600
  '#db2777', // pink-600
  '#ea580c', // orange-600
  '#16a34a', // green-600
  '#0891b2', // cyan-600
  '#ca8a04', // yellow-600
  '#9333ea', // purple-600
  '#2563eb', // blue-600
  '#059669', // emerald-600
  '#e11d48', // rose-600
  '#475569', // slate-600
];

const UNKNOWN_COLOR = '#d97706'; // amber-600

type GranularityMode = 'yearly' | 'monthly';
type MonthlyTimeframeMode = 'all' | '24m' | '12m' | 'year';

interface PeriodBarPoint {
  key: string;
  year: number;
  month: number | null;
  label: string;
  axisLabel: string;
  totalSpend: number;
  byCategory: Record<string, number>;
}

export const CategoryTrendChart: React.FC<CategoryTrendChartProps> = ({
  series,
  selectedYear,
  onInspectPeriod,
}) => {
  const [excludedCategories, setExcludedCategories] = useState<Set<string>>(() => new Set());
  const [granularity, setGranularity] = useState<GranularityMode>('yearly');
  const [monthlyTimeframe, setMonthlyTimeframe] = useState<MonthlyTimeframeMode>('all');
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [hoveredCategory, setHoveredCategory] = useState<string | null>(null);

  const hasYearMonths = useMemo(
    () => series.months.some((m) => m.year === selectedYear),
    [series.months, selectedYear]
  );

  const effectiveMonthlyTimeframe: MonthlyTimeframeMode =
    monthlyTimeframe === 'year' && !hasYearMonths
      ? 'all'
      : monthlyTimeframe === '24m' && series.months.length <= 24
      ? 'all'
      : monthlyTimeframe === '12m' && series.months.length <= 12
      ? 'all'
      : monthlyTimeframe;

  const yearlyPeriods = useMemo<PeriodBarPoint[]>(() => {
    const byYear = new Map<
      number,
      { total: number; byCat: Record<string, number> }
    >();
    for (const m of series.months) {
      let bucket = byYear.get(m.year);
      if (!bucket) {
        bucket = { total: 0, byCat: {} };
        byYear.set(m.year, bucket);
      }
      bucket.total += m.totalSpend;
      for (const [cat, amt] of Object.entries(m.byCategory)) {
        bucket.byCat[cat] = (bucket.byCat[cat] || 0) + amt;
      }
    }

    return Array.from(byYear.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([year, data]) => ({
        key: String(year),
        year,
        month: null,
        label: String(year),
        axisLabel: String(year),
        totalSpend: data.total,
        byCategory: data.byCat,
      }));
  }, [series.months]);

  const visiblePeriods = useMemo<PeriodBarPoint[]>(() => {
    if (granularity === 'yearly') {
      return yearlyPeriods;
    }

    const sliced =
      effectiveMonthlyTimeframe === '24m'
        ? series.months.slice(-24)
        : effectiveMonthlyTimeframe === '12m'
        ? series.months.slice(-12)
        : effectiveMonthlyTimeframe === 'year'
        ? series.months.filter((m) => m.year === selectedYear)
        : series.months;

    return sliced.map((m) => ({
      key: m.key,
      year: m.year,
      month: m.month,
      label: m.label,
      axisLabel: m.shortLabel,
      totalSpend: m.totalSpend,
      byCategory: m.byCategory,
    }));
  }, [granularity, yearlyPeriods, series.months, effectiveMonthlyTimeframe, selectedYear]);

  const colorByCategory = useMemo(() => {
    const map = new Map<string, string>();
    let paletteIdx = 0;
    for (const c of series.categories) {
      if (c.category === UNKNOWN_CATEGORY) {
        map.set(c.category, UNKNOWN_COLOR);
      } else {
        map.set(c.category, CATEGORY_PALETTE[paletteIdx % CATEGORY_PALETTE.length]);
        paletteIdx += 1;
      }
    }
    return map;
  }, [series.categories]);

  const visibleTotalsByCategory = useMemo(() => {
    const totals = new Map<string, number>();
    for (const c of series.categories) {
      totals.set(c.category, 0);
    }
    for (const p of visiblePeriods) {
      for (const [cat, amt] of Object.entries(p.byCategory)) {
        totals.set(cat, (totals.get(cat) || 0) + amt);
      }
    }
    return totals;
  }, [series.categories, visiblePeriods]);

  const includedCategories = useMemo(
    () => series.categories.filter((c) => !excludedCategories.has(c.category)),
    [series.categories, excludedCategories]
  );

  // Build stacked bar segments per visible period
  const { maxY, minY, periodStacks } = useMemo(() => {
    let peak = 0;
    let trough = 0;

    const stacks = visiblePeriods.map((p) => {
      let posCursor = 0;
      let negCursor = 0;
      let netShown = 0;
      const segments: Array<{
        category: string;
        color: string;
        rawVal: number;
        y0: number;
        y1: number;
      }> = [];

      for (const cat of includedCategories) {
        const rawVal = p.byCategory[cat.category] || 0;
        netShown += rawVal;
        if (rawVal > 0) {
          const y0 = posCursor;
          const y1 = posCursor + rawVal;
          posCursor = y1;
          segments.push({
            category: cat.category,
            color: colorByCategory.get(cat.category) || '#334155',
            rawVal,
            y0,
            y1,
          });
        } else if (rawVal < 0) {
          const y0 = negCursor;
          const y1 = negCursor + rawVal;
          negCursor = y1;
          segments.push({
            category: cat.category,
            color: colorByCategory.get(cat.category) || '#334155',
            rawVal,
            y0,
            y1,
          });
        }
      }

      if (posCursor > peak) peak = posCursor;
      if (negCursor < trough) trough = negCursor;

      return {
        period: p,
        netShown,
        posTotal: posCursor,
        negTotal: negCursor,
        segments,
      };
    });

    return {
      maxY: Math.max(100, peak * 1.06),
      minY: trough < 0 ? trough * 1.08 : 0,
      periodStacks: stacks,
    };
  }, [visiblePeriods, includedCategories, colorByCategory]);

  if (series.months.length === 0 || series.categories.length === 0) {
    return null;
  }

  // Expand SVG width gently when showing many months so stacked bars remain crisp & legible
  const baseWidth = 980;
  const width =
    granularity === 'monthly' && visiblePeriods.length > 48
      ? Math.max(baseWidth, visiblePeriods.length * 14 + 98)
      : baseWidth;
  const height = 340;
  const padL = 74;
  const padR = 24;
  const padT = 28;
  const padB = 46;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const yRange = Math.max(maxY - minY, 1);
  const toY = (val: number) => padT + innerH - ((val - minY) / yRange) * innerH;
  const baselineY = toY(0);

  const slotW = innerW / Math.max(visiblePeriods.length, 1);
  const barW =
    granularity === 'yearly'
      ? Math.max(14, Math.min(72, slotW * 0.58))
      : Math.max(6, Math.min(48, slotW * 0.68));

  const activeIndex = (() => {
    if (hoveredKey) {
      const idx = periodStacks.findIndex((s) => s.period.key === hoveredKey);
      if (idx >= 0) return idx;
    }
    return Math.max(0, periodStacks.length - 1);
  })();
  const activeStack = periodStacks[activeIndex];
  const activePeriod = activeStack?.period;

  // X-axis labels
  const xTickIndices = (() => {
    const n = visiblePeriods.length;
    if (n === 0) return [];
    if (granularity === 'yearly') {
      const stride = n > 16 ? 2 : 1;
      return visiblePeriods
        .map((_, i) => i)
        .filter((i) => i % stride === 0 || visiblePeriods[i].key === hoveredKey);
    }

    if (n <= 18) return visiblePeriods.map((_, i) => i);

    const janIndices = visiblePeriods
      .map((p, i) => (p.month === 1 ? i : -1))
      .filter((i) => i >= 0);

    if (n <= 36) {
      const quarterly = visiblePeriods
        .map((p, i) =>
          p.month === 1 || p.month === 4 || p.month === 7 || p.month === 10 ? i : -1
        )
        .filter((i) => i >= 0);
      if (quarterly.length <= 16) return quarterly;
    }

    if (janIndices.length > 0) {
      return janIndices;
    }

    const stride = Math.ceil(n / 12);
    const idxs: number[] = [];
    for (let i = 0; i < n; i += stride) idxs.push(i);
    return idxs;
  })();

  const handleToggleCategory = (catName: string) => {
    setExcludedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(catName)) {
        next.delete(catName);
      } else {
        next.add(catName);
      }
      return next;
    });
  };

  const handleShowAll = () => setExcludedCategories(new Set());
  const handleHideAll = () =>
    setExcludedCategories(new Set(series.categories.map((c) => c.category)));
  const handleTopFive = () => {
    const topSet = new Set(series.categories.slice(0, 5).map((c) => c.category));
    setExcludedCategories(
      new Set(series.categories.filter((c) => !topSet.has(c.category)).map((c) => c.category))
    );
  };

  const spanTitle =
    visiblePeriods.length > 0
      ? visiblePeriods.length === 1
        ? visiblePeriods[0].label
        : `${visiblePeriods[0].label}–${visiblePeriods[visiblePeriods.length - 1].label}`
      : '';

  const activeBreakdown = activePeriod
    ? includedCategories
        .map((c) => ({
          category: c.category,
          amount: activePeriod.byCategory[c.category] || 0,
          color: colorByCategory.get(c.category) || '#334155',
        }))
        .filter((item) => item.amount !== 0)
        .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
    : [];

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-6">
      <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            {granularity === 'yearly' ? 'Annual' : 'Monthly'} Spending by Category ({spanTitle})
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Compare category mix over time with stacked bars. Click any category in the legend below to include or exclude it.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Monthly / Yearly Toggle */}
          <div
            role="group"
            aria-label="Report period granularity"
            className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md text-xs"
          >
            <button
              type="button"
              onClick={() => {
                setGranularity('yearly');
                setHoveredKey(null);
              }}
              className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                granularity === 'yearly'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Yearly
            </button>
            <button
              type="button"
              onClick={() => {
                setGranularity('monthly');
                setHoveredKey(null);
              }}
              className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                granularity === 'monthly'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Monthly
            </button>
          </div>

          {/* Monthly Timeframe Filter */}
          {granularity === 'monthly' && (
            <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md text-xs">
              <button
                type="button"
                onClick={() => setMonthlyTimeframe('all')}
                className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                  effectiveMonthlyTimeframe === 'all'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Months
              </button>
              {series.months.length > 24 && (
                <button
                  type="button"
                  onClick={() => setMonthlyTimeframe('24m')}
                  className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                    effectiveMonthlyTimeframe === '24m'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Last 24M
                </button>
              )}
              {series.months.length > 12 && (
                <button
                  type="button"
                  onClick={() => setMonthlyTimeframe('12m')}
                  className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                    effectiveMonthlyTimeframe === '12m'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Last 12M
                </button>
              )}
              {hasYearMonths && (
                <button
                  type="button"
                  onClick={() => setMonthlyTimeframe('year')}
                  className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                    effectiveMonthlyTimeframe === 'year'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {selectedYear}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Focused Period Detail Strip */}
      {activePeriod && activeStack && (
        <div className="py-2.5 px-4 mb-4 bg-slate-50 border border-slate-200 rounded-md text-xs space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-mono font-semibold text-slate-900 text-sm tabular-nums">
                {activePeriod.label}
              </span>
              <span className="text-slate-400" aria-hidden="true">|</span>
              <span className="text-slate-600">
                Shown ({includedCategories.length}):{' '}
                <strong className="font-mono text-teal-800 tabular-nums">
                  {formatCurrency(activeStack.netShown)}
                </strong>
              </span>
              {excludedCategories.size > 0 && (
                <>
                  <span className="text-slate-400" aria-hidden="true">·</span>
                  <span className="text-slate-500">
                    All Categories:{' '}
                    <strong className="font-mono text-slate-700 tabular-nums">
                      {formatCurrency(activePeriod.totalSpend)}
                    </strong>
                  </span>
                </>
              )}
            </div>

            {onInspectPeriod && (
              <button
                type="button"
                onClick={() => onInspectPeriod(activePeriod.year, activePeriod.month)}
                className="px-3 py-1 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                Inspect {activePeriod.label} Transactions
              </button>
            )}
          </div>

          {activeBreakdown.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 pt-1 border-t border-slate-200/70">
              {activeBreakdown.slice(0, 8).map((item) => (
                <span key={item.category} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span
                    className="inline-block w-2 h-2 rounded-xs shrink-0"
                    style={{ backgroundColor: item.color }}
                  />
                  <span className="text-slate-700">{item.category}:</span>
                  <span className="font-mono font-medium text-slate-900 tabular-nums">
                    {formatCurrency(item.amount)}
                  </span>
                </span>
              ))}
              {activeBreakdown.length > 8 && (
                <span className="text-slate-400">
                  +{activeBreakdown.length - 8} more
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Main Stacked Bar Chart */}
      {includedCategories.length === 0 ? (
        <div className="py-16 text-center border border-dashed border-slate-200 rounded-md">
          <p className="text-sm font-medium text-slate-700">
            All categories are excluded from the chart.
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Click any category in the legend below or restore all categories to view stacked spending bars.
          </p>
          <button
            type="button"
            onClick={handleShowAll}
            className="mt-3 px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors"
          >
            Show All Categories
          </button>
        </div>
      ) : (
        <div className="w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            style={{ minWidth: width > baseWidth ? `${width}px` : '680px' }}
            className="w-full h-auto select-none"
            role="img"
            aria-label={`${granularity === 'yearly' ? 'Yearly' : 'Monthly'} spending by category stacked bar chart`}
          >
            {/* Y-axis horizontal gridlines */}
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
              const val = minY + yRange * frac;
              const y = toY(val);
              return (
                <g key={frac}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={width - padR}
                    y2={y}
                    stroke="#e2e8f0"
                    strokeWidth={1}
                  />
                  <text
                    x={padL - 10}
                    y={y + 4}
                    textAnchor="end"
                    className="fill-slate-500 font-mono text-[11px]"
                  >
                    {formatCompactCurrency(val)}
                  </text>
                </g>
              );
            })}

            {/* Zero baseline */}
            <line
              x1={padL}
              y1={baselineY}
              x2={width - padR}
              y2={baselineY}
              stroke="#94a3b8"
              strokeWidth={1}
            />

            {/* Stacked Bars */}
            {periodStacks.map((stack, idx) => {
              const slotX = padL + idx * slotW;
              const barX = slotX + (slotW - barW) / 2;
              const isHovered = stack.period.key === hoveredKey;
              const isFocused = activePeriod?.key === stack.period.key;
              const topY = toY(stack.posTotal);

              return (
                <g
                  key={stack.period.key}
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredKey(stack.period.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                  onClick={() => onInspectPeriod?.(stack.period.year, stack.period.month)}
                >
                  {/* Full-slot hit target & subtle hover highlight */}
                  <rect
                    x={slotX}
                    y={padT}
                    width={slotW}
                    height={innerH + 28}
                    fill={isHovered ? '#f1f5f9' : 'transparent'}
                  />

                  {/* Zero baseline tick when period has no shown spend */}
                  {stack.segments.length === 0 && (
                    <rect
                      x={barX}
                      y={baselineY - 2}
                      width={barW}
                      height={2}
                      fill="#cbd5e1"
                    />
                  )}

                  {/* Stacked category segments */}
                  {stack.segments.map((seg) => {
                    const segTop = toY(Math.max(seg.y0, seg.y1));
                    const segBot = toY(Math.min(seg.y0, seg.y1));
                    const segH = Math.max(0.75, segBot - segTop);
                    const isCatDimmed =
                      hoveredCategory !== null && hoveredCategory !== seg.category;

                    return (
                      <rect
                        key={seg.category}
                        x={barX}
                        y={segTop}
                        width={barW}
                        height={segH}
                        fill={seg.color}
                        opacity={isCatDimmed ? 0.22 : isHovered || isFocused ? 1 : 0.92}
                        stroke="#ffffff"
                        strokeWidth={barW >= 10 ? 0.75 : 0.35}
                      />
                    );
                  })}

                  {/* Hover / active column outline & total label */}
                  {isFocused && stack.posTotal > 0 && (
                    <>
                      <rect
                        x={barX - 1.5}
                        y={topY - 1.5}
                        width={barW + 3}
                        height={Math.max(2, baselineY - topY) + 3}
                        rx={2}
                        fill="none"
                        stroke="#0f172a"
                        strokeOpacity={isHovered ? 0.65 : 0.3}
                        strokeWidth={1.25}
                      />
                      <text
                        x={barX + barW / 2}
                        y={Math.max(15, topY - 6)}
                        textAnchor="middle"
                        className="fill-slate-800 font-mono text-[10.5px] font-semibold"
                      >
                        {formatCompactCurrency(stack.netShown)}
                      </text>
                    </>
                  )}
                </g>
              );
            })}

            {/* X-axis Labels */}
            {xTickIndices.map((idx) => {
              const p = visiblePeriods[idx];
              if (!p) return null;
              const x = padL + idx * slotW + slotW / 2;
              const useYearOnly =
                granularity === 'monthly' && visiblePeriods.length > 36 && p.month === 1;
              const isActiveTick = activePeriod?.key === p.key;

              return (
                <g key={p.key} pointerEvents="none">
                  <line
                    x1={x}
                    y1={padT + innerH}
                    x2={x}
                    y2={padT + innerH + 4}
                    stroke="#94a3b8"
                    strokeWidth={1}
                  />
                  <text
                    x={x}
                    y={height - 16}
                    textAnchor="middle"
                    className={`font-mono text-[11px] ${
                      isActiveTick ? 'fill-teal-800 font-bold' : 'fill-slate-500'
                    }`}
                  >
                    {useYearOnly ? String(p.year) : p.axisLabel}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}

      {/* Interactive Clickable Category Legend */}
      <div className="mt-4 pt-4 border-t border-slate-100">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div className="text-xs text-slate-600">
            <span className="font-medium text-slate-800">Category Legend</span>
            <span className="text-slate-400 mx-1.5" aria-hidden="true">·</span>
            <span>
              Click to toggle ({includedCategories.length} of {series.categories.length} included)
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={handleShowAll}
              disabled={excludedCategories.size === 0}
              className="px-2 py-1 text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded transition-colors whitespace-nowrap"
            >
              Show All
            </button>
            {series.categories.length > 5 && (
              <button
                type="button"
                onClick={handleTopFive}
                className="px-2 py-1 text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded transition-colors whitespace-nowrap"
              >
                Top 5 Only
              </button>
            )}
            <button
              type="button"
              onClick={handleHideAll}
              disabled={includedCategories.length === 0}
              className="px-2 py-1 text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded transition-colors whitespace-nowrap"
            >
              Hide All
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {series.categories.map((cat) => {
            const isIncluded = !excludedCategories.has(cat.category);
            const color = colorByCategory.get(cat.category) || '#334155';
            const rangeTotal = visibleTotalsByCategory.get(cat.category) ?? cat.totalSpend;

            return (
              <button
                key={cat.category}
                type="button"
                aria-pressed={isIncluded}
                onClick={() => handleToggleCategory(cat.category)}
                onMouseEnter={() => {
                  if (isIncluded) setHoveredCategory(cat.category);
                }}
                onMouseLeave={() => setHoveredCategory(null)}
                title={
                  isIncluded
                    ? `Click to exclude ${cat.category} from chart`
                    : `Click to include ${cat.category} in chart`
                }
                className={`inline-flex items-center gap-2 px-2.5 py-1.5 text-xs border rounded-md transition-colors whitespace-nowrap ${
                  isIncluded
                    ? 'bg-white border-slate-300 text-slate-900 hover:border-slate-400 hover:bg-slate-50'
                    : 'bg-slate-50 border-slate-200 text-slate-400 hover:text-slate-600 hover:border-slate-300'
                }`}
              >
                <span
                  className="inline-block w-3 h-3 rounded-xs shrink-0"
                  style={
                    isIncluded
                      ? { backgroundColor: color }
                      : { border: `2px solid ${color}`, backgroundColor: 'transparent' }
                  }
                />
                <span className={isIncluded ? 'font-medium' : 'line-through'}>
                  {cat.category}
                </span>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                  {formatCompactCurrency(rangeTotal)}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
