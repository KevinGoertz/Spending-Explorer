import React, { useMemo, useState } from 'react';
import { CategoryBreakdown } from '../types/finance';
import { formatCurrency, UNKNOWN_CATEGORY } from '../utils/categorizer';

const PIE_PALETTE = [
  '#0f766e', // teal-700
  '#2563eb', // blue-600
  '#4f46e5', // indigo-600
  '#059669', // emerald-600
  '#0284c7', // sky-600
  '#7c3aed', // violet-600
  '#e11d48', // rose-600
  '#0891b2', // cyan-600
  '#65a30d', // lime-600
  '#ea580c', // orange-600
  '#9333ea', // purple-600
  '#0d9488', // teal-600
];

const UNKNOWN_COLOR = '#d97706'; // amber-600

interface CategoryPieChartProps {
  breakdown: CategoryBreakdown[];
  periodLabel: string;
  selectedCategory?: string;
  onSelectCategory?: (category: string) => void;
}

interface SliceData {
  category: string;
  amount: number;
  pct: number;
  count: number;
  color: string;
  startAngle: number;
  endAngle: number;
  midAngle: number;
  pathD: string;
  isFullCircle: boolean;
}

function polarToCartesian(cx: number, cy: number, r: number, angleRad: number) {
  return {
    x: cx + r * Math.cos(angleRad),
    y: cy + r * Math.sin(angleRad),
  };
}

function describePieWedge(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number
): string {
  const start = polarToCartesian(cx, cy, r, startAngle);
  const end = polarToCartesian(cx, cy, r, endAngle);
  const largeArcFlag = endAngle - startAngle > Math.PI ? 1 : 0;
  return [
    `M ${cx} ${cy}`,
    `L ${start.x.toFixed(3)} ${start.y.toFixed(3)}`,
    `A ${r} ${r} 0 ${largeArcFlag} 1 ${end.x.toFixed(3)} ${end.y.toFixed(3)}`,
    'Z',
  ].join(' ');
}

export const CategoryPieChart: React.FC<CategoryPieChartProps> = ({
  breakdown,
  periodLabel,
  selectedCategory = 'ALL',
  onSelectCategory,
}) => {
  const [hoveredCategory, setHoveredCategory] = useState<string | null>(null);

  const positiveItems = useMemo(
    () => breakdown.filter((c) => c.totalSpend > 0),
    [breakdown]
  );

  const positiveTotal = useMemo(
    () => positiveItems.reduce((sum, c) => sum + c.totalSpend, 0),
    [positiveItems]
  );

  const cx = 180;
  const cy = 180;
  const radius = 162;

  const slices: SliceData[] = useMemo(() => {
    if (positiveTotal <= 0) return [];
    let currentAngle = -Math.PI / 2;
    let colorIdx = 0;

    return positiveItems.map((item) => {
      const fraction = item.totalSpend / positiveTotal;
      const sweep = fraction * Math.PI * 2;
      const startAngle = currentAngle;
      const endAngle = currentAngle + sweep;
      const midAngle = startAngle + sweep / 2;
      currentAngle = endAngle;

      const color =
        item.category === UNKNOWN_CATEGORY
          ? UNKNOWN_COLOR
          : PIE_PALETTE[colorIdx++ % PIE_PALETTE.length];

      const isFullCircle = fraction >= 0.9999;
      return {
        category: item.category,
        amount: item.totalSpend,
        pct: fraction * 100,
        count: item.transactionCount,
        color,
        startAngle,
        endAngle,
        midAngle,
        pathD: isFullCircle ? '' : describePieWedge(cx, cy, radius, startAngle, endAngle),
        isFullCircle,
      };
    });
  }, [positiveItems, positiveTotal]);

  const activeSlice = useMemo(() => {
    if (hoveredCategory) {
      return slices.find((s) => s.category === hoveredCategory) || null;
    }
    if (selectedCategory !== 'ALL') {
      return slices.find((s) => s.category === selectedCategory) || null;
    }
    return null;
  }, [hoveredCategory, selectedCategory, slices]);

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            Top-Level Category Share ({periodLabel})
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {onSelectCategory
              ? 'Hover any slice or legend item for details, or click to filter the breakdown below.'
              : 'Share of total spending across top-level categories.'}
          </p>
        </div>

        <div className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
          Total: <strong className="text-slate-900">{formatCurrency(positiveTotal)}</strong>
        </div>
      </div>

      {/* Fixed-height non-wrapping readout bar prevents any layout shift / hover flicker */}
      <div className="h-9 px-3.5 mb-5 bg-slate-50 border border-slate-200 rounded-md flex items-center justify-between gap-4 overflow-hidden text-xs">
        {activeSlice ? (
          <>
            <div className="flex items-center gap-2 min-w-0 whitespace-nowrap">
              <span
                className="inline-block w-2.5 h-2.5 rounded-xs shrink-0"
                style={{ backgroundColor: activeSlice.color }}
              />
              <span className="font-semibold text-slate-900 truncate">
                {activeSlice.category}
              </span>
              <span className="text-slate-400" aria-hidden="true">|</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums shrink-0">
                {formatCurrency(activeSlice.amount)}
              </span>
              <span className="font-mono text-slate-500 tabular-nums shrink-0">
                ({activeSlice.pct.toFixed(1)}% · {activeSlice.count.toLocaleString()} tx)
              </span>
            </div>
            {onSelectCategory && (
              <span className="text-[11px] text-teal-700 font-medium whitespace-nowrap shrink-0 hidden sm:inline">
                {selectedCategory === activeSlice.category ? 'Filtered (click to clear)' : 'Click to filter'}
              </span>
            )}
          </>
        ) : (
          <div className="flex items-center justify-between w-full gap-4 whitespace-nowrap text-slate-500">
            <span className="truncate">
              Showing {slices.length} top-level {slices.length === 1 ? 'category' : 'categories'} for {periodLabel}
            </span>
            <span className="font-mono tabular-nums shrink-0 hidden sm:inline">
              Hover slice or legend to inspect
            </span>
          </div>
        )}
      </div>

      {slices.length === 0 ? (
        <div className="py-10 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-md">
          No positive category spending recorded for {periodLabel}.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[380px_1fr] items-center gap-8">
          <div className="flex justify-center">
            <svg
              viewBox="0 0 360 360"
              className="w-72 h-72 sm:w-80 sm:h-80 lg:w-[350px] lg:h-[350px] select-none"
              role="img"
              aria-label={`Pie chart of top-level category spending for ${periodLabel}`}
            >
              {slices.map((slice) => {
                const isSelected = selectedCategory === slice.category;
                const isHovered = hoveredCategory === slice.category;
                const dimmed =
                  (hoveredCategory && !isHovered) ||
                  (selectedCategory !== 'ALL' && !isSelected && !hoveredCategory);

                const commonProps = {
                  fill: slice.color,
                  stroke: '#ffffff',
                  strokeWidth: isSelected || isHovered ? 2.5 : 1.5,
                  opacity: dimmed ? 0.45 : 1,
                  className: onSelectCategory
                    ? 'cursor-pointer transition-opacity duration-150'
                    : 'transition-opacity duration-150',
                  onMouseEnter: () => setHoveredCategory(slice.category),
                  onMouseLeave: () => setHoveredCategory(null),
                  onClick: () => {
                    if (onSelectCategory) {
                      onSelectCategory(isSelected ? 'ALL' : slice.category);
                    }
                  },
                };

                const labelPos = polarToCartesian(cx, cy, radius * 0.65, slice.midAngle);

                return (
                  <g key={slice.category}>
                    {slice.isFullCircle ? (
                      <circle cx={cx} cy={cy} r={radius} {...commonProps}>
                        <title>
                          {`${slice.category}: ${formatCurrency(slice.amount)} (${slice.pct.toFixed(1)}%)`}
                        </title>
                      </circle>
                    ) : (
                      <path d={slice.pathD} {...commonProps}>
                        <title>
                          {`${slice.category}: ${formatCurrency(slice.amount)} (${slice.pct.toFixed(1)}%)`}
                        </title>
                      </path>
                    )}

                    {slice.pct >= 6 && (
                      <text
                        x={slice.isFullCircle ? cx : labelPos.x}
                        y={slice.isFullCircle ? cy : labelPos.y}
                        textAnchor="middle"
                        dominantBaseline="central"
                        className="fill-white font-mono text-[12px] font-semibold pointer-events-none"
                      >
                        {`${Math.round(slice.pct)}%`}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>

          <div
            className="grid grid-cols-1 sm:grid-cols-2 gap-2"
            onMouseLeave={() => setHoveredCategory(null)}
          >
            {slices.map((slice) => {
              const isSelected = selectedCategory === slice.category;
              const isHovered = hoveredCategory === slice.category;
              return (
                <button
                  key={slice.category}
                  type="button"
                  onMouseEnter={() => setHoveredCategory(slice.category)}
                  onClick={() => {
                    if (onSelectCategory) {
                      onSelectCategory(isSelected ? 'ALL' : slice.category);
                    }
                  }}
                  className={`flex items-center justify-between gap-3 px-3 py-2 rounded-md text-left text-xs border transition-colors ${
                    isSelected
                      ? 'bg-teal-50 border-teal-600/40'
                      : isHovered
                      ? 'bg-slate-100 border-slate-300'
                      : 'bg-white border-slate-100 hover:bg-slate-50'
                  } ${onSelectCategory ? 'cursor-pointer' : 'cursor-default'}`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-3 h-3 rounded-xs shrink-0"
                      style={{ backgroundColor: slice.color }}
                    />
                    <span
                      className={`truncate font-medium ${
                        slice.category === UNKNOWN_CATEGORY
                          ? 'text-amber-800'
                          : 'text-slate-800'
                      }`}
                    >
                      {slice.category}
                    </span>
                  </span>
                  <span className="font-mono tabular-nums text-slate-800 shrink-0">
                    {formatCurrency(slice.amount)}{' '}
                    <span className="text-slate-400">({slice.pct.toFixed(1)}%)</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
