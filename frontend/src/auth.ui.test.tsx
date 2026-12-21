// @vitest-environment happy-dom
import { changeField, screen } from './test/select';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { WorkspaceProvider } from './store';
import fixture from './data/sample.json';
import type { WorkspaceData } from './types';

const email = 'qa@example.invalid';
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const unauthenticated = () => reply({ error: { message: 'Sign in required.' } }, 401);
const mount = () =>
  render(
    <WorkspaceProvider>
      <App />
    </WorkspaceProvider>,
  );

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
});

it('waits for a confirmed session result after a temporary local backend error', async () => {
  let checks = 0;
  let finishCheck: (response: Response) => void = () => {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      if (!input.endsWith('/auth/session')) return reply({});
      checks++;
      if (checks === 1) return reply({ error: { message: 'Server is restarting.' } }, 503);
      return new Promise<Response>((resolve) => {
        finishCheck = resolve;
      });
    }),
  );
  mount();

  expect(
    await screen.findByRole('heading', { name: 'Couldn’t verify your session.' }),
  ).toBeTruthy();
  expect(screen.queryByLabelText('Email address or employee ID')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(checks).toBe(2));
  expect(screen.queryByLabelText('Email address or employee ID')).toBeNull();
  await act(async () => finishCheck(unauthenticated()));
  expect(await screen.findByLabelText('Email address or employee ID')).toBeTruthy();
});

it('keeps the email and form mounted during a rejected sign-in', async () => {
  let finishLogin: (response: Response) => void = () => {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      if (input.endsWith('/auth/session')) return unauthenticated();
      if (input.endsWith('/auth/login')) {
        return new Promise<Response>((resolve) => {
          finishLogin = resolve;
        });
      }
      return reply({});
    }),
  );
  mount();
  const input = await screen.findByLabelText<HTMLInputElement>('Email address or employee ID');
  changeField(input, { target: { value: email } });
  changeField(screen.getByLabelText('Password'), { target: { value: 'fictional-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(screen.getByLabelText('Email address or employee ID')).toBe(input);
  await act(async () => finishLogin(reply({ error: { message: 'Invalid sign-in.' } }, 401)));
  expect(await screen.findByText('Invalid sign-in.')).toBeTruthy();
  expect(input.value).toBe(email);
});

it('restores only the email after reloading the sign-in form and clears it on success', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, options?: RequestInit) => {
      if (input.endsWith('/auth/session')) return unauthenticated();
      if (input.endsWith('/auth/login')) {
        const { code } = JSON.parse(String(options?.body));
        if (!code) {
          return reply(
            { error: { code: 'mfa_required', message: 'Authenticator code required.' } },
            401,
          );
        }
        return reply({ user: { id: 'qa-account', name: 'QA Account', email }, companies: [] });
      }
      return reply({});
    }),
  );
  const first = mount();
  changeField(await screen.findByLabelText('Email address or employee ID'), {
    target: { value: email },
  });
  changeField(screen.getByLabelText('Password'), { target: { value: 'fictional-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  const firstCode = await screen.findByLabelText('Authenticator code');
  changeField(firstCode, { target: { value: '123456' } });
  first.unmount();

  mount();
  expect(
    (await screen.findByLabelText<HTMLInputElement>('Email address or employee ID')).value,
  ).toBe(email);
  expect(screen.getByLabelText<HTMLInputElement>('Password').value).toBe('');
  expect(screen.queryByLabelText('Authenticator code')).toBeNull();
  expect(screen.queryByLabelText('Recovery code')).toBeNull();
  changeField(screen.getByLabelText('Password'), { target: { value: 'fictional-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  const code = await screen.findByLabelText<HTMLInputElement>('Authenticator code');
  expect(code.value).toBe('');
  changeField(code, { target: { value: '234567' } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify and sign in' }));
  await waitFor(() => expect(screen.queryByLabelText('Authenticator code')).toBeNull());
  expect(sessionStorage.length).toBe(0);
});

it('requires a personal password for an activated invited employee and only shows setup until saved', async () => {
  const data = structuredClone(fixture.workspaces[0]) as WorkspaceData;
  const employee = fixture.sessions.find((session) => session.user.id === 'u-member')!;
  data.me = data.people.find((person) => person.id === employee.user.id)!;
  const temporary = 'Temporary-password!2026';
  const personal = 'Personal-password!2026';
  let signedIn = false;
  let required = true;
  let failSessionRefresh = false;
  let saves = 0;
  let bootstrap = 0;
  const session = () => ({ ...employee, passwordChangeRequired: required });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, options?: RequestInit) => {
      if (input.endsWith('/auth/session')) {
        if (failSessionRefresh) {
          failSessionRefresh = false;
          return reply({ error: { message: 'Session refresh unavailable.' } }, 503);
        }
        return signedIn ? reply(session()) : unauthenticated();
      }
      if (input.endsWith('/auth/login')) {
        const body = JSON.parse(String(options?.body));
        expect(body.email).toBe('EMP-INVITED-001');
        expect(body.password).toBe(temporary);
        signedIn = true;
        return reply(session());
      }
      if (input.endsWith('/auth/password')) {
        saves++;
        const body = JSON.parse(String(options?.body));
        expect(body.expectedUserId).toBe(employee.user.id);
        if (body.currentPassword !== temporary)
          return reply({ error: { message: 'Current password is incorrect.' } }, 403);
        expect(body.newPassword).toBe(personal);
        required = false;
        failSessionRefresh = true;
        return reply({ ok: true });
      }
      if (input.endsWith('/bootstrap')) {
        bootstrap++;
        expect(required).toBe(false);
        return reply(data);
      }
      if (input.includes('/tasks?'))
        return reply({ tasks: data.tasks, cursor: '', hasMore: false });
      if (input.includes('/expenses?'))
        return reply({ expenses: data.expenses, cursor: '', hasMore: false });
      if (input.endsWith('/finance/events')) return reply({ financeEvents: [] });
      return reply({});
    }),
  );
  const first = mount();
  changeField(await screen.findByLabelText('Email address or employee ID'), {
    target: { value: 'EMP-INVITED-001' },
  });
  changeField(screen.getByLabelText('Password'), { target: { value: temporary } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  const dialog = await screen.findByRole('dialog', { name: 'Set a new password' });
  expect(dialog).toBeTruthy();
  expect(bootstrap).toBe(0);
  expect(screen.queryByRole('button', { name: 'Close dialog' })).toBeNull();
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(screen.getByRole('dialog', { name: 'Set a new password' })).toBeTruthy();
  const fill = (current: string, next: string, repeat: string) => {
    changeField(screen.getByLabelText('Temporary password'), { target: { value: current } });
    changeField(screen.getByLabelText('New password'), { target: { value: next } });
    changeField(screen.getByLabelText('Repeat new password'), { target: { value: repeat } });
  };
  const submit = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Set password and continue' }));
  fill(temporary, temporary, temporary);
  submit();
  expect(
    await screen.findByText('Choose a password different from your temporary password.'),
  ).toBeTruthy();
  fill(temporary, personal, temporary);
  submit();
  expect(await screen.findByText('The two passwords do not match.')).toBeTruthy();
  expect(saves).toBe(0);
  fill('Incorrect-password!', personal, personal);
  submit();
  expect(await screen.findByText('Current password is incorrect.')).toBeTruthy();
  expect(bootstrap).toBe(0);
  // Refreshing before saving keeps the account in setup.
  first.unmount();
  const second = mount();
  await screen.findByRole('dialog', { name: 'Set a new password' });
  expect(bootstrap).toBe(0);
  fill(temporary, personal, personal);
  submit();
  expect(await screen.findByText('Your new password has been saved.')).toBeTruthy();
  expect(await screen.findByText('Session refresh unavailable.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(bootstrap).toBeGreaterThan(0));
  expect(screen.queryByRole('dialog', { name: 'Set a new password' })).toBeNull();
  expect(saves).toBe(2);
  // A new browser session uses the persisted server state, not local storage.
  second.unmount();
  const previousBootstrap = bootstrap;
  mount();
  await waitFor(() => expect(bootstrap).toBeGreaterThan(previousBootstrap));
  expect(screen.queryByRole('dialog', { name: 'Set a new password' })).toBeNull();
});
