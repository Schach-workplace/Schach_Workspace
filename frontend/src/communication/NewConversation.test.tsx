// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearCompanyPeople } from '../../../shared/communication/companyPeople';
import type { WorkspaceData } from '../types';
import NewConversation from './NewConversation';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../data/api', () => ({ request: api.request }));

const data = {
  company: { id: 'c' },
  me: { id: 'me', role: 'member' },
  people: [{ id: 'me', name: 'Me', active: true }, { id: 'alex', name: 'Alex Roy', active: true }],
} as unknown as WorkspaceData;
const command = vi.fn(async () => ({ id: 'new' }));
const show = () =>
  render(<NewConversation data={data} command={command as never} onOpen={async () => {}} onClose={() => {}} />);

beforeEach(() => {
  clearCompanyPeople();
  vi.clearAllMocks();
});
afterEach(cleanup);

it('starts a chat with a person of another department', async () => {
  api.request.mockResolvedValue({ people: [{ id: 'fin', name: 'Asha Finance', title: 'Accountant' }] });
  show();
  const person = await screen.findByRole('button', { name: 'Asha Finance' });
  expect(person.textContent).toContain('Accountant');
  expect(screen.queryByRole('button', { name: 'Me' })).toBeNull();
  fireEvent.click(person);
  await waitFor(() =>
    expect(command).toHaveBeenCalledWith('/conversations', { kind: 'dm', participantIds: ['fin'], public: false }),
  );
});

it('says when not everybody could be read, and keeps the known people', async () => {
  api.request.mockRejectedValue(new Error('No internet'));
  show();
  expect(await screen.findByText(/Not all colleagues could be loaded/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Alex Roy' })).toBeTruthy();
});
