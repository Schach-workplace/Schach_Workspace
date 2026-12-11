// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BudgetForm } from './FinanceForms';
import type { Budget } from '../types';

const store = vi.hoisted(() => ({
  data: {
    company: { currency: 'INR', fiscalYearStartMonth: 4 },
    departments: [{ id: 'engineering', name: 'QA Engineering' }],
    budgets: [] as Budget[],
  },
  mutate: vi.fn(),
  saving: false,
}));

vi.mock('../store', () => ({ useWorkspace: () => store }));

beforeEach(() => {
  store.data.budgets = [];
  store.mutate.mockReset().mockResolvedValue({ ok: true, id: 'budget' });
});
afterEach(cleanup);

it('sends only budget creation fields when setting a department budget', async () => {
  render(<BudgetForm year={2026} onClose={() => {}} />);
  fireEvent.change(screen.getByLabelText('Budget name'), { target: { value: ' QA budget ' } });
  fireEvent.change(screen.getByLabelText(/^Budget amount/), { target: { value: '20000' } });
  fireEvent.change(screen.getByLabelText('Budget notes'), { target: { value: 'Test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create budget' }));

  await waitFor(() =>
    expect(store.mutate).toHaveBeenCalledWith(
      '/budgets',
      {
        departmentId: 'engineering',
        name: 'QA budget',
        amountMinor: 2000000,
        startDate: '2026-04-01',
        endDate: '2027-03-31',
        status: 'active',
        notes: 'Test',
      },
      'POST',
    ),
  );
});

it('sends the revision reason and version when changing an active budget amount', async () => {
  const item: Budget = {
    id: 'budget',
    companyId: 'company',
    departmentId: 'engineering',
    name: 'QA budget',
    amountMinor: 2000000,
    startDate: '2026-04-01',
    endDate: '2027-03-31',
    status: 'active',
    notes: '',
    currency: 'INR',
    createdBy: 'founder',
    createdAt: '2026-12-11T00:00:00Z',
    updatedAt: '2026-12-11T00:00:00Z',
    version: 3,
  };
  store.data.budgets = [item];
  render(<BudgetForm item={item} year={2026} onClose={() => {}} />);
  fireEvent.change(screen.getByLabelText(/^Budget amount/), { target: { value: '21000' } });
  fireEvent.change(screen.getByLabelText(/^Reason for budget change/), {
    target: { value: 'Additional test allocation' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save budget' }));

  await waitFor(() =>
    expect(store.mutate).toHaveBeenCalledWith(
      '/budgets/budget',
      expect.objectContaining({
        amountMinor: 2100000,
        reason: 'Additional test allocation',
        version: 3,
      }),
      'PATCH',
    ),
  );
});
