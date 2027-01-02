// @vitest-environment happy-dom
// T045: captions, consent and accessibility on the web call screen, and the
// room's transcripts.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const request = vi.fn();
vi.mock('../data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/api')>()),
  request: (...args: unknown[]) => request(...args),
}));
vi.mock('@livekit/components-react', () => ({
  useLocalParticipantPermissions: () => undefined,
  useTrackToggle: () => ({ enabled: false, pending: false, toggle: async () => undefined }),
  LiveKitRoom: ({ children }: { children: unknown }) => children,
  GridLayout: () => null,
  ParticipantTile: () => null,
  useTracks: () => [],
  RoomAudioRenderer: () => null,
  ControlBar: () => null,
  useRemoteParticipants: () => [],
  useIsMuted: () => false,
  useMaybeRoomContext: () => undefined,
  useTrackRefContext: () => ({}),
  isTrackReference: () => true,
}));
const captionListeners = vi.hoisted(() => new Set<(caption: unknown) => void>());
vi.mock('./realtime', () => ({
  acquireRealtime: () => ({
    connection: {
      onCaption: (listener: (caption: unknown) => void) => {
        captionListeners.add(listener);
        return () => captionListeners.delete(listener);
      },
      onHint: () => () => undefined,
    },
    release: () => undefined,
  }),
}));

import { ApiError } from '../data/api';
import CallRoom from './CallRoom';
import CallTranscripts from './CallTranscripts';
import { CAPTION_DISPLAY_KEY, webCaptionApi } from './callCaptionsClient';
import { captionDisplay } from '../../../shared/communication/callCaptions';

const CAPTIONS = '/companies/c1/calls/call/captions';
const call = { id: 'call', kind: 'audio', version: 1, state: 'active', createdBy: 'host' };
const session = (over = {}) => ({ id: 'cap_1', callId: 'call', conversationId: 'room', state: 'active', myConsent: 'granted', version: 1, consentGranted: 1, retentionDays: 90, ...over });
const line = (sequence: number, text: string, language = 'en') => ({ id: `seg_${sequence}`, sequence, revision: 1, speakerId: 'u2', speakerName: 'Asha', language, startMs: 0, endMs: 1, text });
let status: Record<string, unknown>;
let routes: Record<string, (options: { method?: string; body?: any }) => unknown>;
const sent = (path: string, method = 'POST') => request.mock.calls.filter(([p, o]) => p === path && (o?.method ?? 'GET') === method).map(([, o]) => o.body);

beforeEach(() => {
  status = { session: null, available: true, canStart: false, live: true, languages: ['en', 'hi'], captions: [] };
  routes = {};
  request.mockReset();
  request.mockImplementation(async (path: string, options: { method?: string } = {}) => {
    const [bare] = path.split('?');
    const route = routes[`${options.method ?? 'GET'} ${bare}`];
    if (route) return route(options);
    if (bare === CAPTIONS && !options.method) return status;
    throw new ApiError('Not found.', 404, 'not_found');
  });
});
afterEach(() => {
  cleanup();
  captionDisplay.reset();
});

const room = () =>
  render(
    <CallRoom
      connection={{ token: 'jwt', url: 'wss://rtc.test', call, canEnd: true }}
      name="Site"
      userId="me"
      onClose={() => {}}
      endCall={async () => ({})}
      captions={{ company: 'c1' }}
    />,
  );

/** Captions stand under More. Open or not, afterwards it is open. */
function openMore() {
  const more = screen.getByRole('button', { name: 'More call tools' });
  if (more.getAttribute('aria-expanded') !== 'true') fireEvent.click(more);
}

it('shows captions with the speaker, language and a keyboard-scrollable log', async () => {
  status = { ...status, session: session(), captions: [line(1, 'Good morning'), line(2, 'नमस्ते', 'hi')] };
  room();
  const log = await screen.findByRole('log', { name: 'Live captions' });
  expect(log.textContent).toContain('Asha: Good morning');
  expect(within(log).getByText('नमस्ते').getAttribute('lang')).toBe('hi');
  expect(log.tabIndex).toBe(0);
  // Not read over the call unless the person asks for it.
  expect(log.getAttribute('aria-live')).toBe('off');
  status = { ...status, captions: [line(3, 'Next item')] };
  act(() => captionListeners.forEach((listener) => listener({ conversationId: 'room', callId: 'other', sequence: 3 })));
  expect(request.mock.calls.filter(([p]) => p === `${CAPTIONS}?after=2`)).toHaveLength(0);
  act(() => captionListeners.forEach((listener) => listener({ conversationId: 'room', callId: 'call', sequence: 3 })));
  await waitFor(() => expect(log.textContent).toContain('Next item'));
});

it('asks for consent without blocking the call, and lets a person withdraw', async () => {
  status = { ...status, session: session({ myConsent: 'pending' }) };
  routes[`POST ${CAPTIONS}/consent`] = ({ body }) => {
    status = { ...status, session: session({ myConsent: body.decision }) };
    return { session: status.session };
  };
  room();
  const question = await screen.findByRole('region', { name: 'Caption what you say?' });
  expect(question.textContent).toMatch(/you stay in the call/);
  expect(question.textContent).toMatch(/No audio or text goes to an outside service/);
  fireEvent.click(within(question).getByRole('button', { name: 'Agree to captions' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Caption what you say?' })).toBeNull());
  fireEvent.click(await screen.findByRole('button', { name: 'Stop captioning me' }));
  await screen.findByText(/Your speech is not captioned\./);
  expect(sent(`${CAPTIONS}/consent`)).toEqual([
    { sessionId: 'cap_1', decision: 'granted' },
    { sessionId: 'cap_1', decision: 'declined' },
  ]);
});

it('tells people that everybody is written down, and asks nobody', async () => {
  status = { ...status, everyone: true, session: session({ requestedBy: 'host' }) };
  room();
  await screen.findByText('Captions are on. What everyone says is written down.');
  expect(screen.queryByRole('region', { name: 'Caption what you say?' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Stop captioning me' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Turn off captions' })).toBeNull();
});

it('remembers caption size, contrast and screen reader choice', async () => {
  status = { ...status, session: session(), captions: [line(1, 'Good morning')] };
  room();
  const log = await screen.findByRole('log', { name: 'Live captions' });
  fireEvent.click(screen.getByRole('button', { name: 'Caption display' }));
  fireEvent.change(screen.getByLabelText('Text size'), { target: { value: 'extra_large' } });
  fireEvent.change(screen.getByLabelText('Colors'), { target: { value: 'high' } });
  fireEvent.click(screen.getByLabelText(/screen reader/));
  expect(log.style.fontSize).toBe('36px');
  expect(log.getAttribute('aria-live')).toBe('polite');
  await waitFor(() => expect(JSON.parse(localStorage.getItem(CAPTION_DISPLAY_KEY)!)).toMatchObject({ size: 'extra_large', contrast: 'high', announce: true }));
  const toggle = screen.getByRole('button', { name: 'Hide captions' });
  fireEvent.click(toggle);
  expect(screen.queryByRole('log', { name: 'Live captions' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Show captions' }).getAttribute('aria-pressed')).toBe('false');
});

it('lets the host turn captions on in a language the engine supports', async () => {
  status = { ...status, canStart: true };
  routes[`POST ${CAPTIONS}`] = () => {
    status = { ...status, canStart: false, session: session({ canStop: true }) };
    return { session: status.session };
  };
  room();
  openMore();
  fireEvent.click(await screen.findByRole('button', { name: 'Turn on captions' }));
  const language = screen.getByLabelText('Spoken language') as HTMLSelectElement;
  expect([...language.options].map((option) => option.value).sort()).toEqual(['', 'en', 'hi']);
  fireEvent.change(language, { target: { value: 'hi' } });
  expect(sent(CAPTIONS)).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Agree and turn on' }));
  await waitFor(() => expect(sent(CAPTIONS)).toHaveLength(1));
  openMore();
  await screen.findByRole('button', { name: 'Turn off captions' });
  expect(sent(CAPTIONS)).toEqual([{ retryKey: expect.any(String), language: 'hi' }]);
});

it('shows captions that started although the realtime hint was lost', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    room();
    await waitFor(() => expect(request).toHaveBeenCalled());
    expect(screen.queryByRole('log')).toBeNull();
    status = { ...status, session: session({ myConsent: 'pending' }) };
    await act(async () => void (await vi.advanceTimersByTimeAsync(11_000)));
    expect(await screen.findByRole('region', { name: 'Caption what you say?' })).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

it('offers nothing when captions are unavailable or the server has none', async () => {
  status = { ...status, available: false };
  const view = room();
  await waitFor(() => expect(request).toHaveBeenCalled());
  openMore();
  expect(screen.queryByRole('button', { name: /captions/i })).toBeNull();
  view.unmount();
  request.mockRejectedValue(new ApiError('Not found.', 404, 'not_found'));
  room();
  openMore();
  expect(screen.queryByRole('button', { name: /captions/i })).toBeNull();
});

it('reads, corrects and deletes a transcript', async () => {
  const transcript = { id: 'cap_1', callId: 'call', startedAt: '2026-12-17T10:00:00Z', expiresAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), complete: true, canDelete: true, gaps: 1 };
  let segments = [
    { segmentId: 'seg_1', sequence: 1, revision: 1, speakerName: 'Asha', startMs: 65_000, language: 'en', text: 'Bud jet', consentState: 'granted', canCorrect: true },
    { segmentId: 'seg_2', sequence: 2, revision: 1, speakerName: 'Ben', startMs: 70_000, text: 'leaked', consentState: 'withdrawn' },
  ] as Record<string, unknown>[];
  routes['GET /companies/c1/conversations/room/transcripts'] = () => ({ transcripts: [transcript] });
  routes['GET /companies/c1/transcripts/cap_1'] = () => ({ transcript, segments, next: 0 });
  routes['POST /companies/c1/transcripts/cap_1/segments/seg_1/corrections'] = ({ body }) => {
    segments = [{ ...segments[0], text: body.text, revision: 2, originalText: 'Bud jet', editedByName: 'Asha' }, segments[1]];
    return {};
  };
  routes['DELETE /companies/c1/transcripts/cap_1'] = () => ({ ok: true });
  render(<CallTranscripts conversation="room" api={webCaptionApi('c1')} />);
  fireEvent.click(await screen.findByRole('button', { name: /Open transcript from/ }));
  const list = await screen.findByRole('list', { name: 'Transcript' });
  expect(list.textContent).not.toContain('leaked');
  expect(list.textContent).toContain('withdrew their consent');
  expect(screen.getByText(/Some speech could not be captioned/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Correct what Asha said at 1:05' }));
  // Escape leaves the editor, not the transcript.
  fireEvent.keyDown(screen.getByLabelText('Corrected text'), { key: 'Escape' });
  expect(screen.queryByLabelText('Corrected text')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Correct what Asha said at 1:05' }));
  fireEvent.change(screen.getByLabelText('Corrected text'), { target: { value: 'Budget' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save correction' }));
  await screen.findByText('Corrected by Asha');
  expect(sent('/companies/c1/transcripts/cap_1/segments/seg_1/corrections')).toEqual([{ revision: 1, text: 'Budget' }]);
  const deleted = () => request.mock.calls.filter(([, o]) => o?.method === 'DELETE').length;
  fireEvent.click(screen.getByRole('button', { name: 'Delete transcript' }));
  expect(deleted()).toBe(0);
  fireEvent.click(screen.getByRole('button', { name: 'Delete permanently' }));
  await waitFor(() => expect(screen.queryByRole('list', { name: 'Transcript' })).toBeNull());
  expect(deleted()).toBe(1);
});

it('opens an authorized meeting recap directly from a transcript without requiring a recording', async () => {
  routes['GET /companies/c1/conversations/room/transcripts'] = () => ({ transcripts: [{
    id: 'cap_meeting', callId: 'meeting-call', occurrenceId: 'occ-1', meetingTitle: 'Budget review', state: 'ended',
    startedAt: '2026-12-17T10:00:00Z', endedAt: '2026-12-17T10:30:00Z', complete: true,
  }] });
  routes['GET /companies/c1/calls/meeting-call/recaps'] = () => ({ available: true, recaps: [] });
  routes['GET /companies/c1/calls/meeting-call/recap-sources'] = () => ({ available: true, canCreate: false, transcripts: [], segments: [] });
  render(<CallTranscripts conversation="room" company="c1" api={webCaptionApi('c1')} />);
  fireEvent.click(await screen.findByRole('button', { name: /Meeting recap: transcript of Budget review/ }));
  expect(await screen.findByRole('dialog', { name: 'Meeting recap' })).toBeTruthy();
  await waitFor(() => expect(sent('/companies/c1/calls/meeting-call/recap-sources', 'GET').length).toBeGreaterThan(0));
});

it('calls the text of the minutes by its name, and says who really may read it', async () => {
  const minutes = {
    id: 'cap_minutes', purpose: 'minutes', callId: 'meeting-call', occurrenceId: 'occ-1', meetingTitle: 'Budget review', state: 'ended',
    startedAt: '2026-12-17T10:00:00Z', endedAt: '2026-12-17T10:30:00Z', complete: true,
  };
  routes['GET /companies/c1/conversations/room/transcripts'] = () => ({ transcripts: [minutes] });
  routes['GET /companies/c1/transcripts/cap_minutes'] = () => ({ transcript: minutes, segments: [], next: 0 });
  render(<CallTranscripts conversation="room" company="c1" api={webCaptionApi('c1')} />);
  expect((await screen.findByRole('button', { name: /^Minutes: written record of Budget review/ })).textContent).toBe('Minutes');
  fireEvent.click(screen.getByRole('button', { name: /^Open written record of Budget review/ }));
  expect(await screen.findByRole('dialog', { name: 'Written record' })).toBeTruthy();
  expect(screen.getByText(/The people of the company who took part and company admins can read it/)).toBeTruthy();
  expect(screen.queryByText(/who agreed/)).toBeNull();
});

it('shows the company switch only to its administrators', async () => {
  let enabled = true;
  routes['GET /companies/c1/conversations/room/transcripts'] = () => ({ transcripts: [] });
  const view = render(<CallTranscripts conversation="room" api={webCaptionApi('c1')} />);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('checkbox')).toBeNull();
  view.unmount();
  routes['GET /companies/c1/caption-settings'] = () => ({ enabled, configured: true });
  routes['PUT /companies/c1/caption-settings'] = ({ body }) => ({ enabled: (enabled = body.enabled), configured: true });
  render(<CallTranscripts conversation="room" api={webCaptionApi('c1')} />);
  const box = (await screen.findByRole('checkbox', { name: /Allow live captions/ })) as HTMLInputElement;
  expect(box.checked).toBe(true);
  fireEvent.click(box);
  await waitFor(() => expect(enabled).toBe(false));
});

it('has the switch for minutes only when the server knows minutes, and it leaves the captions alone', async () => {
  const settings = { enabled: true, configured: true };
  routes['GET /companies/c1/caption-settings'] = () => settings;
  const view = render(<CallTranscripts conversation="room" api={webCaptionApi('c1')} />);
  await screen.findByRole('checkbox', { name: /Allow live captions/ });
  expect(screen.queryByRole('checkbox', { name: /Write minutes/ })).toBeNull();
  view.unmount();
  routes['GET /companies/c1/caption-settings'] = () => ({ ...settings, minutesEnabled: false });
  routes['PUT /companies/c1/caption-settings'] = ({ body }) => ({ ...settings, ...body });
  render(<CallTranscripts conversation="room" api={webCaptionApi('c1')} />);
  const box = (await screen.findByRole('checkbox', { name: /Write minutes of every meeting/ })) as HTMLInputElement;
  expect(box.checked).toBe(false);
  expect(screen.getByText('No meeting is written down by itself')).toBeTruthy();
  fireEvent.click(box);
  await waitFor(() => expect(box.checked).toBe(true));
  expect(screen.getByText('Everybody who took part gets them after the meeting')).toBeTruthy();
  expect(sent('/companies/c1/caption-settings', 'PUT')).toEqual([{ minutesEnabled: true }]);
  // An answer without the other switch does not take it away.
  routes['PUT /companies/c1/caption-settings'] = () => settings;
  fireEvent.click(screen.getByRole('checkbox', { name: /Allow live captions/ }));
  await waitFor(() => expect(sent('/companies/c1/caption-settings', 'PUT')).toHaveLength(2));
  expect((screen.getByRole('checkbox', { name: /Write minutes/ }) as HTMLInputElement).checked).toBe(true);
});

it('lists and opens every company transcript for an admin, and says reads are recorded', async () => {
  const row = { id: 'cap_9', callId: 'call', startedAt: '2026-12-17T10:00:00Z', expiresAt: new Date(Date.now() + 86_400_000).toISOString(), complete: true, access: 'admin', roomTitle: 'Finance', meetingTitle: 'Budget' };
  routes['GET /companies/c1/conversations/room/transcripts'] = () => ({ transcripts: [] });
  routes['GET /companies/c1/caption-settings'] = () => ({ enabled: true, configured: true });
  routes['GET /companies/c1/transcripts'] = () => ({ transcripts: [row] });
  routes['GET /companies/c1/transcripts/cap_9'] = () => ({ transcript: row, segments: [], next: 0 });
  render(<CallTranscripts conversation="room" api={webCaptionApi('c1')} />);
  fireEvent.click(await screen.findByRole('button', { name: 'All company transcripts' }));
  fireEvent.click(await screen.findByRole('button', { name: /Open transcript of Budget from/ }));
  expect(await screen.findByText(/You read this as a company admin, and that is recorded/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Delete transcript' })).toBeNull();
});
