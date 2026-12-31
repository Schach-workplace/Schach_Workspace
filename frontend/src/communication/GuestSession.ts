// T037: the session of the web guest page, without any look. It never touches
// the member API client, store or session: guest requests go through
// guestRequest with the guest cookie only, so a refused guest credential can
// never look like a member's session ending.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { breakoutPaths, joinCallPlace, placeChanged } from '../../../shared/communication/breakouts';
import {
  GuestRequestError,
  guestCompanyProblem,
  guestInviteFromHash,
  guestNameProblem,
  guestPaths,
  guestRequest,
  parseGuestPreview,
  parseGuestSession,
  type GuestCallConnection,
  type GuestPreview,
  type GuestSession,
  type GuestState,
} from '../../../shared/communication/meetingGuests';
import { guestLivePaths, meetingLiveErrorText, parseMeetingLiveView, type MeetingLiveTransport } from '../../../shared/communication/meetingLive';
import { moderationPaths } from '../../../shared/communication/meetingModeration';
import { createRejoinBudget, disconnectMayRejoin, type RestoreAction } from '../../../shared/communication/callPermissions';
import { guestAnswerFor, guestErrorWords as errorText, guestWaitFor, type GuestAnswerKey, type GuestWait } from './GuestAnswers';

export type GuestPhase = 'loading' | 'join' | 'lobby' | 'call' | 'answer';
export type GuestMediaChoice = { audio: boolean; video: boolean };
type GuestRetry = () => void;
type GuestCall = <T>(path: string, body?: unknown) => Promise<T>;

export interface GuestAnswerState {
  key: GuestAnswerKey;
  /** What the orange button does. Absent: no button. */
  retry?: GuestRetry;
  /** The page also tries by itself, this often. */
  pollMs?: number;
}

/** After this long without an answer of the host the page says so. */
export const GUEST_NO_ANSWER_MS = 5 * 60_000;
const OFFLINE_POLL_MS = 10_000;
const PREVIEW_ANSWER = { too_early: 'early', locked: 'locked', full: 'full' } as const;

/** Answers that keep the page the guest is on, with a message on it. */
const staysOnPage = (key: GuestAnswerKey) => key === 'offline' || key === 'unknown';

export function useGuestSession({ fetchImpl, apiBase }: { fetchImpl: typeof fetch; apiBase: string }) {
  // The invite is read once and removed from the address bar at once, so it
  // is not kept in history, bookmarks or screenshots of the URL.
  const [invite] = useState(() => guestInviteFromHash(window.location.hash));
  useEffect(() => {
    if (window.location.hash !== '#/meet')
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/meet`);
  }, []);
  const [phase, setPhase] = useState<GuestPhase>('loading');
  const [answer, setAnswer] = useState<GuestAnswerState | null>(null);
  const [preview, setPreview] = useState<GuestPreview | null>(null);
  const [session, setSession] = useState<GuestSession | null>(null);
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [problems, setProblems] = useState({ name: '', company: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const [joinFailed, setJoinFailed] = useState(false);
  const [wait, setWait] = useState<GuestWait>('');
  const [connection, setConnection] = useState<GuestCallConnection | null>(null);
  const [connected, setConnected] = useState(false);
  const [silent, setSilent] = useState(false);
  const [asks, setAsks] = useState(0);
  const [reminded, setReminded] = useState(false);
  const [letIn, setLetIn] = useState(false);

  const call = useCallback<GuestCall>(
    <T,>(path: string, body?: unknown) =>
      guestRequest<T>(fetchImpl, apiBase, path, body === undefined ? {} : { method: 'POST', body }),
    [fetchImpl, apiBase],
  );

  // A page that is an answer is final for everything that was still under way.
  const epoch = useRef(0);
  const show = useCallback((key: GuestAnswerKey, more: Omit<GuestAnswerState, 'key'> = {}) => {
    epoch.current++;
    setConnection(null);
    setWait('');
    setError('');
    setAnswer({ key, ...more });
    setPhase('answer');
  }, []);

  const begin = useCallback((next: GuestSession) => {
    setSession(next);
    setAnswer(null);
    setError('');
    setJoinFailed(false);
    setReminded(false);
    setSilent(false);
    setAsks((n) => n + 1);
    setPhase('lobby');
  }, []);

  const askAgain = useCallback(async function run(): Promise<void> {
    setBusy(true);
    setError('');
    try {
      const next = parseGuestSession(await call<unknown>(guestPaths.askAgain, {}));
      if (!next) throw new GuestRequestError('The meeting could not be loaded.', 0, 'invalid');
      begin(next);
    } catch (e) {
      const key = guestAnswerFor(e);
      if (staysOnPage(key)) setError(errorText(e, 'That did not work. Try again.'));
      else show(key, { retry: () => void run() });
    } finally {
      setBusy(false);
    }
  }, [call, begin, show]);

  /** The guest's own access ended (401): the reason, when the server tells it. */
  const accessEnded = useCallback((e: GuestRequestError) => {
    setSession(null);
    show(guestAnswerFor(e), e.ended?.canAskAgain ? { retry: () => void askAgain() } : {});
  }, [show, askAgain]);

  const refresh = useCallback(async () => {
    const at = epoch.current;
    try {
      const next = parseGuestSession(await call<unknown>(guestPaths.session));
      if (at !== epoch.current) return null;
      if (!next) throw new GuestRequestError('The meeting could not be loaded.', 0, 'invalid');
      setSession(next);
      setOffline(false);
      return next;
    } catch (e) {
      if (at !== epoch.current) return null;
      if (e instanceof GuestRequestError && e.status === 401) {
        accessEnded(e);
        return null;
      }
      setOffline(guestAnswerFor(e) === 'offline');
      throw e;
    }
  }, [call, accessEnded]);

  // Looks at the link: what meeting it is and whether it is open. An older
  // server does not know this question; then the form asks without it.
  const check = useCallback(async function run(): Promise<void> {
    setBusy(true);
    let next: GuestPreview | null = null;
    try {
      next = parseGuestPreview(await call<unknown>(guestPaths.preview, { token: invite }));
    } catch (e) {
      const key = guestAnswerFor(e);
      if (key === 'expired') return show(key);
      if (key === 'offline') return show(key, { retry: () => void run(), pollMs: OFFLINE_POLL_MS });
    } finally {
      setBusy(false);
    }
    setPreview(next);
    if (next && next.state !== 'open') return show(PREVIEW_ANSWER[next.state], { retry: () => void run(), pollMs: next.pollAfterMs });
    setAnswer(null);
    setPhase('join');
  }, [call, invite, show]);

  // First load: an invite is looked at; without one, an existing guest
  // session (a reload while waiting) continues, otherwise nothing.
  const start = useCallback(async function run(): Promise<void> {
    if (invite) return check();
    try {
      const next = await refresh();
      if (next) begin(next);
    } catch (e) {
      const key = guestAnswerFor(e);
      show(key, { retry: () => void run(), ...(key === 'offline' ? { pollMs: OFFLINE_POLL_MS } : {}) });
    }
  }, [invite, check, refresh, begin, show]);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void start();
  }, [start]);

  // The lobby (and the call) re-check the guest's access on every poll: a
  // removal, revocation or cancellation ends the page within one interval.
  const poll = session?.pollAfterMs ?? 3000;
  const live = phase === 'lobby' || phase === 'call';
  useEffect(() => {
    if (!live) return;
    const again = () => void refresh().catch(() => undefined);
    const timer = window.setInterval(again, poll);
    window.addEventListener('online', again);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', again);
    };
  }, [live, poll, refresh]);

  // Too early, locked, full or no internet: the page changes by itself.
  useEffect(() => {
    if (phase !== 'answer' || !answer?.pollMs || !answer.retry) return;
    const again = answer.retry;
    const timer = window.setInterval(again, answer.pollMs);
    window.addEventListener('online', again);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', again);
    };
  }, [phase, answer]);

  async function redeem() {
    const found = { name: guestNameProblem(name), company: preview ? guestCompanyProblem(company) : '' };
    setProblems(found);
    if (found.name || found.company) return;
    setBusy(true);
    setError('');
    try {
      // An older server refuses a request with a company in it.
      const body = { token: invite, displayName: name.trim(), ...(preview && company.trim() ? { company: company.trim() } : {}) };
      const next = parseGuestSession(await call<unknown>(guestPaths.redeem, body));
      if (!next) throw new GuestRequestError('The meeting could not be loaded.', 0, 'invalid');
      begin(next);
    } catch (e) {
      const key = guestAnswerFor(e);
      if (staysOnPage(key)) setError(errorText(e, 'The meeting link could not be used. Try again.'));
      else show(key, preview ? { retry: () => void check(), pollMs: preview.pollAfterMs } : { retry: () => void redeem() });
    } finally {
      setBusy(false);
    }
  }

  // --- Waiting for the host -----------------------------------------------------

  const state = session?.guest.state;
  const before = useRef<GuestState | undefined>(undefined);
  useEffect(() => {
    if (before.current === 'waiting' && state === 'admitted') setLetIn(true);
    before.current = state;
  }, [state]);

  useEffect(() => {
    if (phase !== 'lobby' || state !== 'waiting') return;
    const timer = window.setTimeout(() => setSilent(true), GUEST_NO_ANSWER_MS);
    return () => window.clearTimeout(timer);
  }, [phase, state, asks]);

  async function remind() {
    setBusy(true);
    setError('');
    try {
      const next = parseGuestSession(await call<unknown>(guestPaths.remind, {}));
      if (next) setSession(next);
      setReminded(true);
      setSilent(false);
      setAsks((n) => n + 1);
    } catch (e) {
      if (e instanceof GuestRequestError && e.status === 401) accessEnded(e);
      else if (e instanceof GuestRequestError && e.code === 'guest_not_waiting') void refresh().catch(() => undefined);
      else setError(errorText(e, 'That did not work. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  // --- The call ------------------------------------------------------------------

  // T042: the guest goes where the host has it: the main room, or one
  // breakout room. Its microphone and camera stay as they were; at first they
  // are what the guest chose before asking, which is off unless switched on.
  const media = useRef<GuestMediaChoice>({ audio: false, video: false });
  const [choice, setChoice] = useState<GuestMediaChoice>(media.current);
  const remember = useCallback((next: GuestMediaChoice) => {
    media.current = next;
    setChoice(next);
  }, []);
  const joining = useRef(false);
  const token = useRef('');
  const rejoin = useCallback(() => {
    setAnswer(null);
    setError('');
    setJoinFailed(false);
    setPhase('lobby');
  }, []);
  const join = useCallback(async (mode: 'initial' | 'move' | 'reconnect' = 'initial') => {
    if (joining.current) return;
    joining.current = true;
    const at = epoch.current;
    setBusy(true);
    setJoinFailed(false);
    setError('');
    try {
      const joined = await joinCallPlace<GuestCallConnection>({
        place: async () => {
          const now = await refresh();
          if (!now) throw new GuestRequestError('Your access to this meeting has ended.', 401, 'guest_session_ended');
          return now.breakout ?? null;
        },
        main: (follows) => call<GuestCallConnection>(guestPaths.callToken, follows ? { breakouts: true } : {}),
        room: (to) => call<GuestCallConnection>(breakoutPaths.guestToken, { roomId: to.roomId, generation: to.generation }),
        current: () => at === epoch.current,
      });
      if (at !== epoch.current) return;
      setConnected(false);
      setWait('');
      token.current = joined.connection.token;
      setConnection({ ...joined.connection, place: joined.place });
      setPhase('call');
    } catch (e) {
      if (at !== epoch.current) return;
      if (e instanceof GuestRequestError && e.status === 401) return accessEnded(e);
      if (mode === 'move') return setError(errorText(e, 'The call could not be joined. Try again.'));
      setConnection(null);
      const waits = guestWaitFor(e);
      const key = guestAnswerFor(e);
      if (!waits && !staysOnPage(key)) return show(key, { retry: rejoin });
      setPhase('lobby');
      setWait(waits);
      if (waits) return;
      setJoinFailed(true);
      setError(errorText(e, mode === 'reconnect' ? 'The call could not be joined again. Try again.' : 'The call could not be joined. Try again.'));
    } finally {
      joining.current = false;
      setBusy(false);
    }
  }, [call, accessEnded, refresh, rejoin, show]);

  const readyToJoin = phase === 'lobby' && state === 'admitted' && !!session?.meeting.callActive;
  useEffect(() => {
    if (!readyToJoin || busy || joinFailed) return;
    // A meeting can be marked active before the host reaches the media room.
    const timer = window.setTimeout(() => void join(), wait ? poll : 0);
    return () => window.clearTimeout(timer);
  }, [readyToJoin, busy, joinFailed, wait, poll, join]);
  // Every poll says where the guest is. A failed move is tried again with
  // the next one.
  const here = connection?.place;
  useEffect(() => {
    if (phase === 'call' && here && session?.breakout && placeChanged(here, session.breakout)) void join('move');
  }, [phase, here, session, join]);

  // T039: a refused token (a host changed what the guest may publish) gets a
  // fresh one, for wherever the guest is now.
  const budget = useRef(createRejoinBudget()).current;
  function disconnected(from: GuestCallConnection, reason?: number) {
    if (token.current !== from.token || joining.current) return; // Moved: the old room's news.
    if (disconnectMayRejoin(reason) && budget.take()) {
      void join('reconnect');
      return;
    }
    const at = epoch.current;
    void refresh()
      .then((s) => {
        if (!s || (from.place && s.breakout && placeChanged(from.place, s.breakout))) return;
        backToLobby(s.meeting.callActive);
      })
      .catch((e: unknown) => {
        if (at !== epoch.current) return;
        backToLobby(!guestWaitFor(e));
        setWait(guestWaitFor(e));
      });
  }

  // The host closed the call: wait for the next one. The connection was cut
  // while the call goes on: the guest decides.
  function backToLobby(callRuns: boolean) {
    setConnection(null);
    setJoinFailed(callRuns);
    setError(callRuns ? 'The connection ended. Try again if the meeting is still running.' : '');
    setPhase('lobby');
  }

  // One function for the whole meeting: LiveKitRoom connects again for a new
  // one, and that stops a repair of the link that is under way.
  const failed = useCallback((e: Error) => {
    if (joining.current) return; // A refused token is replaced by itself.
    setError(
      /^(Not|Overconstrained)/.test(e.name)
        ? 'The microphone or camera did not start. Check the settings of this site in your browser.'
        : 'The connection to the meeting did not work.',
    );
  }, []);

  // T039: the guest lifts a host's restriction on itself (consent); the
  // server answers whether the audio lock allows it.
  async function restore(action: RestoreAction) {
    setBusy(true);
    setError('');
    try {
      await call(moderationPaths.guestMedia, { action: action === 'unmute_self' ? 'unmute' : 'start_video' });
      await refresh();
      return true;
    } catch (e) {
      setError(errorText(e, 'That did not work. Try again.'));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    setBusy(true);
    try {
      await call(guestPaths.leave, {});
    } catch {
      // Already ended: the goal is met.
    } finally {
      setBusy(false);
      setSession(null);
      show('left');
    }
    // Coming back needs a link that still works.
    if (!preview) return;
    const at = epoch.current;
    const again = await call<unknown>(guestPaths.preview, { token: invite }).then(parseGuestPreview, () => null);
    if (again?.state === 'open' && at === epoch.current) setAnswer({ key: 'left', retry: () => setPhase('join') });
  }

  return {
    phase, answer, preview, session, name, company, problems, error, busy, offline, wait, joinFailed, silent, reminded, letIn,
    connection, connected, choice, media, call,
    setName, setCompany, setConnected, setError, setLetIn, remember, redeem, remind, join, disconnected, failed, restore, leave,
  };
}

export type GuestSessionState = ReturnType<typeof useGuestSession>;

/**
 * T040: the admitted guest's meeting chat, hand, reactions and polls go
 * through the same guest-only requests. The panel under "More" reads the live
 * meeting; the hand on the call controls listens to what it reads.
 */
export function useGuestLive(call: GuestCall) {
  const [handUp, setHandUp] = useState(false);
  const changes = useRef(0);
  const transport = useMemo<MeetingLiveTransport>(
    () => ({
      get: async (path) => {
        const at = changes.current;
        const raw = await call<unknown>(path);
        const view = parseMeetingLiveView(raw);
        // An answer from before the last press would show the old hand.
        if (view && at === changes.current) setHandUp(view.hands.some((hand) => hand.mine));
        return raw;
      },
      post: async (path, body) => {
        const out = await call<unknown>(path, body);
        if (path === guestLivePaths.raise || path === guestLivePaths.lower) {
          changes.current++;
          setHandUp(path === guestLivePaths.raise);
        }
        return out;
      },
    }),
    [call],
  );
  /** Resolves to "" or to the words for what went wrong. */
  const toggleHand = useCallback(async () => {
    try {
      await transport.post(handUp ? guestLivePaths.lower : guestLivePaths.raise, {});
      return '';
    } catch (e) {
      return meetingLiveErrorText(e instanceof GuestRequestError ? e.code : '', errorText(e, 'That did not work. Try again.'));
    }
  }, [transport, handUp]);
  return { transport, handUp, toggleHand };
}
