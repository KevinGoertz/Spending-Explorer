import { describe, expect, it } from 'vitest';
import { AnnualSummary, CategorizedTransaction, CategoryBreakdown } from '../types/finance';
import {
  generateCsvExport,
  generateMarkdownReport,
  generateStandaloneHtmlReport,
} from './reportGenerator';

const SAMPLE_TXS: CategorizedTransaction[] = [
  {
    id: 'tx-1',
    date: '2025-03-10',
    year: 2025,
    month: 3,
    description: 'CAFE <SPECIAL> & CO',
    amount: 24.5,
    isPaymentOrCredit: false,
    cardName: 'VISA',
    accountName: 'Sapphire Visa',
    accountNumber: 'XXXX 1234',
    sourceFile: 'visa.pdf',
    sourcePath: 'VISA/2025/visa.pdf',
    category: 'Food & Dining',
    subcategory: 'Coffee & Bakery',
    mappingSource: 'manual',
    isOverridden: true,
    matchedPattern: 'CAFE',
  },
];

const SUMMARIES: AnnualSummary[] = [
  {
    year: 2025,
    totalSpend: 24.5,
    transactionCount: 1,
    unknownSpend: 0,
    unknownCount: 0,
    mappedSpend: 24.5,
    mappedCount: 1,
    yoyDeltaPct: null,
  },
];

const BREAKDOWN: CategoryBreakdown[] = [
  {
    category: 'Food & Dining',
    totalSpend: 24.5,
    transactionCount: 1,
    pctOfYear: 100,
    subcategories: [
      {
        subcategory: 'Coffee & Bakery',
        totalSpend: 24.5,
        transactionCount: 1,
        pctOfCategory: 100,
        pctOfYear: 100,
      },
    ],
  },
];

describe('reportGenerator', () => {
  it('generates CSV export with Overridden and IsPaymentOrCredit columns', () => {
    const csv = generateCsvExport(SAMPLE_TXS);
    const lines = csv.split('\n');
    expect(lines[0]).toContain('Overridden,MatchedPattern,IsPaymentOrCredit');
    expect(lines[1]).toContain('2025-03-10,2025,3,VISA,Sapphire Visa,XXXX 1234,CAFE <SPECIAL> & CO,24.50');
    expect(lines[1]).toContain(',true,CAFE,false,');
  });

  it('generates Markdown report with annual table and category totals', () => {
    const md = generateMarkdownReport({
      annualSummaries: SUMMARIES,
      selectedYear: 2025,
      categoryBreakdown: BREAKDOWN,
    });
    expect(md).toContain('# Credit Card Spending Analysis Report');
    expect(md).toContain('| 2025 | 1 | $25 | $0 | — | $25 |');
    expect(md).toContain('| **Food & Dining** | *(Category Total)* | 1 | 100.0% | **$25** |');
  });

  it('generates standalone HTML report with escaped merchant text and SVG chart', () => {
    const html = generateStandaloneHtmlReport({
      annualSummaries: SUMMARIES,
      selectedYear: 2025,
      categoryBreakdown: BREAKDOWN,
      transactions: SAMPLE_TXS.map((t) => ({ ...t, matchedPattern: undefined })),
      excludePayments: true,
    });
    expect(html).toContain('<svg ');
    expect(html).toContain('CAFE &lt;SPECIAL&gt; &amp; CO');
    expect(html).not.toContain('CAFE <SPECIAL> & CO');
  });
});
