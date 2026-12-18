// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Person } from '../types';
import PersonPasswordReset from './PersonPasswordReset';

const mocks = vi.hoisted(() => ({ request: vi.fn(), confirm: vi.fn() }));
vi.mock('../data/api', () => ({ request: mocks.request }));
vi.mock('./ConfirmationDialog', () => ({ useConfirmation: () => mocks.confirm }));

const person: Person = {
  id: 'employee-1',
  membershipId: 'membership-1',
  name: 'Test Employee',
  email: 'test@example.invalid',
  employeeId: 'EMP-001',
  title: 'Engineer',
  role: 'member',
  departmentId: 'dept-1',
  managerId: '',
  active: true,
  capacityHours: 40,
  avatar: '',
  membershipVersion: 1,
  memberAccessEpoch: 1,
  companyPermissionEpoch: 1,
};

beforeEach(() => {
  mocks.request.mockReset();
  mocks.confirm.mockReset();
  mocks.request.mockImplementation((path: string) =>
    Promise.resolve(
      path === '/auth/password-reset' ? { available: true } : { message: 'Reset link queued.' },
    ),
  );
  mocks.confirm.mockResolvedValue(true);
});
afterEach(cleanup);

it('confirms the employee email and queues the account-scoped reset link', async () => {
  render(<PersonPasswordReset person={person} companyId="company-1" />);
  const button = screen.getByRole('button', { name: 'Send reset link' }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  await screen.findByText('Reset link queued.');
  expect(mocks.confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      description: expect.stringContaining(person.email),
      confirmLabel: 'Send reset link',
    }),
  );
  expect(mocks.request).toHaveBeenCalledWith(
    '/companies/company-1/people/employee-1/password-reset',
    { method: 'POST', body: {} },
  );
  expect(screen.getByRole('button', { name: 'Send another link' })).toBeTruthy();
});

it('does not issue a reset when confirmation is cancelled', async () => {
  mocks.confirm.mockResolvedValue(false);
  render(<PersonPasswordReset person={person} companyId="company-1" />);
  const button = screen.getByRole('button', { name: 'Send reset link' }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalled());
  await waitFor(() => expect(button.disabled).toBe(false));
  expect(mocks.request).toHaveBeenCalledTimes(1);
});

it('shows an unavailable state and disables sending when mail is unconfigured', async () => {
  mocks.request.mockResolvedValue({ available: false });
  render(<PersonPasswordReset person={person} companyId="company-1" />);
  await screen.findByText('Email delivery is required to send a reset link.');
  expect(
    (screen.getByRole('button', { name: 'Send reset link' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(mocks.confirm).not.toHaveBeenCalled();
});
