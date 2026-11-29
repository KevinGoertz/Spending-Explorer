import React, { useState } from 'react';
import { AnnualSummary } from '../types/finance';
import { formatCompactCurrency, formatCurrency } from '../utils/categorizer';

interface AnnualBarChartProps {
  summaries: AnnualSummary[];
  selectedYear: number;
  onSelectYear: (year: number) => void;
  onInspectYear?: (year: number) => void;
}

export const AnnualBarChart: React.FC<AnnualBarChartProps> = ({
  summaries,
  selectedYear,
  onSelectYear,
  onInspectYear,
}) => {
  const [hoveredYear, setHoveredYear] = useState<number | null>(null);

  if (summaries.length === 0) {
    return null;
  }

  const width = 980;
  const height = 340;
  const padL = 74;
  const padR = 24;
  const padT = 32;
  const padB = 48;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const maxSpend = Math.max(...summaries.map((s) => s.totalSpend), 100);
  const nonZeroYears = summaries.filter((s) => s.totalSpend > 0);
  const avgSpend =
    nonZeroYears.length > 0
      ? nonZeroYears.reduce((sum, s) => sum + s.totalSpend, 0) / nonZeroYears.length
      : 0;
  const avgY = padT + innerH - (avgSpend / maxSpend) * innerH;

  const slotW = innerW / summaries.length;
  const barW = Math.max(12, Math.min(84, slotW * 0.54));
  const labelStride = summaries.length > 16 ? 2 : 1;

  const yearSpanTitle =
    summaries[0].year === summaries[summaries.length - 1].year
      ? `${summaries[0].year}`
      : `${summaries[0].year}–${summaries[summaries.length - 1].year}`;

  const activeHover =
    summaries.find((s) => s.year === hoveredYear) ||
    summaries.find((s) => s.year === selectedYear) ||
    summaries[summaries.length - 1];

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-6">
      <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Total Annual Spending ({yearSpanTitle})
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Click any year bar to drill into its category and subcategory breakdown.
          </p>
        </div>

        <div className="flex items-center gap-5 text-xs text-slate-600">
          <div className="flex items-center gap-1.5">
            <span className="inline-block w-3 h-3 rounded-xs bg-teal-700" />
            <span>Selected Year</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="inline-block w-3 h-3 rounded-xs bg-slate-700" />
            <span>Mapped Spend</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="inline-block w-3 h-3 rounded-xs bg-amber-500" />
            <span>Unknown / Unknown</span>
          </div>
        </div>
      </div>

      {/* Focused Bar Detail Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 py-2.5 px-4 mb-4 bg-slate-50 border border-slate-200 rounded-md text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <span className="font-mono font-semibold text-slate-900 text-sm tabular-nums">
            {activeHover.year}
          </span>
          <span className="text-slate-400" aria-hidden="true">|</span>
          <span className="text-slate-600">
            Total:{' '}
            <strong className="font-mono text-slate-900 tabular-nums">
              {formatCurrency(activeHover.totalSpend)}
            </strong>
          </span>
          <span className="text-slate-400" aria-hidden="true">·</span>
          <span className="text-slate-600">
            Mapped:{' '}
            <strong className="font-mono text-teal-700 tabular-nums">
              {formatCurrency(activeHover.mappedSpend)}
            </strong>
          </span>
          <span className="text-slate-400" aria-hidden="true">·</span>
          <span className="text-slate-600">
            Unknown:{' '}
            <strong className="font-mono text-amber-700 tabular-nums">
              {formatCurrency(activeHover.unknownSpend)}
            </strong>
          </span>
          <span className="text-slate-400" aria-hidden="true">·</span>
          <span className="text-slate-600 tabular-nums">
            {activeHover.transactionCount.toLocaleString()} transactions
          </span>
          {activeHover.yoyDeltaPct !== null && (
            <>
              <span className="text-slate-400" aria-hidden="true">·</span>
              <span
                className={`font-mono tabular-nums ${
                  activeHover.yoyDeltaPct > 0 ? 'text-slate-700' : 'text-teal-700'
                }`}
              >
                {activeHover.yoyDeltaPct >= 0 ? '+' : ''}
                {activeHover.yoyDeltaPct.toFixed(1)}% YoY
              </span>
            </>
          )}
        </div>

        {onInspectYear && (
          <button
            type="button"
            onClick={() => onInspectYear(activeHover.year)}
            className="px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            Inspect {activeHover.year} Breakdown
          </button>
        )}
      </div>

      {/* SVG Bar Graph */}
      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full min-w-[680px] h-auto select-none"
          role="img"
          aria-label="Annual credit card spending bar graph"
        >
          {/* Y-axis horizontal gridlines */}
          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const val = maxSpend * frac;
            const y = padT + innerH - frac * innerH;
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

          {/* Multi-year average reference line */}
          {nonZeroYears.length >= 2 && avgSpend > 0 && (
            <g>
              <line
                x1={padL}
                y1={avgY}
                x2={width - padR}
                y2={avgY}
                stroke="#94a3b8"
                strokeWidth={1}
                strokeDasharray="4 4"
              />
              <text
                x={width - padR}
                y={avgY - 6}
                textAnchor="end"
                className="fill-slate-500 font-mono text-[10px]"
              >
                Avg {formatCompactCurrency(avgSpend)}/yr
              </text>
            </g>
          )}

          {/* Baseline */}
          <line
            x1={padL}
            y1={padT + innerH}
            x2={width - padR}
            y2={padT + innerH}
            stroke="#94a3b8"
            strokeWidth={1}
          />

          {/* Year Bars */}
          {summaries.map((item, idx) => {
            const totalH = (item.totalSpend / maxSpend) * innerH;
            const unknownH =
              item.totalSpend > 0 ? (item.unknownSpend / item.totalSpend) * totalH : 0;
            const mappedH = Math.max(0, totalH - unknownH);
            const x = padL + idx * slotW + (slotW - barW) / 2;
            const yTop = padT + innerH - totalH;
            const isSelected = item.year === selectedYear;
            const isHovered = item.year === hoveredYear;
            const showLabel = idx % labelStride === 0 || isSelected || isHovered;

            return (
              <g
                key={item.year}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredYear(item.year)}
                onMouseLeave={() => setHoveredYear(null)}
                onClick={() => onSelectYear(item.year)}
              >
                {/* Invisible wider hit target for easy clicking */}
                <rect
                  x={padL + idx * slotW}
                  y={padT}
                  width={slotW}
                  height={innerH + 28}
                  fill="transparent"
                />

                {/* Mapped bottom segment */}
                {mappedH > 0 && (
                  <rect
                    x={x}
                    y={yTop + unknownH}
                    width={barW}
                    height={mappedH}
                    rx={unknownH > 0.5 ? 0 : 2}
                    fill={isSelected ? '#0f766e' : isHovered ? '#1e293b' : '#334155'}
                  />
                )}

                {/* Unknown top segment */}
                {unknownH > 0 && (
                  <rect
                    x={x}
                    y={yTop}
                    width={barW}
                    height={unknownH}
                    rx={2}
                    fill={isSelected ? '#d97706' : '#f59e0b'}
                    opacity={isSelected || isHovered ? 1 : 0.85}
                  />
                )}

                {/* Zero-spend baseline tick */}
                {item.totalSpend === 0 && (
                  <rect
                    x={x}
                    y={padT + innerH - 2}
                    width={barW}
                    height={2}
                    fill="#cbd5e1"
                  />
                )}

                {/* Selection ring */}
                {isSelected && (
                  <rect
                    x={x - 2}
                    y={Math.min(yTop, padT + innerH - 4) - 2}
                    width={barW + 4}
                    height={Math.max(totalH, 4) + 4}
                    rx={3}
                    fill="none"
                    stroke="#0f766e"
                    strokeWidth={1.5}
                  />
                )}

                {/* Value label above selected or hovered bar */}
                {(isSelected || isHovered) && item.totalSpend > 0 && (
                  <text
                    x={x + barW / 2}
                    y={Math.max(16, yTop - 7)}
                    textAnchor="middle"
                    className={`font-mono text-[10.5px] font-semibold ${
                      isSelected ? 'fill-teal-800' : 'fill-slate-800'
                    }`}
                  >
                    {formatCompactCurrency(item.totalSpend)}
                  </text>
                )}

                {/* X-axis Year Label */}
                {showLabel && (
                  <text
                    x={x + barW / 2}
                    y={height - 18}
                    textAnchor="middle"
                    className={`font-mono text-[11px] ${
                      isSelected
                        ? 'fill-teal-800 font-bold'
                        : isHovered
                        ? 'fill-slate-900 font-semibold'
                        : 'fill-slate-500'
                    }`}
                  >
                    {item.year}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};
