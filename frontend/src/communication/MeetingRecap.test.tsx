// @vitest-environment happy-dom
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
const env = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../data/api', async (original) => ({ ...(await original<object>()), request: env.request }));
// The themed select needs layout; the native element keeps its contract.
vi.mock('@/components/ui/workspace-select', () => ({
  WorkspaceSelect: ({ onValueChange, ...props }: any) => <select {...props} onChange={(e) => onValueChange(e.target.value)} />,
  SelectOption: (props: any) => <option {...props} />,
}));
vi.mock('../components/UI', () => ({
  Modal: ({ title, children }: any) => (
    <div role="dialog" aria-label={title}>
      {children}
    </div>
  ),
}));
import MeetingRecap from './MeetingRecap';
import { ApiError } from '../data/api';
import { recapApprovedAnswer, recapDraftAnswer, recapExistingTaskAnswer, recapSourcesAnswer } from '../../../shared/communication/meetingRecap.cases';

const people = [
  { id: 'me', name: 'Founder' },
  { id: 'asha', name: 'Asha' },
];
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  env.request.mockReset();
  vi.useRealTimers();
});

type Answer = unknown | ((body: any) => unknown);
/** Serves `METHOD path-after-call` and records every write. */
function server(routes: Record<string, Answer>) {
  const writes: { path: string; body: any }[] = [];
  env.request.mockImplementation(async (path: string, options: any = {}) => {
    const key = `${options.method ?? 'GET'} ${path.replace('/companies/c/calls/call', '')}`;
    if (options.method === 'POST') writes.push({ path: key, body: options.body });
    if (!(key in routes)) throw new ApiError('Not found', 404, 'not_found');
    const answer = routes[key];
    const value = typeof answer === 'function' ? (answer as (b: any) => unknown)(options.body) : answer;
    if (value instanceof Error) throw value;
    return value;
  });
  return writes;
}
const mount = () => render(<MeetingRecap company="c" call="call" people={people} onClose={() => {}} />);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

it('drafts, requires an owner, previews, approves, then creates one task on confirmation', async () => {
  let current: unknown = recapDraftAnswer();
  const writes = server({
    'GET /recaps': { recaps: [] },
    'GET /recap-sources': recapSourcesAnswer(),
    'POST /recaps': () => current,
    'GET /recaps/rcp_1': () => current,
    'POST /recaps/rcp_1/preview': { reviewHash: 'hash', blockedUserIds: [] },
    'POST /recaps/rcp_1/approve': () => (current = recapApprovedAnswer()),
    'POST /recaps/rcp_1/items/rci_1/task-preview': { outcome: 'created', reviewHash: 'task-hash', audienceUserIds: ['me', 'asha'], roleReaderIds: ['viewer'] },
    'POST /recaps/rcp_1/items/rci_1/task': () => {
      current = recapApprovedAnswer({ state: 'available', id: 't', title: 'Send the plan', status: 'todo' });
      return { id: 't', outcome: 'created' };
    },
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Choose transcript segments' }));
  expect(screen.getByText(/Not kept: this person withdrew their consent/)).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: /Text s1/ }));
  press('Draft recap');
  await screen.findByText('Draft, waiting for review');
  expect(writes[0].body.segments).toEqual([{ segmentId: 's1', revision: 1, textHash: 'h_s1' }]);
  // No owner is suggested, not even the one a server might send.
  const owners = screen.getAllByRole('combobox') as HTMLSelectElement[];
  expect(owners.map((o) => o.value)).toEqual(['', '']);
  const check = () => screen.getByRole('button', { name: 'Check recap' }) as HTMLButtonElement;
  expect(check().disabled).toBe(true);
  press('Remove action item 2');
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'asha' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Asha' }));
  fireEvent.submit(check().closest('form')!);
  await screen.findByRole('button', { name: 'Approve recap' });
  expect(screen.getByText(/Shared with: Asha/)).toBeTruthy();
  // An edit after the preview asks for a new preview.
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Send the final plan' } });
  expect(screen.queryByRole('button', { name: 'Approve recap' })).toBeNull();
  fireEvent.submit(check().closest('form')!);
  fireEvent.submit((await screen.findByRole('button', { name: 'Approve recap' })).closest('form')!);
  fireEvent.click(await screen.findByRole('button', { name: 'Create task: Send the plan' }));
  const approval = writes.find((w) => w.path.endsWith('/approve'))!.body;
  expect(approval).toMatchObject({ approved: true, recipientIds: ['asha'], intelligenceBasis: { reviewHash: 'hash' } });
  expect(approval.items).toEqual([expect.objectContaining({ title: 'Send the final plan', ownerId: 'asha', segmentIds: ['s1', 's2'] })]);
  // The audience is shown before anything is created.
  const confirm = await screen.findByRole('group', { name: 'Confirm task: Send the plan' });
  expect(confirm.textContent).toContain('Founder, Asha');
  expect(confirm.textContent).toContain('although they did not take part in the transcript');
  expect(writes.some((w) => w.path.endsWith('/task'))).toBe(false);
  fireEvent.click(within(confirm).getByRole('button', { name: 'Confirm task' }));
  await screen.findByText(/Task: Send the plan · todo/);
  expect(writes.filter((w) => w.path.endsWith('/task')).map((w) => w.body)).toEqual([{ reviewHash: 'task-hash', confirmAudience: true }]);
});

it('shows the words behind every summary point and action item, before and after approval', async () => {
  let current: unknown = recapDraftAnswer();
  server({
    'GET /recaps': { recaps: [{ id: 'rcp_1', state: 'draft', mine: true }] },
    'GET /recap-sources': recapSourcesAnswer(),
    'GET /recaps/rcp_1': () => current,
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Open recap' }));
  const behind = (what: string) => screen.getByRole('list', { name: `Transcript behind ${what}` }).textContent;
  await screen.findByText('Draft, waiting for review');
  expect(behind('summary point 1')).toBe('1:05 Asha: Text s1');
  expect(behind('action item 1')).toBe('1:05 Asha: Text s11:02:05 Asha: Text s2');
  expect(behind('action item 2')).toBe('1:02:05 Asha: Text s2');
  cleanup();
  current = recapApprovedAnswer();
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Open recap' }));
  await screen.findByText('Approved');
  expect(behind('summary point 1')).toBe('1:05 Asha: Text s1');
  expect(behind('Send the plan')).toBe('1:05 Asha: Text s1');
});

it('shows the budget while selecting and never sends a selection that is too long', async () => {
  const segments = ['a', 'b', 'c'].map((id, i) => ({ segmentId: id, revision: 1, textHash: id, startMs: i, endMs: i + 1, speakerName: 'Asha', text: 'काम ' + id, selectable: true }));
  const writes = server({
    'GET /recaps': { recaps: [] },
    'GET /recap-sources': recapSourcesAnswer({ segments, limits: { segments: 200, characters: 12, bytes: 60000 } }),
    'POST /recaps': recapDraftAnswer(),
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Choose transcript segments' }));
  const draft = () => screen.getByRole('button', { name: 'Draft recap' }) as HTMLButtonElement;
  expect(screen.getByText('0 of 200 segments and 0 of 12 characters chosen.')).toBeTruthy();
  for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box);
  expect(screen.getByRole('alert').textContent).toContain('18 of 12 characters chosen. That is too much for one recap');
  expect(draft().disabled).toBe(true);
  press('Choose all that fit');
  expect(screen.getByText('2 of 200 segments and 12 of 12 characters chosen.')).toBeTruthy();
  fireEvent.click(draft());
  await screen.findByText('Draft, waiting for review');
  expect(writes[0].body.segments.map((s: any) => s.segmentId)).toEqual(['a', 'b']);
});

it('links an action that is already a task, and says what differs', async () => {
  let current: unknown = recapApprovedAnswer();
  const writes = server({
    'GET /recaps': { recaps: [{ id: 'rcp_1', state: 'approved', mine: true }] },
    'GET /recap-sources': recapSourcesAnswer(),
    'GET /recaps/rcp_1': () => current,
    'POST /recaps/rcp_1/items/rci_1/task-preview': recapExistingTaskAnswer,
    'POST /recaps/rcp_1/items/rci_1/task': () => {
      current = recapApprovedAnswer({ state: 'available', id: 't', title: 'Send the plan', status: 'todo' });
      return { id: 't', outcome: 'existing' };
    },
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Open recap' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Create task: Send the plan' }));
  const confirm = await screen.findByRole('group', { name: 'Confirm task: Send the plan' });
  expect(confirm.textContent).toContain('already a task: Send the plan · todo');
  expect(confirm.textContent).toContain('Owner: you approved Asha, the task has Founder.');
  expect(confirm.textContent).toContain('Due date: you approved 2026-12-24, the task has none.');
  fireEvent.click(within(confirm).getByRole('button', { name: 'Link this task' }));
  await screen.findByText(/Task: Send the plan · todo/);
  expect(writes.at(-1)!.body).toEqual({ reviewHash: 'task-hash', confirmAudience: true });
});

it('finds people in a large meeting', async () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ id: 'p' + i, name: 'Person ' + i }));
  server({
    'GET /recaps': { recaps: [{ id: 'rcp_1', state: 'draft', mine: true }] },
    'GET /recap-sources': recapSourcesAnswer(),
    'GET /recaps/rcp_1': recapDraftAnswer({ eligibleUserIds: many.map((p) => p.id) }),
  });
  render(<MeetingRecap company="c" call="call" people={many} onClose={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Open recap' }));
  fireEvent.change(await screen.findByLabelText('Find a person'), { target: { value: 'person 29' } });
  expect(screen.getAllByRole('checkbox').map((b) => b.closest('label')!.textContent)).toEqual(['Person 29']);
});

it('names people who cannot receive the recap and offers no approval', async () => {
  server({
    'GET /recaps': { recaps: [{ id: 'rcp_1', state: 'draft', mine: true }] },
    'GET /recap-sources': recapSourcesAnswer(),
    'GET /recaps/rcp_1': recapDraftAnswer({ draft: { ...recapDraftAnswer().recap.draft, actionItems: [] } }),
    'POST /recaps/rcp_1/preview': { reviewHash: '', blockedUserIds: ['asha'] },
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Open recap' }));
  fireEvent.submit((await screen.findByRole('button', { name: 'Check recap' })).closest('form')!);
  expect((await screen.findByRole('alert')).textContent).toContain('Asha');
  expect(screen.queryByRole('button', { name: 'Approve recap' })).toBeNull();
});

it('replaces a recap that went stale while it was being published', async () => {
  let current: unknown = recapApprovedAnswer();
  server({
    'GET /recaps': { recaps: [{ id: 'rcp_1', state: 'approved', mine: true }] },
    'GET /recap-sources': recapSourcesAnswer(),
    'GET /recaps/rcp_1': () => current,
    'POST /recaps/rcp_1/items/rci_1/task-preview': () => {
      current = { recap: { id: 'rcp_1', state: 'stale', mine: true, staleReason: 'consent_withdrawn' } };
      return new ApiError('Consent was withdrawn.', 409, 'recap_stale');
    },
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Open recap' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Create task: Send the plan' }));
  await screen.findByText('Out of date');
  expect(screen.queryByText('Send the plan')).toBeNull();
  expect(screen.queryByRole('button', { name: /Create task/ })).toBeNull();
});

it('explains a missing model, and an older server or unreadable transcript, without offering a draft', async () => {
  server({
    'GET /recaps': { recaps: [], available: false },
    'GET /recap-sources': recapSourcesAnswer({ available: false, reasonCode: 'provider_unavailable' }),
  });
  mount();
  await screen.findByText(/The local model is not available/);
  expect(screen.queryByRole('button', { name: 'Choose transcript segments' })).toBeNull();
  cleanup();
  server({});
  mount();
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('There is no recap or transcript here for you.'));
});

const minutesAnswer = (extra: object = {}) => ({
  state: 'ready', reason: '', transcriptId: 'cap_m', recapId: 'rcp_1', summary: true, checked: false, pending: 0, gaps: 2,
  startedAt: '2026-12-17T09:00:00Z', endedAt: '2026-12-17T10:00:00Z', retentionDays: 10, canControl: false, ...extra,
});
const spoken = { transcript: { id: 'cap_m', startedAt: '2026-12-17T09:00:00Z', complete: true, state: 'ended', expiresAt: new Date(Date.now() + 86_400_000).toISOString() }, segments: [{ segmentId: 's1', revision: 1, startMs: 65000, endMs: 66000, speakerName: 'Asha', text: 'We pour on Monday.', consentState: 'granted' }], next: 0 };
const ofMeeting = () => render(<MeetingRecap company="c" call="call" ofMeeting title="Site review" people={people} onClose={() => {}} />);

it('opens the minutes by themselves, says who wrote them, and saves them as a file', async () => {
  const recaps = [{ ...recapApprovedAnswer().recap, origin: 'auto' }];
  server({
    'GET /minutes': minutesAnswer(),
    'GET /recaps': { recaps },
    'GET /recap-sources': recapSourcesAnswer(),
    'GET /recaps/rcp_1': recapApprovedAnswer({ state: 'none' }, { origin: 'auto', mine: false }),
    'GET /companies/c/transcripts/cap_m': spoken,
  });
  ofMeeting();
  expect(await screen.findByRole('heading', { name: 'What was agreed' })).toBeTruthy();
  expect(screen.getByRole('dialog', { name: 'Minutes' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Next steps' })).toBeTruthy();
  expect(screen.getByText('Written by the computer. Not checked by a person. 2 parts could not be written down.')).toBeTruthy();
  // Nobody approved them, and only the host can withdraw them.
  expect(screen.queryByText('Approved')).toBeNull();
  expect(screen.queryByRole('button', { name: /Withdraw/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Create task: Send the plan' })).toBeTruthy();
  let saved: Blob | undefined;
  let file = '';
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => ((saved = blob as Blob), 'blob:minutes'));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { file = this.download; });
  press('Save as text file');
  await waitFor(() => expect(file).toBe('Minutes of Site review, 17 Dec 2026.txt'));
  const text = await saved!.text();
  for (const part of ['Not checked by a person.', 'Minutes of Site review', '- Founder\n- Asha', '- Plan agreed.', '- Send the plan (Asha)', 'Asha: We pour on Monday.']) expect(text).toContain(part);
  press('Written record');
  const record = await screen.findByRole('dialog', { name: 'Written record' });
  expect(await within(record).findByText('We pour on Monday.')).toBeTruthy();
});

it('keeps the list with the minutes after Back, and asks before the host withdraws them', async () => {
  let gone = false;
  const writes = server({
    'GET /minutes': () => minutesAnswer(gone ? { recapId: '', summary: false } : { canControl: true }),
    'GET /recaps': () => ({ recaps: gone ? [] : [{ ...recapApprovedAnswer().recap, origin: 'auto' }, { id: 'rcp_w', state: 'generating', origin: 'auto' }] }),
    'GET /recap-sources': recapSourcesAnswer(),
    'GET /recaps/rcp_1': recapApprovedAnswer({ state: 'none' }, { origin: 'auto' }),
    'POST /recaps/rcp_1/discard': () => (gone = true),
  });
  ofMeeting();
  await screen.findByRole('heading', { name: 'What was agreed' });
  press('Back');
  fireEvent.click(await screen.findByRole('button', { name: 'Open minutes' }));
  await screen.findByRole('heading', { name: 'What was agreed' });
  press('Withdraw minutes');
  expect(writes).toEqual([]);
  press('Keep');
  press('Withdraw minutes');
  press('Withdraw for everybody');
  await screen.findByText(/Only the written record\. The summary could not be made\./);
  expect(writes.map((w) => w.path)).toEqual(['POST /recaps/rcp_1/discard']);
  expect(screen.queryByRole('button', { name: 'Open minutes' })).toBeNull();
});

it('says that the minutes are being written, then opens them', async () => {
  vi.useFakeTimers();
  let state: object = minutesAnswer({ state: 'writing', recapId: '', transcriptId: '' });
  const routes: Record<string, unknown> = { 'GET /minutes': () => state };
  server(routes);
  ofMeeting();
  await vi.waitFor(() => screen.getByText(/^The minutes are being written\./));
  // No words yet: the server has no recap to show, and that is no error.
  await React.act(async () => vi.advanceTimersByTimeAsync(10));
  expect(screen.queryByRole('alert')).toBeNull();
  state = minutesAnswer();
  Object.assign(routes, {
    'GET /recaps': { recaps: [] }, 'GET /recap-sources': recapSourcesAnswer(),
    'GET /recaps/rcp_1': recapApprovedAnswer({ state: 'none' }, { origin: 'auto' }),
  });
  await React.act(async () => vi.advanceTimersByTimeAsync(3000));
  await vi.waitFor(() => screen.getByRole('heading', { name: 'What was agreed' }));
  expect(screen.queryByRole('alert')).toBeNull();
});

it('lets only the host try failed minutes again', async () => {
  let canControl = false;
  const writes = server({
    'GET /minutes': () => minutesAnswer({ state: 'failed', reason: 'summary', recapId: '', gaps: 0, canControl }),
    'POST /minutes/retry': () => minutesAnswer({ state: 'writing', recapId: '', gaps: 0, canControl }),
    'GET /recaps': { recaps: [] },
    'GET /recap-sources': recapSourcesAnswer(),
  });
  ofMeeting();
  await screen.findByText('The summary could not be written. What was said is in the written record.');
  expect(screen.queryByRole('button', { name: /Try again/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Written record' })).toBeTruthy();
  cleanup();
  canControl = true;
  ofMeeting();
  fireEvent.click(await screen.findByRole('button', { name: /Try again/ }));
  await screen.findByText('The minutes are being written.');
  expect(writes.map((w) => w.path)).toEqual(['POST /minutes/retry']);
});

it('says nothing about minutes that are off for a plain call', async () => {
  server({
    'GET /minutes': minutesAnswer({ state: 'off', recapId: '', transcriptId: '', gaps: 0 }),
    'GET /recaps': { recaps: [] },
    'GET /recap-sources': recapSourcesAnswer(),
  });
  mount();
  await screen.findByText('No recap of this call yet.');
  expect(screen.queryByText(/Minutes are off/)).toBeNull();
  cleanup();
  ofMeeting();
  await screen.findByText('Minutes are off for this meeting.');
  expect(screen.getByRole('dialog', { name: 'Meeting recap' })).toBeTruthy();
});

it('waits for the local model and then opens the draft', async () => {
  vi.useFakeTimers();
  let current: unknown = { recap: { id: 'rcp_1', state: 'generating', mine: true } };
  server({
    'GET /recaps': { recaps: [{ id: 'rcp_1', state: 'draft', mine: true }] },
    'GET /recap-sources': recapSourcesAnswer(),
    'GET /recaps/rcp_1': () => current,
  });
  mount();
  await vi.waitFor(() => screen.getByRole('button', { name: 'Open recap' }));
  press('Open recap');
  await vi.waitFor(() => screen.getByText('Being drafted'));
  current = recapDraftAnswer();
  await React.act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(screen.getByText('Draft, waiting for review')).toBeTruthy();
});
