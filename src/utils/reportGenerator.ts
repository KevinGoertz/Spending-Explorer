import {
  AnnualSummary,
  CategorizedTransaction,
  CategoryBreakdown,
} from '../types/finance';
import {
  computeMonthlyBreakdown,
  filterActiveSpending,
  formatCurrency,
  UNKNOWN_CATEGORY,
} from './categorizer';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildAnnualBarSvg(summaries: AnnualSummary[], selectedYear: number): string {
  const width = 920;
  const height = 280;
  const padL = 72;
  const padR = 20;
  const padT = 28;
  const padB = 42;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const maxSpend = Math.max(...summaries.map((s) => s.totalSpend), 1);
  const slotW = innerW / Math.max(summaries.length, 1);
  const barW = Math.max(8, Math.min(72, slotW * 0.54));

  const gridLines = [0, 0.25, 0.5, 0.75, 1].map((frac) => {
    const val = maxSpend * frac;
    const y = padT + innerH - frac * innerH;
    const label =
      val >= 1000 ? `$${(val / 1000).toFixed(val >= 10000 ? 0 : 1)}k` : `$${val.toFixed(0)}`;
    return `
      <line x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}" stroke="#e2e8f0" stroke-width="1" />
      <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="#64748b" font-family="monospace">${label}</text>
    `;
  });

  const bars = summaries.map((s, idx) => {
    const barH = (s.totalSpend / maxSpend) * innerH;
    const x = padL + idx * slotW + (slotW - barW) / 2;
    const y = padT + innerH - barH;
    const isSel = s.year === selectedYear;
    const fill = isSel ? '#0f766e' : '#334155';
    const unknownH = s.totalSpend > 0 ? (s.unknownSpend / s.totalSpend) * barH : 0;
    const labelEvery = summaries.length > 16 ? 2 : 1;
    const showYearLabel = idx % labelEvery === 0 || isSel;

    return `
      <g>
        <rect x="${x}" y="${y}" width="${barW}" height="${Math.max(barH, 1)}" rx="2" fill="${fill}" opacity="${isSel ? 1 : 0.85}" />
        ${
          unknownH > 1
            ? `<rect x="${x}" y="${y}" width="${barW}" height="${unknownH}" rx="2" fill="#d97706" opacity="0.85" />`
            : ''
        }
        ${
          showYearLabel
            ? `<text x="${x + barW / 2}" y="${height - 18}" text-anchor="middle" font-size="10.5" font-weight="${isSel ? '700' : '500'}" fill="${isSel ? '#0f766e' : '#475569'}" font-family="monospace">${s.year}</text>`
            : ''
        }
      </g>
    `;
  });

  return `
    <svg viewBox="0 0 ${width} ${height}" width="100%" height="auto" xmlns="http://www.w3.org/2000/svg">
      ${gridLines.join('')}
      <line x1="${padL}" y1="${padT + innerH}" x2="${width - padR}" y2="${padT + innerH}" stroke="#94a3b8" stroke-width="1" />
      ${bars.join('')}
    </svg>
  `;
}

export function generateStandaloneHtmlReport(params: {
  annualSummaries: AnnualSummary[];
  selectedYear: number;
  categoryBreakdown: CategoryBreakdown[];
  transactions: CategorizedTransaction[];
  excludePayments: boolean;
}): string {
  const { annualSummaries, selectedYear, categoryBreakdown, transactions, excludePayments } = params;
  const activeAll = filterActiveSpending(transactions, excludePayments);
  const yearTx = activeAll.filter((t) => t.year === selectedYear);
  const totalAllYears = annualSummaries.reduce((s, a) => s + a.totalSpend, 0);
  const yearSummary = annualSummaries.find((a) => a.year === selectedYear);
  const yearTotal = yearSummary?.totalSpend ?? 0;
  const monthly = computeMonthlyBreakdown(transactions, selectedYear, excludePayments);

  // Top merchants for selected year
  const merchantMap = new Map<string, { total: number; count: number; category: string }>();
  for (const tx of yearTx) {
    const key = tx.normalizedMerchant || tx.description;
    const prev = merchantMap.get(key) || { total: 0, count: 0, category: tx.category };
    prev.total += tx.amount;
    prev.count += 1;
    merchantMap.set(key, prev);
  }
  const topMerchants = Array.from(merchantMap.entries())
    .map(([name, v]) => ({ name, ...v }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 15);

  const generatedDate = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const yearSpan =
    annualSummaries.length > 0
      ? annualSummaries[0].year === annualSummaries[annualSummaries.length - 1].year
        ? `${annualSummaries[0].year}`
        : `${annualSummaries[0].year}–${annualSummaries[annualSummaries.length - 1].year}`
      : `${selectedYear}`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Spending Explorer Report — ${yearSpan} & ${selectedYear} Analysis</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #f8fafc; margin: 0; padding: 32px 20px; line-height: 1.5; }
  .container { max-width: 1020px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 40px; }
  h1 { font-size: 26px; margin: 0 0 6px; letter-spacing: -0.02em; }
  h2 { font-size: 18px; margin: 32px 0 12px; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px; }
  .meta { color: #64748b; font-size: 13px; margin-bottom: 24px; }
  .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; margin: 20px 0 28px; }
  .kpi { border: 1px solid #e2e8f0; border-radius: 6px; padding: 14px 16px; background: #f8fafc; }
  .kpi-label { font-size: 12px; color: #64748b; margin-bottom: 4px; }
  .kpi-val { font-size: 20px; font-weight: 700; font-family: ui-monospace, SFMono-Regular, monospace; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 10px; }
  th { text-align: left; font-weight: 600; color: #475569; border-bottom: 2px solid #cbd5e1; padding: 8px 10px; }
  td { padding: 8px 10px; border-bottom: 1px solid #e2e8f0; }
  .num { text-align: right; font-family: ui-monospace, SFMono-Regular, monospace; }
  .cat-row { background: #f8fafc; font-weight: 600; }
  .sub-row td:first-child { padding-left: 28px; color: #475569; }
  .unknown { color: #b45309; }
  .legend { display: flex; gap: 20px; font-size: 12px; color: #475569; margin-top: 8px; }
  .swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; vertical-align: middle; }
  @media print { body { background: #fff; padding: 0; } .container { border: none; padding: 0; } }
</style>
</head>
<body>
<div class="container">
  <h1>Credit Card Spending Analysis Report</h1>
  <div class="meta">Archive Span: ${escapeHtml(yearSpan)} · Focus Year: ${selectedYear} · Generated: ${escapeHtml(generatedDate)} · ${excludePayments ? 'Card payments & credits excluded' : 'Includes credits/payments'}</div>

  <div class="kpi-grid">
    <div class="kpi">
      <div class="kpi-label">All-Time Total (${escapeHtml(yearSpan)})</div>
      <div class="kpi-val">${formatCurrency(totalAllYears)}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">${selectedYear} Total Spend</div>
      <div class="kpi-val">${formatCurrency(yearTotal)}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">${selectedYear} Transactions</div>
      <div class="kpi-val">${yearTx.length.toLocaleString()}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">${selectedYear} Unknown / Unknown</div>
      <div class="kpi-val ${yearSummary && yearSummary.unknownSpend > 0 ? 'unknown' : ''}">${formatCurrency(yearSummary?.unknownSpend ?? 0)}</div>
    </div>
  </div>

  <h2>Annual Spending Trend (${escapeHtml(yearSpan)})</h2>
  ${buildAnnualBarSvg(annualSummaries, selectedYear)}
  <div class="legend">
    <span><span class="swatch" style="background:#0f766e"></span>Selected Focus Year (${selectedYear})</span>
    <span><span class="swatch" style="background:#334155"></span>Mapped Spend</span>
    <span><span class="swatch" style="background:#d97706"></span>Unknown / Unknown Portion</span>
  </div>

  <h2>${selectedYear} Spending by Category & Subcategory</h2>
  <table>
    <thead>
      <tr>
        <th>Category / Subcategory</th>
        <th class="num">Transactions</th>
        <th class="num">Share of ${selectedYear}</th>
        <th class="num">Total Spend</th>
      </tr>
    </thead>
    <tbody>
      ${categoryBreakdown
        .map((cat) => {
          const isUnk = cat.category === UNKNOWN_CATEGORY;
          const catRow = `
            <tr class="cat-row ${isUnk ? 'unknown' : ''}">
              <td>${escapeHtml(cat.category)}</td>
              <td class="num">${cat.transactionCount.toLocaleString()}</td>
              <td class="num">${cat.pctOfYear.toFixed(1)}%</td>
              <td class="num">${formatCurrency(cat.totalSpend)}</td>
            </tr>
          `;
          const subRows = cat.subcategories
            .map(
              (sub) => `
              <tr class="sub-row">
                <td>${escapeHtml(sub.subcategory)}</td>
                <td class="num">${sub.transactionCount.toLocaleString()}</td>
                <td class="num">${sub.pctOfYear.toFixed(1)}%</td>
                <td class="num">${formatCurrency(sub.totalSpend)}</td>
              </tr>
            `
            )
            .join('');
          return catRow + subRows;
        })
        .join('')}
    </tbody>
  </table>

  <h2>${selectedYear} Monthly Spending Summary</h2>
  <table>
    <thead>
      <tr>
        <th>Month</th>
        <th class="num">Transactions</th>
        <th class="num">Total Spend</th>
      </tr>
    </thead>
    <tbody>
      ${monthly
        .map(
          (m) => `
        <tr>
          <td>${m.label} ${selectedYear}</td>
          <td class="num">${m.count}</td>
          <td class="num">${formatCurrency(m.totalSpend)}</td>
        </tr>
      `
        )
        .join('')}
    </tbody>
  </table>

  <h2>${selectedYear} Top Merchants</h2>
  <table>
    <thead>
      <tr>
        <th>Merchant</th>
        <th>Category</th>
        <th class="num">Transactions</th>
        <th class="num">Total Spend</th>
      </tr>
    </thead>
    <tbody>
      ${topMerchants
        .map(
          (m) => `
        <tr>
          <td>${escapeHtml(m.name)}</td>
          <td>${escapeHtml(m.category)}</td>
          <td class="num">${m.count}</td>
          <td class="num">${formatCurrency(m.total)}</td>
        </tr>
      `
        )
        .join('')}
    </tbody>
  </table>

  <h2>All Years Summary Table</h2>
  <table>
    <thead>
      <tr>
        <th>Year</th>
        <th class="num">Transactions</th>
        <th class="num">Mapped Spend</th>
        <th class="num">Unknown Spend</th>
        <th class="num">YoY Change</th>
        <th class="num">Total Spend</th>
      </tr>
    </thead>
    <tbody>
      ${annualSummaries
        .map(
          (a) => `
        <tr class="${a.year === selectedYear ? 'cat-row' : ''}">
          <td>${a.year}</td>
          <td class="num">${a.transactionCount.toLocaleString()}</td>
          <td class="num">${formatCurrency(a.mappedSpend)}</td>
          <td class="num ${a.unknownSpend > 0 ? 'unknown' : ''}">${formatCurrency(a.unknownSpend)}</td>
          <td class="num">${a.yoyDeltaPct === null ? '—' : `${a.yoyDeltaPct >= 0 ? '+' : ''}${a.yoyDeltaPct.toFixed(1)}%`}</td>
          <td class="num">${formatCurrency(a.totalSpend)}</td>
        </tr>
      `
        )
        .join('')}
    </tbody>
  </table>
</div>
</body>
</html>`;
}

export function generateMarkdownReport(params: {
  annualSummaries: AnnualSummary[];
  selectedYear: number;
  categoryBreakdown: CategoryBreakdown[];
}): string {
  const { annualSummaries, selectedYear, categoryBreakdown } = params;
  const yearSummary = annualSummaries.find((a) => a.year === selectedYear);
  const lines: string[] = [];

  lines.push(`# Credit Card Spending Analysis Report`);
  lines.push(`Generated: ${new Date().toISOString().slice(0, 10)}`);
  lines.push(``);
  lines.push(`## Annual Spending Overview`);
  lines.push(`| Year | Transactions | Mapped | Unknown | YoY | Total |`);
  lines.push(`| --- | ---: | ---: | ---: | ---: | ---: |`);
  for (const a of annualSummaries) {
    const yoy = a.yoyDeltaPct === null ? '—' : `${a.yoyDeltaPct >= 0 ? '+' : ''}${a.yoyDeltaPct.toFixed(1)}%`;
    lines.push(
      `| ${a.year} | ${a.transactionCount} | ${formatCurrency(a.mappedSpend)} | ${formatCurrency(a.unknownSpend)} | ${yoy} | ${formatCurrency(a.totalSpend)} |`
    );
  }

  lines.push(``);
  lines.push(`## ${selectedYear} Category & Subcategory Breakdown`);
  lines.push(`Total ${selectedYear} Spend: **${formatCurrency(yearSummary?.totalSpend ?? 0)}**`);
  lines.push(``);
  lines.push(`| Category | Subcategory | Transactions | % of Year | Total |`);
  lines.push(`| --- | --- | ---: | ---: | ---: |`);
  for (const cat of categoryBreakdown) {
    lines.push(
      `| **${cat.category}** | *(Category Total)* | ${cat.transactionCount} | ${cat.pctOfYear.toFixed(1)}% | **${formatCurrency(cat.totalSpend)}** |`
    );
    for (const sub of cat.subcategories) {
      lines.push(
        `| ${cat.category} | ${sub.subcategory} | ${sub.transactionCount} | ${sub.pctOfYear.toFixed(1)}% | ${formatCurrency(sub.totalSpend)} |`
      );
    }
  }

  return lines.join('\n');
}

export function generateCsvExport(transactions: CategorizedTransaction[]): string {
  const header = [
    'Date',
    'Year',
    'Month',
    'Card',
    'AccountName',
    'AccountNumber',
    'Payee',
    'NormalizedPayee',
    'Amount',
    'Category',
    'Subcategory',
    'AliasSource',
    'MappingSource',
    'IsPaymentOrCredit',
    'SourceFile',
    'SourcePath',
  ].join(',');

  const esc = (v: string | number | boolean) => {
    const s = String(v ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const sorted = [...transactions].sort(
    (a, b) => b.date.localeCompare(a.date) || b.amount - a.amount
  );

  const rows = sorted.map((t) =>
    [
      esc(t.date),
      t.year,
      t.month,
      esc(t.cardName),
      esc(t.accountName || ''),
      esc(t.accountNumber || ''),
      esc(t.description),
      esc(t.normalizedMerchant),
      t.amount.toFixed(2),
      esc(t.category),
      esc(t.subcategory),
      esc(t.aliasSource),
      esc(t.mappingSource),
      t.isPaymentOrCredit ? 'true' : 'false',
      esc(t.sourceFile),
      esc(t.sourcePath),
    ].join(',')
  );

  return [header, ...rows].join('\n');
}
