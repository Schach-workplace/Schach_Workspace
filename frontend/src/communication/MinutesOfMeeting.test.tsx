// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../data/api', () => ({
  request: env.request,
  ApiError: class extends Error {
    constructor(public status: number) {
      super('refused');
    }
  },
}));
vi.mock('./MeetingRecap', () => ({
  default: (p: { call: string; title: string; ofMeeting: boolean; onClose: () => void }) => (
    <div role="dialog" aria-label="result">{`${p.call} ${p.title} ${p.ofMeeting}`}<button onClick={p.onClose}>Close result</button></div>
  ),
}));
vi.mock('./MeetingMinutes', () => ({
  MinutesOfCall: (p: { call: string; part: number; onOpen: () => void }) => <button onClick={p.onOpen}>{`See minutes, part ${p.part}`}</button>,
}));
import { ApiError } from '../data/api';
import MinutesOfMeeting from './MinutesOfMeeting';

const date = (id: string, callIds?: string[]) => ({
  id, meetingId: 'm1', conversationId: 'room', startAt: '2027-01-02T10:00:00Z', endAt: '2027-01-02T10:30:00Z',
  state: 'scheduled', status: 'ended', version: 1, callIds,
});
const meeting = (callIds?: string[]) => ({
  id: 'm1', title: 'Slab meeting', kind: 'one_time', timeZone: 'UTC', state: 'scheduled', version: 1, conversationId: 'room',
  occurrences: [date('other', ['call_0']), date('occ', callIds)],
});
const onClose = vi.fn();
const show = () => render(<MinutesOfMeeting company="c" meetingId="m1" occurrenceId="occ" people={[]} onClose={onClose} />);

beforeEach(() => {
  env.request.mockReset();
  onClose.mockReset();
});
afterEach(cleanup);

it('shows the minutes of this date at once', async () => {
  env.request.mockResolvedValue(meeting(['call_1']));
  show();
  expect((await screen.findByRole('dialog', { name: 'result' })).textContent).toContain('call_1 Slab meeting true');
  fireEvent.click(screen.getByText('Close result'));
  expect(onClose).toHaveBeenCalledOnce();
});

it('asks for the part when the meeting had several, and comes back to them', async () => {
  env.request.mockResolvedValue(meeting(['call_1', 'call_2']));
  show();
  fireEvent.click(await screen.findByText('See minutes, part 2'));
  expect(screen.getByRole('dialog', { name: 'result' }).textContent).toContain('call_2');
  fireEvent.click(screen.getByText('Close result'));
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByText('See minutes, part 1')).toBeTruthy();
});

it('says that there is nothing any more, and offers another try when the server was away', async () => {
  env.request.mockRejectedValueOnce(new (ApiError as unknown as new (status: number) => Error)(404));
  show();
  expect((await screen.findByRole('alert')).textContent).toBe('There are no minutes here for you any more.');
  cleanup();
  env.request.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(meeting(['call_1']));
  show();
  expect((await screen.findByRole('alert')).textContent).toBe('The minutes could not be loaded. Try again.');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('dialog', { name: 'result' })).toBeTruthy();
});

it('says so when the meeting has no call that this person may see', async () => {
  env.request.mockResolvedValue(meeting(undefined));
  show();
  expect((await screen.findByRole('alert')).textContent).toBe('There are no minutes here for you any more.');
});
