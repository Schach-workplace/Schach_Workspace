// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('requests MFA only after valid credentials and sends only the selected factor', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_DATA_MODE', 'api');
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  const attempts: unknown[] = [];
  const rejected = (code: string, message: string) =>
    new Response(JSON.stringify({ error: { code, message } }), { status: 401 });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo, options?: RequestInit) => {
      const path = String(input);
      if (path.endsWith('/auth/session')) return rejected('unauthenticated', 'Sign in.');
      if (path.endsWith('/auth/login')) {
        const payload = JSON.parse(String(options?.body));
        attempts.push(payload);
        if (payload.password !== 'Fictional-test-password') {
          return rejected('invalid_credentials', 'Email or password is incorrect.');
        }
        if (!payload.code && !payload.recoveryCode) {
          return rejected(
            'mfa_required',
            'Enter an authenticator code or a single-use recovery code.',
          );
        }
        return rejected(
          'invalid_mfa',
          'Authenticator or recovery code is invalid or already used.',
        );
      }
      return new Response('{}', { status: 200 });
    }),
  );
  const { default: App } = await import('./App');
  const { WorkspaceProvider } = await import('./store');
  render(
    <WorkspaceProvider>
      <App />
    </WorkspaceProvider>,
  );
  const password = await screen.findByLabelText('Password');
  expect(screen.queryByLabelText('Authenticator code')).toBeNull();
  expect(screen.queryByLabelText('Recovery code')).toBeNull();
  fireEvent.change(screen.getByLabelText('Email address or employee ID'), {
    target: { value: 'fictional-user@example.invalid' },
  });
  fireEvent.change(password, { target: { value: 'wrong-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  await screen.findByText('Email or password is incorrect.');
  expect(screen.queryByLabelText('Authenticator code')).toBeNull();

  fireEvent.change(password, { target: { value: 'Fictional-test-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  const authenticator = await screen.findByLabelText('Authenticator code');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByLabelText('Password')).toBeNull();
  expect(screen.queryByLabelText('Recovery code')).toBeNull();
  fireEvent.change(authenticator, { target: { value: '123 456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify and sign in' }));
  await screen.findByText('Authenticator or recovery code is invalid or already used.');
  expect(attempts[2]).toMatchObject({ code: '123456', recoveryCode: '' });

  fireEvent.click(screen.getByRole('button', { name: 'Use a recovery code' }));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByLabelText('Authenticator code')).toBeNull();
  fireEvent.change(screen.getByLabelText('Recovery code'), { target: { value: ' ABCDEF0123 ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify and sign in' }));
  await screen.findByText('Authenticator or recovery code is invalid or already used.');
  expect(attempts[3]).toMatchObject({ code: '', recoveryCode: 'abcdef0123' });

  fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));
  expect(screen.getByLabelText('Password')).toHaveProperty('value', '');
  expect(screen.queryByLabelText('Authenticator code')).toBeNull();
  expect(screen.queryByLabelText('Recovery code')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});
