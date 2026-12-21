// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../data/api';
import AccountEmailSettings from './AccountEmailSettings';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  refreshSession: vi.fn(),
  refresh: vi.fn(),
  notify: vi.fn(),
}));
vi.mock('../data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/api')>()),
  request: mocks.request,
}));
vi.mock('../store', () => ({
  useWorkspace: () => ({
    mode: 'api',
    companyId: 'karotrip-company',
    session: { user: { id: 'employee-1' } },
    refreshSession: mocks.refreshSession,
    refresh: mocks.refresh,
    notify: mocks.notify,
  }),
}));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.refreshSession.mockResolvedValue({ user: { email: 'updated@example.test' } });
  mocks.refresh.mockResolvedValue(undefined);
});
afterEach(cleanup);

it('hides editing when the server feature flag is disabled', async () => {
  mocks.request.mockResolvedValue({ enabled: false, mailAvailable: true });
  render(<AccountEmailSettings />);
  await waitFor(() => expect(mocks.request).toHaveBeenCalledWith('/auth/email', expect.anything()));
  expect(screen.queryByRole('button', { name: 'Edit email' })).toBeNull();
  expect(mocks.request).toHaveBeenCalledTimes(1);
});

it('requests a code, verifies it, and refreshes the current user and workspace', async () => {
  mocks.request.mockImplementation((path: string) =>
    Promise.resolve(
      path === '/auth/email'
        ? { enabled: true, mailAvailable: true }
        : path === '/auth/email/request'
          ? { pendingEmail: 'updated@example.test' }
          : { email: 'updated@example.test' },
    ),
  );
  render(<AccountEmailSettings />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit email' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Change email address' }));
  fireEvent.change(dialog.getByLabelText('New email address'), {
    target: { value: 'updated@example.test' },
  });
  fireEvent.change(dialog.getByLabelText('Current password'), {
    target: { value: 'fictional-password' },
  });
  fireEvent.click(dialog.getByRole('button', { name: 'Send verification code' }));
  const verify = within(await screen.findByRole('dialog', { name: 'Verify new email' }));
  expect(mocks.request).toHaveBeenCalledWith('/auth/email/request', {
    method: 'POST',
    body: {
      email: 'updated@example.test',
      currentPassword: 'fictional-password',
      expectedUserId: 'employee-1',
      companyId: 'karotrip-company',
    },
  });
  expect(verify.queryByLabelText('Current password')).toBeNull();
  expect(mocks.refreshSession).not.toHaveBeenCalled();
  const code = '012345';
  const codeInput = verify.getByLabelText<HTMLInputElement>('Verification code');
  expect(codeInput.inputMode).toBe('numeric');
  expect(codeInput.maxLength).toBe(6);
  fireEvent.paste(codeInput, { clipboardData: { getData: () => ` ${code}\n` } });
  expect(codeInput.value).toBe(code);
  fireEvent.click(verify.getByRole('button', { name: 'Verify and update email' }));
  await waitFor(() => expect(mocks.refreshSession).toHaveBeenCalledTimes(1));
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
  expect(mocks.request).toHaveBeenCalledWith('/auth/email/confirm', {
    method: 'POST',
    body: { code, expectedUserId: 'employee-1' },
  });
  expect(await screen.findByRole('button', { name: 'Edit email' })).toBeTruthy();
});

it('resumes pending verification and handles the feature being turned off', async () => {
  mocks.request.mockImplementation((path: string) =>
    path === '/auth/email'
      ? Promise.resolve({
          enabled: true,
          mailAvailable: true,
          pendingEmail: 'updated@example.test',
        })
      : Promise.reject(
          new ApiError('Email changes are currently disabled.', 403, 'email_change_disabled'),
        ),
  );
  render(<AccountEmailSettings />);
  fireEvent.click(await screen.findByRole('button', { name: 'Verify new email' }));
  fireEvent.change(await screen.findByLabelText('Verification code'), {
    target: { value: '012345' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Verify and update email' }));
  await waitFor(() =>
    expect(mocks.notify).toHaveBeenCalledWith('Email changes are currently disabled.'),
  );
  expect(screen.queryByRole('button', { name: 'Verify new email' })).toBeNull();
  expect(mocks.refreshSession).not.toHaveBeenCalled();
});
