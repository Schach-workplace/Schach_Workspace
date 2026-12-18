// @vitest-environment happy-dom
import { changeField, screen } from './test/select';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { WorkspaceProvider } from './store';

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
