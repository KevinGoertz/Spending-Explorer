import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AnnualSummary, CategorizedTransaction, CategoryConfig } from '../types/finance';
import { YearBreakdownView } from './YearBreakdownView';

const CATEGORY_CONFIG: CategoryConfig = {
  version: 1,
  updatedAt: '2026-01-01T00:00:00.000Z',
  categories: [
    {
      id: 'food',
      name: 'Food & Dining',
      subcategories: ['Groceries & Supermarkets'],
    },
  ],
};

const SUMMARIES: AnnualSummary[] = [
  {
    year: 2025,
    totalSpend: 130,
    transactionCount: 2,
    unknownSpend: 0,
    unknownCount: 0,
    mappedSpend: 130,
    mappedCount: 2,
    yoyDeltaPct: null,
  },
];

const TRANSACTIONS: CategorizedTransaction[] = [
  {
    id: 'tx-jan',
    date: '2025-01-12',
    year: 2025,
    month: 1,
    description: 'TRADER JOES #142',
    amount: 80,
    isPaymentOrCredit: false,
    cardName: 'VISA',
    sourceFile: 'visa.csv',
    sourcePath: 'VISA/2025/visa.csv',
    category: 'Food & Dining',
    subcategory: 'Groceries & Supermarkets',
    mappingSource: 'rule',
    isOverridden: false,
    matchedPattern: 'TRADER JOE',
  },
  {
    id: 'tx-feb',
    date: '2025-02-04',
    year: 2025,
    month: 2,
    description: 'WHOLE FOODS MKT',
    amount: 50,
    isPaymentOrCredit: false,
    cardName: 'VISA',
    sourceFile: 'visa.csv',
    sourcePath: 'VISA/2025/visa.csv',
    category: 'Food & Dining',
    subcategory: 'Groceries & Supermarkets',
    mappingSource: 'rule',
    isOverridden: false,
    matchedPattern: 'WHOLE FOODS',
  },
];

describe('YearBreakdownView', () => {
  it('expands subcategory rows to show individual transactions and filters tree by month', () => {
    const onInspectTransactions = vi.fn();

    render(
      <YearBreakdownView
        selectedYear={2025}
        onSelectYear={vi.fn()}
        annualSummaries={SUMMARIES}
        transactions={TRANSACTIONS}
        categoryConfig={CATEGORY_CONFIG}
        excludePayments={true}
        onNavigateToMapping={vi.fn()}
        onInspectTransactions={onInspectTransactions}
      />
    );

    // Individual transactions are hidden until subcategory is expanded
    expect(screen.queryByText('TRADER JOES #142')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Groceries & Supermarkets'));

    expect(screen.getByText('TRADER JOES #142')).toBeInTheDocument();
    expect(screen.getByText('WHOLE FOODS MKT')).toBeInTheDocument();

    // Filter the category/subcategory tree card to January only
    const treeMonthSelect = screen.getByLabelText('Month', { selector: '#tree-month-filter' });
    fireEvent.change(treeMonthSelect, { target: { value: '1' } });

    expect(screen.getByText('TRADER JOES #142')).toBeInTheDocument();
    expect(screen.queryByText('WHOLE FOODS MKT')).not.toBeInTheDocument();

    // Clicking an expanded transaction opens Transactions filtered to it
    fireEvent.click(screen.getByText('TRADER JOES #142'));
    expect(onInspectTransactions).toHaveBeenCalledWith(
      expect.objectContaining({
        year: 2025,
        month: 1,
        category: 'Food & Dining',
        subcategory: 'Groceries & Supermarkets',
        search: 'TRADER JOES #142',
      })
    );
  });
});
