// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import DeleteAccount from './DeleteAccount';

const mocks = vi.hoisted(() => ({ request: vi.fn(), logout: vi.fn() }));
vi.mock('../data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/api')>()),
  request: mocks.request,
}));
vi.mock('../store', () => ({
  useWorkspace: () => ({ session: { user: { id: 'employee-1' } }, logout: mocks.logout }),
}));
beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

async function openAndConfirm(password: string) {
  render(<DeleteAccount />);
  fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Delete your account?' }));
  expect(mocks.request).not.toHaveBeenCalled();
  fireEvent.change(dialog.getByLabelText('Password'), { target: { value: password } });
  fireEvent.click(dialog.getByRole('button', { name: 'Delete my account' }));
}

it('links to the public pages', () => {
  render(<DeleteAccount />);
  expect(screen.getByRole('link', { name: 'Privacy policy' }).getAttribute('href')).toBe('/privacy.html');
  expect(screen.getByRole('link', { name: 'Terms of use' }).getAttribute('href')).toBe('/terms.html');
});

it('deletes with the password and then leaves the workspace', async () => {
  mocks.request.mockResolvedValue({ ok: true });
  await openAndConfirm('fictional-password');
  await waitFor(() => expect(mocks.logout).toHaveBeenCalledOnce());
  expect(mocks.request).toHaveBeenCalledExactlyOnceWith('/auth/account/delete', {
    method: 'POST',
    body: { password: 'fictional-password', expectedUserId: 'employee-1' },
  });
});

it('keeps the session and says why when the server refuses', async () => {
  mocks.request.mockRejectedValue(new Error('The password is wrong.'));
  await openAndConfirm('wrong');
  await screen.findByText('The password is wrong.');
  expect(mocks.logout).not.toHaveBeenCalled();
});
