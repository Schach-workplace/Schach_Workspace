// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConfirmPasswordReset, RequestPasswordReset, resetTokenFromHash } from './PasswordReset';

const env = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../data/api', () => ({ request: env.request }));
afterEach(() => {
  cleanup();
  env.request.mockReset();
  window.location.hash = '';
});

const token = 'a'.repeat(64);

it('reads only a well-formed token from the reset route', () => {
  expect(resetTokenFromHash('#/reset-password?token=' + token)).toBe(token);
  expect(resetTokenFromHash('#/reset-password?token=short')).toBe('');
  expect(resetTokenFromHash('#/overview?token=' + token)).toBe('');
});

it('requests a link and shows the same neutral confirmation', async () => {
  env.request.mockResolvedValue({
    message: 'If an account uses this email, a reset link is on its way.',
  });
  render(<RequestPasswordReset onBack={() => {}} />);
  fireEvent.change(screen.getByLabelText('Email address'), {
    target: { value: 'person@example.test' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Email me a reset link' }));
  await screen.findByRole('status');
  expect(env.request).toHaveBeenCalledWith('/auth/password-reset/request', {
    method: 'POST',
    body: { email: 'person@example.test' },
  });
  expect(screen.getByRole('status').textContent).toContain('reset link is on its way');
});

it('refuses mismatched passwords locally and submits the token once they match', async () => {
  window.location.hash = '#/reset-password?token=' + token;
  env.request.mockResolvedValue({ message: 'Password changed. Sign in with your new password.' });
  const onDone = vi.fn();
  render(<ConfirmPasswordReset onDone={onDone} />);
  fireEvent.change(screen.getByLabelText('New password'), {
    target: { value: 'A-new-strong-pass!1' },
  });
  fireEvent.change(screen.getByLabelText('Repeat new password'), {
    target: { value: 'Different-pass!123' },
  });
  fireEvent.submit(screen.getByRole('button', { name: 'Change password' }).closest('form')!);
  expect(await screen.findByText('The two passwords do not match.')).toBeTruthy();
  expect(env.request).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Repeat new password'), {
    target: { value: 'A-new-strong-pass!1' },
  });
  fireEvent.submit(screen.getByRole('button', { name: 'Change password' }).closest('form')!);
  await waitFor(() =>
    expect(env.request).toHaveBeenCalledWith('/auth/password-reset/confirm', {
      method: 'POST',
      body: { token, password: 'A-new-strong-pass!1' },
    }),
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Go to sign in' }));
  expect(onDone).toHaveBeenCalled();
});

it('explains an unusable link instead of showing the form', () => {
  window.location.hash = '#/reset-password?token=bad';
  render(<ConfirmPasswordReset onDone={() => {}} />);
  expect(screen.getByText('This reset link is not valid')).toBeTruthy();
  expect(screen.queryByLabelText('New password')).toBeNull();
});
