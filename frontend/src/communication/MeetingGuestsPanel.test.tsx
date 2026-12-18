// @vitest-environment happy-dom
// T037: the members' guest panel: labelled guests, organizer-only link and
// admission controls, the issued link shown once.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const request = vi.fn();
vi.mock('../data/api', () => ({
  ApiError: class extends Error {
    constructor(
      message: string,
      public status: number,
      public code: string,
    ) {
      super(message);
    }
  },
  request: (...args: unknown[]) => request(...args),
}));

import { MeetingGuestsPanel } from './MeetingGuestsPanel';

const INVITE = 'cmg_' + 'ab'.repeat(32);
const guests = {
  guests: [
    { id: 'g1', occurrenceId: 'o1', displayName: 'Sam', guest: true, state: 'waiting', version: 1 },
    { id: 'g2', occurrenceId: 'o1', displayName: 'Ann', guest: true, state: 'admitted', version: 2 },
  ],
};
const link = { id: 'l1', occurrenceId: 'o1', label: 'Supplier', state: 'active', maxUses: 2, useCount: 1, expiresAt: '2027-01-01T11:00:00Z', createdAt: '2027-01-01T09:00:00Z' };

afterEach(() => {
  cleanup();
  request.mockReset();
});

it('shows every guest labelled as a guest, read-only for a non-organizer', async () => {
  request.mockImplementation((path: string) => {
    if (path.includes('/guest-links')) throw new Error('a non-organizer must not ask for links');
    return Promise.resolve(guests);
  });
  render(<MeetingGuestsPanel company="c1" meetingId="m1" occurrenceId="o1" canManage={false} />);
  expect(await screen.findByLabelText('Sam, guest, Waiting in the lobby')).toBeTruthy();
  expect(screen.getByLabelText('Ann, guest, Admitted')).toBeTruthy();
  expect(screen.getAllByText('Guest')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'Admit' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Create guest link' })).toBeNull();
});

it('lets the organizer admit, issue (shown once) and revoke', async () => {
  request.mockImplementation((path: string, options?: { method?: string; body?: unknown }) => {
    if (options?.method === 'POST' && path.endsWith('/guest-links'))
      return Promise.resolve({ link, token: INVITE, url: `https://app.example/#/meet?invite=${INVITE}` });
    if (options?.method === 'POST') return Promise.resolve({ ok: true });
    if (path.includes('/guest-links')) return Promise.resolve({ links: [link] });
    return Promise.resolve(guests);
  });
  render(<MeetingGuestsPanel company="c1" meetingId="m1" occurrenceId="o1" canManage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Admit' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/companies/c1/meetings/m1/guests/g1/admit', { method: 'POST', body: { expectedVersion: 1 } }),
  );
  fireEvent.change(screen.getByLabelText(/Uses/), { target: { value: '2' } });
  fireEvent.change(screen.getByLabelText(/Label/), { target: { value: 'Supplier' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create guest link' }));
  const shown = (await screen.findByLabelText('Guest link')) as HTMLInputElement;
  expect(shown.value).toBe(`https://app.example/#/meet?invite=${INVITE}`);
  expect(request).toHaveBeenCalledWith('/companies/c1/meetings/m1/guest-links', {
    method: 'POST',
    body: { occurrenceId: 'o1', maxUses: 2, label: 'Supplier' },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/companies/c1/meetings/m1/guest-links/l1/revoke', { method: 'POST', body: {} }),
  );
  expect(screen.getByRole('button', { name: 'Turn away' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
});

it('refuses an out-of-range use count before asking the server', async () => {
  request.mockImplementation((path: string) => Promise.resolve(path.includes('/guest-links') ? { links: [] } : { guests: [] }));
  render(<MeetingGuestsPanel company="c1" meetingId="m1" occurrenceId="o1" canManage />);
  await screen.findByText('No guests have requested to join yet.');
  fireEvent.change(screen.getByLabelText(/Uses/), { target: { value: '99' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create guest link' }));
  expect((await screen.findByRole('alert')).textContent).toBe('A link can be used 1 to 50 times.');
  expect(request.mock.calls.some((c) => (c[1] as { method?: string } | undefined)?.method === 'POST')).toBe(false);
});
