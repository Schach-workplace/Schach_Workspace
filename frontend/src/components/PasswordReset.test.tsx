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

it('validates the length and confirmation, and can reveal either password', async () => {
  window.location.hash = '#/reset-password?token=' + token;
  env.request.mockResolvedValue({ message: 'Password changed. Sign in with your new password.' });
  const onDone = vi.fn();
  render(<ConfirmPasswordReset onDone={onDone} />);
  const password = screen.getByLabelText<HTMLInputElement>('New password');
  const repeat = screen.getByLabelText<HTMLInputElement>('Repeat new password');
  const submit = screen.getByRole('button', { name: 'Change password' }).closest('form')!;
  fireEvent.change(password, { target: { value: '🔑'.repeat(7) } });
  fireEvent.change(repeat, { target: { value: '🔑'.repeat(7) } });
  fireEvent.submit(submit);
  expect(screen.getByRole('alert').textContent).toContain('Use at least 8 characters.');
  expect(env.request).not.toHaveBeenCalled();

  fireEvent.change(password, { target: { value: '🔑'.repeat(8) } });
  expect(password.type).toBe('password');
  fireEvent.click(screen.getByRole('button', { name: 'Show new password' }));
  expect(password.type).toBe('text');
  expect(repeat.type).toBe('password');
  expect(env.request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Hide new password' }));
  expect(password.type).toBe('password');
  fireEvent.submit(submit);
  expect(await screen.findByText('The two passwords do not match.')).toBeTruthy();
  expect(env.request).not.toHaveBeenCalled();
  fireEvent.change(repeat, { target: { value: '🔑'.repeat(8) } });
  fireEvent.submit(submit);
  await waitFor(() =>
    expect(env.request).toHaveBeenCalledWith('/auth/password-reset/confirm', {
      method: 'POST',
      body: { token, password: '🔑'.repeat(8) },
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
