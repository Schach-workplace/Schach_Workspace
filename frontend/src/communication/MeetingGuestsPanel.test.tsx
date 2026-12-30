// @vitest-environment happy-dom
// T037: the members' guest panel: labelled guests, organizer-only link and
// admission controls, the issued link shown once.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

import { StrictMode } from 'react';
import { NewGuestLink } from './MeetingGuestLink';
import { MeetingGuestsPanel } from './MeetingGuestsPanel';

const INVITE = 'cmg_' + 'ab'.repeat(32);
const guests = {
  guests: [
    { id: 'g1', occurrenceId: 'o1', displayName: 'Sam', guest: true, state: 'waiting', version: 1 },
    { id: 'g2', occurrenceId: 'o1', displayName: 'Ann', guest: true, state: 'admitted', version: 2 },
  ],
};
const link = { id: 'l1', occurrenceId: 'o1', label: 'Supplier', state: 'active', maxUses: 2, useCount: 1, expiresAt: new Date(Date.now() + 3_600_000).toISOString(), createdAt: new Date().toISOString() };

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  request.mockReset();
});

it('shows every guest labelled as a guest, read-only for a non-organizer', async () => {
  request.mockImplementation((path: string) => {
    if (path.includes('/guest-links')) throw new Error('a non-organizer must not ask for links');
    return Promise.resolve(guests);
  });
  render(<MeetingGuestsPanel company="c1" meetingId="m1" occurrenceId="o1" canManage={false} />);
  expect(await screen.findByLabelText('Sam, guest, Waiting in the lobby')).toBeTruthy();
  expect(screen.getByLabelText('Ann, guest, Approved')).toBeTruthy();
  expect(screen.getAllByText('Guest')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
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
  fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/companies/c1/meetings/m1/guests/g1/admit', expect.objectContaining({ method: 'POST', body: { expectedVersion: 1 } })),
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
  expect(request).not.toHaveBeenCalledWith('/companies/c1/meetings/m1/guest-links/l1/revoke', expect.anything());
  fireEvent.click(screen.getByRole('button', { name: 'Revoke link' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/companies/c1/meetings/m1/guest-links/l1/revoke', { method: 'POST', body: {} }),
  );
  await waitFor(() => expect(screen.queryByLabelText('Guest link')).toBeNull());
  expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Reject' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
});

it.each(['revoked', 'expired', 'used_up'] as const)('retires a URL after refreshing its %s state even if another link remains active', async (state) => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(link.createdAt));
  let updated = link;
  request.mockImplementation(async (path: string, options?: { method?: string }) => {
    if (options?.method === 'POST') return { link, token: INVITE, url: `https://app.example/#/meet?invite=${INVITE}` };
    return path.includes('/guest-links') ? { links: [updated, { ...link, id: 'l2' }] } : guests;
  });
  await act(async () => { render(<MeetingGuestsPanel company="c1" meetingId="m1" occurrenceId="o1" canManage />); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Create guest link' })); });
  expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy();
  updated = { ...link, state };
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();
});

it('retires the issued link at its expiry even before the next poll', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(link.createdAt));
  const shortLink = { ...link, expiresAt: new Date(Date.now() + 500).toISOString() };
  request.mockImplementation(async (path: string, options?: { method?: string }) => {
    if (options?.method === 'POST') return { link: shortLink, token: INVITE, url: `https://app.example/#/meet?invite=${INVITE}` };
    return path.includes('/guest-links') ? { links: [shortLink] } : guests;
  });
  await act(async () => { render(<MeetingGuestsPanel company="c1" meetingId="m1" occurrenceId="o1" canManage />); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Create guest link' })); });
  expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(501); });
  expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();
});

it('keeps current links visible and retries a failed history page', async () => {
  let fail = true;
  request.mockImplementation(async (path: string) => {
    if (path.endsWith('historyCursor=old')) {
      if (fail) throw new Error('History is temporarily unavailable.');
      return { links: [{ ...link, id: 'l2', label: 'Earlier supplier', state: 'revoked' }], nextHistoryCursor: '' };
    }
    return { links: [link], nextHistoryCursor: 'old' };
  });
  render(<MeetingGuestsPanel company="c1" meetingId="m1" occurrenceId="o1" canManage linksOnly />);
  fireEvent.click(await screen.findByRole('button', { name: 'Load earlier links' }));
  await screen.findByText('Earlier links could not be loaded. Try again.');
  expect(screen.getByText('Supplier')).toBeTruthy();
  fail = false;
  fireEvent.click(screen.getByRole('button', { name: 'Load earlier links' }));
  await screen.findByText('Earlier supplier');
  expect(screen.getAllByText('Supplier')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Load earlier links' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();
});

it('keeps newly issued links visible when unrelated history changes and can page earlier guests', async () => {
  request.mockImplementation(async (path: string, options?: { method?: string }) => {
    if (options?.method === 'POST') return { link, token: INVITE, url: `https://app.example/#/meet?invite=${INVITE}` };
    if (path.includes('/guest-links')) return { links: [link, { ...link, id: 'l2', state: 'revoked' }] };
    if (path.endsWith('historyCursor=old')) return { guests: [{ id: 'g3', occurrenceId: 'o1', guest: true, displayName: 'Earlier guest', state: 'left' }], nextHistoryCursor: '' };
    return { ...guests, nextHistoryCursor: 'old' };
  });
  render(<MeetingGuestsPanel company="c1" meetingId="m1" occurrenceId="o1" canManage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Create guest link' }));
  expect(await screen.findByRole('button', { name: 'Copy link' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Load earlier guests' }));
  expect(await screen.findByText('Earlier guest')).toBeTruthy();
  expect(screen.getByText('Sam')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy();
});

it('keeps the failure and tries again, and makes only one link', async () => {
  request.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ link, token: INVITE, url: `https://app.example/#/meet?invite=${INVITE}` });
  render(<StrictMode><NewGuestLink company="c1" meetingId="m1" occurrenceId="o1" title="Slab pour" /></StrictMode>);
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Create guest link' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  await screen.findByLabelText('Guest link');
  expect(screen.queryByRole('alert')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Copy link' })));
  expect(request.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(2);
});

it('keeps newer admission results when an earlier poll returns last', async () => {
  vi.useFakeTimers();
  let finish!: (value: unknown) => void;
  const oldPoll = new Promise((resolve) => { finish = resolve; });
  const waiting = { guests: Array.from({ length: 15 }, (_, i) => ({ ...guests.guests[0], id: 'q' + i, displayName: 'Guest ' + i })) };
  const saved = { ...waiting.guests[0], version: 2, state: 'admitted' };
  let reads = 0;
  request.mockImplementation((path, opts) => {
    if (opts?.method === 'POST') return Promise.resolve({ guest: saved });
    if (path.includes('/guest-links')) return Promise.resolve({ links: [] });
    reads++;
    if (reads === 2) return oldPoll;
    return Promise.resolve(reads === 1 ? waiting : { guests: [saved, ...waiting.guests.slice(1)] });
  });
  await act(async () => { render(<MeetingGuestsPanel company="c1" meetingId="m1" occurrenceId="o1" canManage />); });
  expect(screen.queryAllByRole('button', { name: 'Approve' })).toHaveLength(15);
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(reads).toBe(2);
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Approve' })[0]); });
  expect(screen.queryAllByRole('button', { name: 'Approve' })).toHaveLength(14);
  await act(async () => { finish(waiting); });
  expect(screen.queryAllByRole('button', { name: 'Approve' })).toHaveLength(14);
});

it('refuses an out-of-range use count before asking the server', async () => {
  request.mockImplementation((path: string) => Promise.resolve(path.includes('/guest-links') ? { links: [] } : { guests: [] }));
  render(<MeetingGuestsPanel company="c1" meetingId="m1" occurrenceId="o1" canManage />);
  await screen.findByText('No guests have requested to join yet.');
  fireEvent.change(screen.getByLabelText(/Uses/), { target: { value: '501' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create guest link' }));
  expect((await screen.findByRole('alert')).textContent).toBe('A link can be used 1 to 500 times.');
  expect(request.mock.calls.some((c) => (c[1] as { method?: string } | undefined)?.method === 'POST')).toBe(false);
});
