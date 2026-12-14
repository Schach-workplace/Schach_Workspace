// @vitest-environment happy-dom
import { changeField, openSelect, closeSelect, screen } from '../test/select';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { ConfirmationProvider } from './ConfirmationDialog';
import {
  grantableRoles,
  InvitationLanding,
  InvitationsBanner,
  InvitePeoplePanel,
  invitationTokenFromHash,
} from './Invitations';

const env = vi.hoisted(() => ({
  request: vi.fn(),
  login: vi.fn(),
  refreshSession: vi.fn(),
  notify: vi.fn(),
  role: 'admin',
}));
vi.mock('../data/api', () => ({ request: env.request }));
vi.mock('../store', () => ({
  useWorkspace: () => ({
    mode: 'api',
    session: { user: { id: 'u' }, companies: [] },
    data: {
      company: { id: 'c1' },
      me: { role: env.role },
      departments: [{ id: 'd1', name: 'Operations' }],
    },
    login: env.login,
    refreshSession: env.refreshSession,
    notify: env.notify,
  }),
}));
afterEach(() => {
  cleanup();
  env.request.mockReset();
  env.login.mockReset();
  env.refreshSession.mockReset();
  window.location.hash = '';
});

const token = 'b'.repeat(64);
const invitation = {
  id: 'inv1',
  email: 'new@example.test',
  role: 'member',
  departmentId: '',
  title: '',
  capacityHours: 40,
  invitedByName: 'Founder',
  status: 'pending',
  createdAt: '2026-12-10T00:00:00Z',
  expiresAt: '2026-12-24T00:00:00Z',
  companyId: 'c1',
  companyName: 'Fictional Works',
};

it('limits grantable roles to the inviter rank', () => {
  expect(grantableRoles('admin')).not.toContain('ceo');
  expect(grantableRoles('admin')).toContain('member');
  expect(grantableRoles('ceo')).not.toContain('founder');
  expect(grantableRoles('founder')).toContain('founder');
  expect(invitationTokenFromHash('#/invitation?token=' + token)).toBe(token);
  expect(invitationTokenFromHash('#/invitation?token=nope')).toBe('');
});

it('creates an account from the link and signs in', async () => {
  window.location.hash = '#/invitation?token=' + token;
  env.request.mockImplementation(async (path: string) =>
    path === '/invitations/preview'
      ? { invitation, accountExists: false }
      : { email: 'new@example.test' },
  );
  render(<InvitationLanding onSignIn={() => {}} />);
  expect(await screen.findByText('Join Fictional Works')).toBeTruthy();
  changeField(screen.getByLabelText('Your name'), { target: { value: 'New Person' } });
  changeField(screen.getByLabelText('Choose a password'), {
    target: { value: 'Join1234' },
  });
  changeField(screen.getByLabelText('Repeat password'), {
    target: { value: 'Join1234' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Create account and join' }));
  await waitFor(() => expect(env.login).toHaveBeenCalledWith('new@example.test', 'Join1234'));
  expect(env.request).toHaveBeenCalledWith('/invitations/join', {
    method: 'POST',
    body: { token, name: 'New Person', password: 'Join1234' },
  });
});

it('sends an existing account to sign in with the invited email', async () => {
  window.location.hash = '#/invitation?token=' + token;
  env.request.mockResolvedValue({ invitation, accountExists: true });
  const onSignIn = vi.fn();
  render(<InvitationLanding onSignIn={onSignIn} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in to answer' }));
  expect(onSignIn).toHaveBeenCalledWith('new@example.test');
  expect(screen.queryByLabelText('Choose a password')).toBeNull();
});

it('accepts from the banner and refreshes the session', async () => {
  let accepted = false;
  env.request.mockImplementation(async (path: string) => {
    if (path === '/invitations/inv1/accept') {
      accepted = true;
      return { ok: true };
    }
    return { invitations: accepted ? [] : [invitation] };
  });
  render(<InvitationsBanner />);
  fireEvent.click(await screen.findByRole('button', { name: 'Accept and join' }));
  await waitFor(() => expect(env.refreshSession).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByText('Fictional Works')).toBeNull());
});

it('invites with the chosen role and lists pending invitations with withdraw', async () => {
  env.request.mockImplementation(async (path: string, options?: { method?: string }) =>
    options?.method === 'POST'
      ? { invitation }
      : { invitations: [{ ...invitation, companyName: undefined }], available: true },
  );
  render(
    <ConfirmationProvider>
      <InvitePeoplePanel />
    </ConfirmationProvider>,
  );
  expect(await screen.findByText('new@example.test')).toBeTruthy();
  const roles = openSelect(screen.getByLabelText('Role'));
  expect(
    Array.from(roles.querySelectorAll('[role=option]'), (option) => option.textContent),
  ).not.toContain('CEO');
  closeSelect(roles);
  changeField(screen.getByLabelText('Email address'), {
    target: { value: 'next@example.test' },
  });
  changeField(screen.getByLabelText('Department'), { target: { value: 'd1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send invitation' }));
  await waitFor(() =>
    expect(env.request).toHaveBeenCalledWith('/companies/c1/invitations', {
      method: 'POST',
      body: {
        email: 'next@example.test',
        role: 'member',
        departmentId: 'd1',
        title: '',
        capacityHours: 40,
      },
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
  expect(env.request).not.toHaveBeenCalledWith(
    '/companies/c1/invitations/inv1/revoke',
    expect.anything(),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
  fireEvent.click(screen.getByRole('button', { name: 'Withdraw invitation' }));
  await waitFor(() =>
    expect(env.request).toHaveBeenCalledWith('/companies/c1/invitations/inv1/revoke', {
      method: 'POST',
    }),
  );
});
