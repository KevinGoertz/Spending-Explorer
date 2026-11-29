import { CategoryConfig, MappingConfig } from '../types/finance';

/**
 * Generates a self-contained Node.js script (scan-statements.mjs) and
 * Windows PowerShell wrapper (Analyze-Statements.ps1) that scan a
 * Windows shared network drive (e.g. \\FILESERVER\Finance\Statements or Z:\Statements),
 * match PDF files inside directories containing configured card names
 * (e.g. VISA, Mastercard, American Express, plus any future additions),
 * extract transactions, apply categories.config.json & mapping-rules.json
 * (defaulting unmapped to Unknown), and output extracted-statements.json.
 */
export function generateWindowsNodeScannerScript(params: {
  windowsRootPath: string;
  includePattern: string;
  excludePattern: string;
  directoryKeywords: string[];
  requireDirectoryMatch: boolean;
  focusYear: number;
}): string {
  const escapedRoot = params.windowsRootPath.replace(/\\/g, '\\\\');
  return `#!/usr/bin/env node
/**
 * Spending Explorer Windows Network Drive PDF Statement Scanner
 * Target Root: ${params.windowsRootPath}
 *
 * Setup (once on Windows with Node.js 18+):
 *   npm install pdfjs-dist
 *
 * Usage on Windows:
 *   1. Keep scanner.config.json, categories.config.json, and mapping-rules.json
 *      in the same folder as this script (edit scanner.config.json anytime to add new card directories).
 *   2. Run: node scan-statements.mjs --root "${escapedRoot}"
 *   3. Output: extracted-statements.json (import into Spending Explorer or inspect directly)
 */

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const getArg = (flag, fallback) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
};

function loadJsonIfExists(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

const scannerConfig = loadJsonIfExists('./scanner.config.json', {
  includePatterns: ${JSON.stringify(params.includePattern)},
  excludePatterns: ${JSON.stringify(params.excludePattern)},
  directoryKeywords: ${JSON.stringify(params.directoryKeywords)},
  requireDirectoryMatch: ${JSON.stringify(params.requireDirectoryMatch)},
});

const ROOT_DIR = getArg('--root', ${JSON.stringify(params.windowsRootPath)});
const INCLUDE_PATTERNS = String(getArg('--include', scannerConfig.includePatterns || '**/*.pdf'))
  .split(/[,;]+/)
  .map((s) => s.trim())
  .filter(Boolean);
const EXCLUDE_PATTERNS = String(getArg('--exclude', scannerConfig.excludePatterns || ''))
  .split(/[,;]+/)
  .map((s) => s.trim())
  .filter(Boolean);
const DIRECTORY_KEYWORDS = Array.isArray(scannerConfig.directoryKeywords)
  ? scannerConfig.directoryKeywords.map((k) => String(k).trim()).filter(Boolean)
  : [];
const REQUIRE_DIR_MATCH = Boolean(scannerConfig.requireDirectoryMatch);

function globToRegex(pat) {
  const norm = pat.replace(/\\\\/g, '/').trim();
  if (norm.toLowerCase().startsWith('regex:')) {
    return new RegExp(norm.slice(6).trim(), 'i');
  }
  let rx = '';
  for (let i = 0; i < norm.length; i++) {
    const c = norm[i];
    if (c === '*' && norm[i + 1] === '*') {
      rx += norm[i + 2] === '/' ? '(?:.*/)?' : '.*';
      if (norm[i + 2] === '/') i += 2;
      else i += 1;
    } else if (c === '*') {
      rx += '[^/]*';
    } else if (c === '?') {
      rx += '[^/]';
    } else if ('.+^\${}()|[]\\\\'.includes(c)) {
      rx += '\\\\' + c;
    } else {
      rx += c;
    }
  }
  return new RegExp(norm.includes('/') ? '^' + rx + '$' : '(?:^|/)' + rx + '$', 'i');
}

function matchesAny(relPath, patterns) {
  const norm = relPath.replace(/\\\\/g, '/');
  return patterns.some((p) => globToRegex(p).test(norm));
}

function findMatchedDirKeyword(relPath) {
  const parts = relPath.replace(/\\\\/g, '/').split('/');
  const dirOnly = parts.length > 1 ? parts.slice(0, -1).join('/').toUpperCase() : '';
  for (const kw of DIRECTORY_KEYWORDS) {
    if (dirOnly.includes(kw.toUpperCase())) return kw;
  }
  return null;
}

function walkDir(dir, baseDir = dir, results = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    console.warn('Cannot read directory:', dir, err.message);
    return results;
  }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkDir(fullPath, baseDir, results);
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, fullPath).replace(/\\\\/g, '/');
      if (EXCLUDE_PATTERNS.length > 0 && matchesAny(rel, EXCLUDE_PATTERNS)) continue;
      const matchedDir = findMatchedDirKeyword(rel);
      if (REQUIRE_DIR_MATCH && DIRECTORY_KEYWORDS.length > 0 && !matchedDir) continue;
      if (INCLUDE_PATTERNS.length === 0 || matchesAny(rel, INCLUDE_PATTERNS)) {
        results.push({ fullPath, relPath: rel, name: entry.name, cardName: matchedDir || 'Credit Card' });
      }
    }
  }
  return results;
}

function parseAmount(raw) {
  let s = String(raw || '').trim();
  let neg = false;
  if (s.startsWith('(') && s.endsWith(')')) { neg = true; s = s.slice(1, -1); }
  if (/cr$/i.test(s)) { neg = true; s = s.slice(0, -2); }
  if (s.endsWith('-')) { neg = true; s = s.slice(0, -1); }
  s = s.replace(/[$,\\s]/g, '');
  const val = Number(s);
  return Number.isNaN(val) ? null : (neg ? -Math.abs(val) : val);
}

function parseDate(raw, fallbackYear, closingMonth) {
  const s = raw.trim();
  let m = s.match(/^(\\d{1,2})\\/(\\d{1,2})(?:\\/(\\d{2,4}))?$/);
  if (m) {
    const month = Number(m[1]);
    const day = Number(m[2]);
    let year = m[3] ? Number(m[3]) : fallbackYear;
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    if (!m[3] && closingMonth && closingMonth <= 2 && month >= 11) year -= 1;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { iso: \`\${year}-\${String(month).padStart(2, '0')}-\${String(day).padStart(2, '0')}\`, year, month };
    }
  }
  const months = { JAN:1,FEB:2,MAR:3,APR:4,MAY:5,JUN:6,JUL:7,AUG:8,SEP:9,SEPT:9,OCT:10,NOV:11,DEC:12 };
  m = s.match(/^([A-Za-z]{3,5})\\s+(\\d{1,2})(?:,?\\s*(\\d{2,4}))?$/);
  if (m) {
    const month = months[m[1].toUpperCase()];
    const day = Number(m[2]);
    let year = m[3] ? Number(m[3]) : fallbackYear;
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    if (!m[3] && closingMonth && closingMonth <= 2 && month >= 11) year -= 1;
    if (month && year) {
      return { iso: \`\${year}-\${String(month).padStart(2, '0')}-\${String(day).padStart(2, '0')}\`, year, month };
    }
  }
  return null;
}

async function extractPdf(fileInfo, pdfjsLib) {
  const data = new Uint8Array(fs.readFileSync(fileInfo.fullPath));
  const pdf = await pdfjsLib.getDocument({ data }).promise;
  const allLines = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const buckets = [];
    for (const item of content.items) {
      if (!item.str || !item.str.trim()) continue;
      const x = item.transform[4];
      const y = item.transform[5];
      let b = buckets.find((row) => Math.abs(row.y - y) <= 2.5);
      if (!b) { b = { y, items: [] }; buckets.push(b); }
      b.items.push({ x, str: item.str });
    }
    buckets.sort((a, b) => b.y - a.y);
    for (const b of buckets) {
      b.items.sort((a, b) => a.x - b.x);
      const line = b.items.map((i) => i.str.trim()).filter(Boolean).join(' ').replace(/\\s+/g, ' ').trim();
      if (line) allLines.push(line);
    }
  }

  const header = allLines.slice(0, 60).join('\\n');
  let inferredYear, closingMonth;
  const cm = header.match(/(?:Closing Date|Statement Date|Payment Due Date|Billing Period)[^\\d]*(\\d{1,2})[/-](\\d{1,2})[/-](\\d{2,4})/i);
  if (cm) {
    closingMonth = Number(cm[1]);
    inferredYear = Number(cm[3]);
    if (inferredYear < 100) inferredYear += inferredYear >= 70 ? 1900 : 2000;
  }
  if (!inferredYear) {
    const ym = (fileInfo.relPath + '/' + fileInfo.name).match(/\\b(199\\d|20[0-3]\\d)\\b/) || header.match(/\\b(199\\d|20[0-3]\\d)\\b/);
    inferredYear = ym ? Number(ym[1]) : new Date().getFullYear();
  }

  const txRx = /^(\\d{1,2}\\/\\d{1,2}(?:\\/\\d{2,4})?|[A-Za-z]{3}\\s+\\d{1,2}(?:,?\\s*\\d{2,4})?)\\*?\\s+(?:(\\d{1,2}\\/\\d{1,2}(?:\\/\\d{2,4})?)\\*?\\s+)?(.+?)\\s+(-?\\$?\\d{1,3}(?:,\\d{3})*\\.\\d{2}(?:-|\\s*CR)?|\\(\\$?\\d{1,3}(?:,\\d{3})*\\.\\d{2}\\))$/i;
  const txs = [];
  let inPayments = false;
  allLines.forEach((line, idx) => {
    const up = line.toUpperCase();
    if (up.includes('PAYMENTS AND OTHER CREDITS') || up.includes('PAYMENTS & CREDITS') || up === 'PAYMENTS') { inPayments = true; return; }
    if (up.includes('PURCHASES') || up.includes('NEW CHARGES')) { inPayments = false; return; }
    if (/^(TOTAL|SUBTOTAL|PREVIOUS BALANCE|NEW BALANCE|MINIMUM PAYMENT)/i.test(up)) return;
    const m = line.match(txRx);
    if (!m) return;
    const d = parseDate(m[1], inferredYear, closingMonth);
    const amt = parseAmount(m[4]);
    if (!d || amt === null || amt === 0) return;
    const desc = m[3].trim();
    txs.push({
      id: \`win_\${d.iso}_\${idx}_\${Math.round(amt * 100)}\`,
      date: d.iso,
      year: d.year,
      month: d.month,
      description: desc,
      normalizedMerchant: desc.toUpperCase().replace(/#\\s*\\d+/g, '').replace(/\\s+/g, ' ').trim(),
      amount: amt,
      isPaymentOrCredit: inPayments || /PAYMENT|AUTOPAY/i.test(desc) || amt < 0,
      cardName: fileInfo.cardName,
      sourceFile: fileInfo.name,
      sourcePath: fileInfo.relPath,
    });
  });
  return txs;
}

async function main() {
  console.log('Scanning:', ROOT_DIR);
  console.log('Directory keywords:', DIRECTORY_KEYWORDS.join(', ') || '(any)');
  const files = walkDir(ROOT_DIR);
  console.log(\`Matched \${files.length} PDF statement files.\`);

  let pdfjsLib;
  try {
    pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  } catch {
    console.error('pdfjs-dist is required for PDF extraction. Run: npm install pdfjs-dist');
    process.exit(1);
  }

  const mappingConfig = loadJsonIfExists('./mapping-rules.json', { version: 1, rules: [] });
  const rules = (mappingConfig.rules || []).sort((a, b) => a.priority - b.priority);

  const transactions = [];
  for (const f of files) {
    if (f.name.toLowerCase().endsWith('.pdf')) {
      try {
        const extracted = await extractPdf(f, pdfjsLib);
        console.log(\`  \${f.relPath} [\${f.cardName}] -> \${extracted.length} transactions\`);
        transactions.push(...extracted);
      } catch (err) {
        console.warn(\`  Failed \${f.relPath}:\`, err.message);
      }
    }
  }

  const categorized = transactions.map((tx) => {
    for (const r of rules) {
      const pat = (r.pattern || '').toUpperCase();
      const target = tx.description.toUpperCase();
      const matched =
        r.matchType === 'exact' ? target === pat :
        r.matchType === 'startsWith' ? target.startsWith(pat) :
        target.includes(pat);
      if (matched) {
        return { ...tx, category: r.category, subcategory: r.subcategory };
      }
    }
    return { ...tx, category: 'Unknown', subcategory: 'Unknown' };
  });

  fs.writeFileSync(
    './extracted-statements.json',
    JSON.stringify({ exportedAt: new Date().toISOString(), transactions: categorized }, null, 2)
  );
  console.log(\`Wrote \${categorized.length} transactions to ./extracted-statements.json\`);

  const focusYear = Number(getArg('--year', '${params.focusYear}'));
  const active = categorized.filter((t) => !t.isPaymentOrCredit);
  const byYear = new Map();
  for (const t of active) {
    byYear.set(t.year, (byYear.get(t.year) || 0) + t.amount);
  }
  const years = Array.from(byYear.keys()).sort((a, b) => a - b);
  if (years.length > 0) {
    const resolvedYear = byYear.has(focusYear) ? focusYear : years[years.length - 1];
    const maxSpend = Math.max(...years.map((y) => byYear.get(y) || 0), 1);
    const W = 900, H = 260, pL = 70, pR = 20, pT = 24, pB = 40;
    const iW = W - pL - pR, iH = H - pT - pB;
    const slot = iW / years.length, bW = Math.max(8, Math.min(34, slot * 0.68));
    const barsSvg = years.map((y, idx) => {
      const val = byYear.get(y) || 0;
      const bH = (val / maxSpend) * iH;
      const x = pL + idx * slot + (slot - bW) / 2;
      const top = pT + iH - bH;
      const sel = y === resolvedYear;
      return \`<rect x="\${x}" y="\${top}" width="\${bW}" height="\${Math.max(bH, 1)}" fill="\${sel ? '#0f766e' : '#334155'}" /><text x="\${x + bW / 2}" y="\${H - 16}" text-anchor="middle" font-size="10" font-family="monospace" fill="\${sel ? '#0f766e' : '#475569'}">\${y}</text>\`;
    }).join('');

    const yearTxs = active.filter((t) => t.year === resolvedYear);
    const yearTotal = yearTxs.reduce((s, t) => s + t.amount, 0);
    const catMap = new Map();
    for (const t of yearTxs) {
      if (!catMap.has(t.category)) catMap.set(t.category, { total: 0, count: 0, subs: new Map() });
      const c = catMap.get(t.category);
      c.total += t.amount; c.count++;
      if (!c.subs.has(t.subcategory)) c.subs.set(t.subcategory, { total: 0, count: 0 });
      const s = c.subs.get(t.subcategory);
      s.total += t.amount; s.count++;
    }
    const fmt = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const rowsHtml = Array.from(catMap.entries()).sort((a, b) => b[1].total - a[1].total).map(([cat, c]) => {
      const subRows = Array.from(c.subs.entries()).sort((a, b) => b[1].total - a[1].total).map(([sub, s]) =>
        \`<tr><td style="padding-left:26px;color:#475569">\${sub}</td><td style="text-align:right;font-family:monospace">\${s.count}</td><td style="text-align:right;font-family:monospace">\${fmt(s.total)}</td></tr>\`
      ).join('');
      return \`<tr style="background:#f8fafc;font-weight:600"><td>\${cat}</td><td style="text-align:right;font-family:monospace">\${c.count}</td><td style="text-align:right;font-family:monospace">\${fmt(c.total)}</td></tr>\${subRows}\`;
    }).join('');

    const reportHtml = \`<!doctype html><html><head><meta charset="utf-8"><title>Spending Report \${resolvedYear}</title><style>body{font-family:system-ui,sans-serif;max-width:980px;margin:32px auto;padding:0 20px;color:#0f172a}table{width:100%;border-collapse:collapse;font-size:13px}th,td{padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:left}</style></head><body><h1>Local Spending Analysis Report (\${years[0]}–\${years[years.length - 1]})</h1><p>Focus Year: <strong>\${resolvedYear}</strong> · Total \${resolvedYear} Spend: <strong>\${fmt(yearTotal)}</strong></p><h2>Annual Spending</h2><svg viewBox="0 0 \${W} \${H}" width="100%">\${barsSvg}</svg><h2>\${resolvedYear} Category & Subcategory Breakdown</h2><table><thead><tr><th>Category / Subcategory</th><th style="text-align:right">Count</th><th style="text-align:right">Total</th></tr></thead><tbody>\${rowsHtml}</tbody></table></body></html>\`;
    const reportPath = \`./spending-report-\${resolvedYear}.html\`;
    fs.writeFileSync(reportPath, reportHtml);
    console.log(\`Wrote standalone HTML report to \${reportPath}\`);
  }
}

main();
`;
}

export function generatePowerShellLauncher(params: {
  windowsRootPath: string;
  includePattern: string;
  excludePattern: string;
  directoryKeywords: string[];
  requireDirectoryMatch: boolean;
  focusYear: number;
  categoryConfig: CategoryConfig;
  mappingConfig: MappingConfig;
}): string {
  const escapedDirs = params.directoryKeywords
    .map((d) => `"${d.replace(/"/g, '')}"`)
    .join(', ');

  return `# Spending Explorer Windows Shared Drive PDF Statement Scanner
# Target Network Path: ${params.windowsRootPath}
#
# Run in PowerShell:
#   .\\Analyze-Statements.ps1

$ErrorActionPreference = "Stop"

$RootPath = "${params.windowsRootPath}"
$FocusYear = ${params.focusYear}
$DirectoryKeywords = @(${escapedDirs})
$RequireDirMatch = $${params.requireDirectoryMatch ? 'true' : 'false'}

Write-Host "Discovering PDF statements under $RootPath ..."
if ($RequireDirMatch -and $DirectoryKeywords.Count -gt 0) {
    Write-Host "Filtering to directories containing: $($DirectoryKeywords -join ', ')"
}

$AllPdfs = Get-ChildItem -Path $RootPath -Filter "*.pdf" -Recurse -File -ErrorAction SilentlyContinue

$Matched = $AllPdfs | Where-Object {
    if (-not $RequireDirMatch -or $DirectoryKeywords.Count -eq 0) { return $true }
    $dirPath = $_.DirectoryName
    foreach ($kw in $DirectoryKeywords) {
        if ($dirPath -like "*$kw*") { return $true }
    }
    return $false
}

Write-Host "Found $($Matched.Count) matching PDF statement files."
$Matched | Select-Object FullName, DirectoryName, Length, LastWriteTime | Export-Csv -NoTypeInformation -Path ".\\matched-statements-manifest.csv"
Write-Host "Saved file manifest to .\\matched-statements-manifest.csv"

if (Get-Command node -ErrorAction SilentlyContinue) {
    Write-Host "Running Node.js PDF extractor (scan-statements.mjs)..."
    node .\\scan-statements.mjs --root "$RootPath" --year $FocusYear
} else {
    Write-Warning "Node.js not found. Install Node.js LTS or run Spending Explorer locally."
}
`;
}
