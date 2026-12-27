// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  browserCapabilities,
  browserPreflightMessage,
  featureUnavailableMessage,
  insecureContextMessage,
  parseCommunicationReadiness,
  type BrowserCapabilities,
  type CommunicationReadiness,
} from '../../../shared/communication/readiness';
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
  // T029: the call media monitor reads the room context.
  useMaybeRoomContext: () => undefined,
  useIsMuted: () => false,
  useTrackRefContext: () => ({}),
  isTrackReference: () => true,
}));
vi.mock('../data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/api')>()),
  request: vi.fn().mockResolvedValue({ id: 'device' }),
}));
const request = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ communicationRequest: request }));
import Calls from './Calls';
import MediaComposer from './MediaComposer';
import { useCommunicationReadiness } from './readiness';

afterEach(() => {
  cleanup();
  request.mockReset();
  vi.unstubAllGlobals();
});

const secure: BrowserCapabilities = {
  secureContext: true,
  userMedia: true,
  mediaRecorder: true,
  digest: true,
};
const insecure: BrowserCapabilities = {
  secureContext: false,
  userMedia: false,
  mediaRecorder: true,
  digest: false,
};
const raw = (calls: unknown, mediaScanning: unknown) => ({
  ready: false,
  features: {
    calls,
    mediaScanning,
    pushAlerts: { available: false, reason: 'not_configured', android: false, ios: false },
  },
});
const ready = parseCommunicationReadiness(
  raw({ available: true }, { available: true }),
) as CommunicationReadiness;

describe('readiness helpers', () => {
  it('parses server readiness and treats unknown shapes as unknown', () => {
    const parsed = parseCommunicationReadiness(
      raw({ available: false, reason: 'unreachable' }, { available: true }),
    );
    expect(parsed?.features.calls).toEqual({ available: false, reason: 'unreachable' });
    expect(parsed?.features.pushAlerts).toEqual({
      available: false,
      reason: 'not_configured',
      android: false,
      ios: false,
    });
    expect(parseCommunicationReadiness({ calls: [] })).toBeNull();
    expect(parseCommunicationReadiness(null)).toBeNull();
    expect(featureUnavailableMessage(null, 'calls')).toBe('');
    expect(featureUnavailableMessage(parsed, 'calls')).toMatch(/not responding/);
    expect(featureUnavailableMessage(parsed, 'mediaScanning')).toBe('');
  });

  it('detects insecure origins and missing browser APIs before capture', () => {
    expect(browserCapabilities({ isSecureContext: false })).toEqual({
      secureContext: false,
      userMedia: false,
      mediaRecorder: false,
      digest: false,
    });
    expect(
      browserCapabilities({
        isSecureContext: true,
        navigator: { mediaDevices: { getUserMedia: () => undefined } },
        MediaRecorder: function MediaRecorder() {},
        crypto: { subtle: { digest: () => undefined } },
      }),
    ).toEqual(secure);
    // Without the flag, missing APIs still block capture with a clear message.
    const unflagged = browserCapabilities({});
    expect(unflagged.secureContext).toBe(true);
    expect(browserPreflightMessage(unflagged, 'call')).toMatch(/microphone or camera/);
    expect(browserPreflightMessage(insecure, 'call')).toBe(insecureContextMessage);
    expect(browserPreflightMessage(insecure, 'attachment')).toMatch(/HTTPS/);
    expect(browserPreflightMessage({ ...secure, digest: false }, 'attachment')).toMatch(
      /cannot prepare attachments/,
    );
    expect(browserPreflightMessage({ ...secure, mediaRecorder: false }, 'voiceNote')).toMatch(
      /voice notes/,
    );
    expect(browserPreflightMessage({ ...secure, mediaRecorder: false }, 'call')).toBe('');
    expect(browserPreflightMessage(secure, 'attachment')).toBe('');
  });

  it('reads readiness for the current company and ignores failures', async () => {
    request.mockResolvedValueOnce(
      raw({ available: false, reason: 'not_configured' }, { available: true }),
    );
    let seen: CommunicationReadiness | null = null;
    function Probe({ company }: { company: string }) {
      seen = useCommunicationReadiness(company).readiness;
      return null;
    }
    const view = render(<Probe company="c1" />);
    await waitFor(() => expect(seen?.features.calls.available).toBe(false));
    expect(request).toHaveBeenCalledWith('c1', '/communication/readiness');
    request.mockRejectedValueOnce(new Error('offline'));
    view.rerender(<Probe company="c2" />);
    expect(seen).toBeNull();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(seen).toBeNull();
  });

  it('refreshes on window focus or visibility once the server cache window has passed', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    request.mockResolvedValueOnce(
      raw({ available: false, reason: 'unreachable' }, { available: true }),
    );
    let seen: CommunicationReadiness | null = null;
    function Probe() {
      seen = useCommunicationReadiness('c1').readiness;
      return null;
    }
    render(<Probe />);
    await waitFor(() => expect(seen?.features.calls.available).toBe(false));
    // Within the 5 s server cache a focus does not re-read.
    fireEvent.focus(window);
    expect(request).toHaveBeenCalledTimes(1);
    now += 5_000;
    request.mockResolvedValueOnce(raw({ available: true }, { available: true }));
    fireEvent.focus(window);
    await waitFor(() => expect(seen?.features.calls.available).toBe(true));
    expect(request).toHaveBeenCalledTimes(2);
    now += 5_000;
    request.mockResolvedValueOnce(
      raw({ available: false, reason: 'not_configured' }, { available: true }),
    );
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(seen?.features.calls.available).toBe(false));
    vi.restoreAllMocks();
  });
});

/** Connect's wiring: one hook feeds readiness and recheck to the gated controls. */
function ConnectedCalls({ command }: { command: unknown }) {
  const { readiness, recheck } = useCommunicationReadiness('co');
  return (
    <Calls
      conversation="c"
      command={command as never}
      readiness={readiness}
      onRecheck={recheck}
      capabilities={secure}
    />
  );
}
function ConnectedComposer() {
  const { readiness, recheck } = useCommunicationReadiness('co');
  return (
    <MediaComposer
      company="co"
      conversation="c"
      disabled={false}
      onSend={vi.fn()}
      readiness={readiness}
      onRecheck={recheck}
      capabilities={secure}
    />
  );
}

describe('re-checking a gated control', () => {
  it('re-reads readiness when a call control is pressed and proceeds once calling is back', async () => {
    let now = 2_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    request.mockResolvedValueOnce(
      raw({ available: false, reason: 'unreachable' }, { available: true }),
    );
    const call = { id: 'new-call', kind: 'audio', version: 1, state: 'active' };
    const send = vi.fn(async (path: string, _body?: unknown, method?: string) =>
      method === 'GET'
        ? { calls: [] }
        : path.endsWith('/calls')
          ? { id: call.id }
          : { token: 't', url: 'wss://x', call },
    );
    render(<ConnectedCalls command={send} />);
    const start = await screen.findByRole('button', { name: /Start audio call/ });
    await screen.findByRole('status', { name: /calls unavailable/i });
    expect(start.getAttribute('aria-disabled')).toBe('true');
    now += 5_000;
    request.mockResolvedValueOnce(raw({ available: true }, { available: true }));
    fireEvent.click(start);
    // The press re-read readiness, found calling back and started the call.
    await screen.findByRole('dialog', { name: 'Voice call' });
    expect(
      send.mock.calls.some(([path, , method]) => path.endsWith('/calls') && method !== 'GET'),
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Leave call' }));
    const again = await screen.findByRole('button', { name: /Start audio call/ });
    expect(again.getAttribute('aria-disabled')).toBeNull();
    expect(screen.queryByRole('status', { name: /calls unavailable/i })).toBeNull();
    vi.restoreAllMocks();
  });

  it('keeps a call control blocked when the re-check still reports it unavailable', async () => {
    request.mockResolvedValue(
      raw({ available: false, reason: 'not_configured' }, { available: true }),
    );
    const send = vi.fn(async () => ({ calls: [] }));
    render(<ConnectedCalls command={send} />);
    const start = await screen.findByRole('button', { name: /Start audio call/ });
    await screen.findByRole('status', { name: /calls unavailable/i });
    fireEvent.click(start);
    await waitFor(() => expect(request).toHaveBeenCalled());
    expect(send.mock.calls.some((call) => (call as unknown[])[2] !== 'GET')).toBe(false);
    expect(start.getAttribute('aria-disabled')).toBe('true');
  });

  it('re-enables attachment controls after a click re-check finds the scanner back', async () => {
    let now = 3_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    request.mockResolvedValueOnce(
      raw({ available: true }, { available: false, reason: 'unreachable' }),
    );
    render(<ConnectedComposer />);
    await screen.findByRole('status', { name: /attachments unavailable/i });
    const attach = screen.getByLabelText('Attach media');
    expect(attach.getAttribute('aria-disabled')).toBe('true');
    now += 5_000;
    request.mockResolvedValueOnce(raw({ available: true }, { available: true }));
    fireEvent.click(attach);
    await waitFor(() =>
      expect(screen.queryByRole('status', { name: /attachments unavailable/i })).toBeNull(),
    );
    expect(screen.getByLabelText('Attach media').getAttribute('aria-disabled')).toBeNull();
    expect(screen.getByLabelText('Attach media').hasAttribute('disabled')).toBe(false);
    vi.restoreAllMocks();
  });
});

describe('web call preflight', () => {
  const command = () =>
    vi.fn(async () => ({ calls: [{ id: 'live', kind: 'audio', version: 1, state: 'active' }] }));

  it('explains the HTTPS requirement instead of attempting capture on an insecure origin', async () => {
    const send = command();
    render(
      <Calls conversation="c" command={send as never} readiness={ready} capabilities={insecure} />,
    );
    const notice = await screen.findByRole('status', { name: /calls unavailable/i });
    expect(notice.textContent).toBe(insecureContextMessage);
    for (const name of ['Start audio call', 'Start video call', 'Join audio call']) {
      const button = await screen.findByRole('button', { name: new RegExp(name) });
      expect(button.hasAttribute('disabled')).toBe(true);
      expect(button.getAttribute('aria-describedby')).toBe(notice.id);
    }
    fireEvent.click(screen.getByRole('button', { name: /Start audio call/ }));
    expect(send.mock.calls.some((call) => (call as unknown[])[2] !== 'GET')).toBe(false);
  });

  it('shows server-reported calling unavailability and keeps calls enabled when ready', async () => {
    const notReady = parseCommunicationReadiness(
      raw({ available: false, reason: 'not_configured' }, { available: true }),
    );
    const view = render(
      <Calls
        conversation="c"
        command={command() as never}
        readiness={notReady}
        capabilities={secure}
      />,
    );
    expect((await screen.findByRole('status', { name: /calls unavailable/i })).textContent).toMatch(
      /not set up/,
    );
    // Server-side unavailability stays pressable so a press can re-check it.
    const gated = screen.getByRole('button', { name: /Start audio call/ });
    expect(gated.hasAttribute('disabled')).toBe(false);
    expect(gated.getAttribute('aria-disabled')).toBe('true');
    view.rerender(
      <Calls
        conversation="c"
        command={command() as never}
        readiness={ready}
        capabilities={secure}
      />,
    );
    await waitFor(() =>
      expect(screen.queryByRole('status', { name: /calls unavailable/i })).toBeNull(),
    );
    expect(screen.getByRole('button', { name: /Start audio call/ }).hasAttribute('disabled')).toBe(
      false,
    );
  });
});

describe('web attachment preflight', () => {
  const props = { company: 'co', conversation: 'c', disabled: false, onSend: vi.fn() };

  it('blocks pickers and recording with an HTTPS explanation before any digest or upload', () => {
    const digest = vi.fn();
    vi.stubGlobal('crypto', { subtle: { digest } });
    render(<MediaComposer {...props} readiness={ready} capabilities={insecure} />);
    const notice = screen.getByRole('status', { name: /attachments unavailable/i });
    expect(notice.textContent).toBe(insecureContextMessage);
    for (const name of ['Take photo', 'Choose photo or video', 'Attach media']) {
      const control = screen.getByLabelText(name);
      expect(control.hasAttribute('disabled')).toBe(true);
      expect(control.getAttribute('aria-describedby')).toBe(notice.id);
    }
    expect(screen.getByRole('button', { name: 'Record voice note' }).hasAttribute('disabled')).toBe(
      true,
    );
    expect(digest).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it('explains when the server cannot scan files', () => {
    const noScanner = parseCommunicationReadiness(
      raw({ available: true }, { available: false, reason: 'not_configured' }),
    );
    render(<MediaComposer {...props} readiness={noScanner} capabilities={secure} />);
    expect(screen.getByRole('status', { name: /attachments unavailable/i }).textContent).toMatch(
      /no file scanner/,
    );
    expect(screen.getByLabelText('Attach media').getAttribute('aria-disabled')).toBe('true');
  });

  it('keeps attachments available when the browser and server are ready', () => {
    render(<MediaComposer {...props} readiness={ready} capabilities={secure} />);
    expect(screen.queryByRole('status', { name: /attachments unavailable/i })).toBeNull();
    expect(screen.getByLabelText('Attach media').hasAttribute('disabled')).toBe(false);
    expect(screen.getByRole('button', { name: 'Record voice note' }).hasAttribute('disabled')).toBe(
      false,
    );
  });
});
