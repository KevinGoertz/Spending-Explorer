import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MonthlyCategorySeries } from '../types/finance';
import { CategoryTrendChart } from './CategoryTrendChart';

const SAMPLE_SERIES: MonthlyCategorySeries = {
  months: [
    {
      key: '2024-12',
      year: 2024,
      month: 12,
      label: 'Dec 2024',
      shortLabel: "Dec '24",
      totalSpend: 300,
      byCategory: { 'Food & Dining': 200, Transportation: 100 },
    },
    {
      key: '2025-01',
      year: 2025,
      month: 1,
      label: 'Jan 2025',
      shortLabel: "Jan '25",
      totalSpend: 500,
      byCategory: { 'Food & Dining': 350, Transportation: 150 },
    },
  ],
  categories: [
    { category: 'Food & Dining', totalSpend: 550, monthlyAverage: 275 },
    { category: 'Transportation', totalSpend: 250, monthlyAverage: 125 },
  ],
};

describe('CategoryTrendChart', () => {
  it('switches between Yearly and Monthly stacked bar views', () => {
    render(<CategoryTrendChart series={SAMPLE_SERIES} selectedYear={2025} />);

    expect(
      screen.getByRole('heading', { name: /Annual Spending by Category/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: /Yearly spending by category stacked bar chart/i })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Monthly' }));

    expect(
      screen.getByRole('heading', { name: /Monthly Spending by Category/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: /Monthly spending by category stacked bar chart/i })
    ).toBeInTheDocument();
  });

  it('toggles categories via legend and shows empty state when all categories are hidden', () => {
    render(<CategoryTrendChart series={SAMPLE_SERIES} selectedYear={2025} />);

    const foodBtn = screen.getByRole('button', { name: /Food & Dining/i });
    expect(foodBtn).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(foodBtn);
    expect(foodBtn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText(/1 of 2 included/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Hide All' }));
    expect(
      screen.getByText(/All categories are excluded from the chart/i)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show All Categories' }));
    expect(screen.getByText(/2 of 2 included/i)).toBeInTheDocument();
  });

  it('calls onInspectPeriod when clicking the inspect button', () => {
    const onInspectPeriod = vi.fn();
    render(
      <CategoryTrendChart
        series={SAMPLE_SERIES}
        selectedYear={2025}
        onInspectPeriod={onInspectPeriod}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Inspect 2025 Transactions/i }));
    expect(onInspectPeriod).toHaveBeenCalledWith(2025, null);
  });
});
