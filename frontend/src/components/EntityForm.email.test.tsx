// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Person, Role } from '../types';
import sample from '../data/sample.json';
import EntityForm from './EntityForm';

const state = vi.hoisted(() => ({
  role: 'founder' as Role,
  mode: 'api',
  mutate: vi.fn(),
}));
vi.mock('../store', () => ({
  useWorkspace: () => ({
    mode: state.mode,
    data: { ...sample.workspaces[0], me: { ...sample.workspaces[0].me, role: state.role } },
    mutate: state.mutate,
    saving: false,
  }),
}));

const me = sample.workspaces[0].me as Person;
const employee = sample.workspaces[0].people.find((person) => person.id !== me.id) as Person;

beforeEach(() => {
  state.role = 'founder';
  state.mode = 'api';
  state.mutate.mockReset();
  state.mutate.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

function edit(person = employee) {
  const onClose = vi.fn();
  render(<EntityForm kind="person" item={person} onClose={onClose} />);
  return onClose;
}

it('submits the founder’s email correction and current password with the existing membership edit', async () => {
  const onClose = edit();
  const email = screen.getByLabelText<HTMLInputElement>('Email');
  expect(email.disabled).toBe(false);
  expect(screen.queryByLabelText('Your current password')).toBeNull();
  fireEvent.change(email, { target: { value: 'Corrected.Email@example.invalid' } });
  fireEvent.change(screen.getByLabelText('Your current password'), {
    target: { value: 'founder-test-password' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(state.mutate).toHaveBeenCalledWith(
    `/people/${employee.id}`,
    expect.objectContaining({
      email: 'corrected.email@example.invalid',
      expectedEmail: employee.email,
      actorPassword: 'founder-test-password',
      employeeId: employee.employeeId ?? '',
      expectedVersion: employee.membershipVersion,
      role: employee.role,
    }),
    'PATCH',
  );
});

it('keeps ordinary edits free of email and password fields', async () => {
  edit();
  fireEvent.change(screen.getByLabelText('Job title'), { target: { value: 'Updated role' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(state.mutate).toHaveBeenCalledOnce());
  const body = state.mutate.mock.calls[0][1];
  expect(body.title).toBe('Updated role');
  expect(body).not.toHaveProperty('email');
  expect(body).not.toHaveProperty('expectedEmail');
  expect(body).not.toHaveProperty('actorPassword');
});

it('preserves the edit when the server rejects an email change and clears the password', async () => {
  state.mutate.mockRejectedValueOnce(new Error('This email is already in use.'));
  const onClose = edit();
  fireEvent.change(screen.getByLabelText('Email'), {
    target: { value: 'duplicate@example.invalid' },
  });
  fireEvent.change(screen.getByLabelText('Your current password'), {
    target: { value: 'password' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await screen.findByText('This email is already in use.');
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe('duplicate@example.invalid');
  expect(screen.getByLabelText<HTMLInputElement>('Your current password').value).toBe('');
});

it.each(['admin', 'ceo', 'member'] as Role[])('keeps the email read-only for %s', (role) => {
  state.role = role;
  edit();
  expect(screen.getByLabelText<HTMLInputElement>('Email').disabled).toBe(true);
  expect(screen.queryByLabelText('Your current password')).toBeNull();
});

it('keeps a founder’s own email and demo employee emails read-only', () => {
  edit(me);
  expect(screen.getByLabelText<HTMLInputElement>('Email').disabled).toBe(true);
  cleanup();
  state.mode = 'demo';
  edit();
  expect(screen.getByLabelText<HTMLInputElement>('Email').disabled).toBe(true);
});
