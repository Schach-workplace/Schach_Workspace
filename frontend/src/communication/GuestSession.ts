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
import { clearGuestRedemption, createGuestRedemption, guestRedemptionStorage, loadGuestRedemption } from './guestRedemption';
import { guestAnswerFor, guestErrorWords as errorText, guestWaitFor, type GuestAnswerKey, type GuestWait } from './GuestAnswers';

export type GuestPhase = 'loading' | 'join' | 'lobby' | 'call' | 'answer';
export type GuestMediaChoice = { audio: boolean; video: boolean };
type GuestRetry = () => void;
type GuestCall = <T>(path: string, body?: unknown, signal?: AbortSignal) => Promise<T>;

export interface GuestAnswerState {
  key: GuestAnswerKey;
  /** What the orange button does. Absent: no button. */
  retry?: GuestRetry;
  /** The page also tries by itself, this often. */
  pollMs?: number;
  retryAt?: number;
}

/** After this long without an answer of the host the page says so. */
export const GUEST_NO_ANSWER_MS = 5 * 60_000;
const OFFLINE_POLL_MS = 10_000;
const jitter = (ms: number) => ms + Math.random() * Math.min(1500, ms * 0.25);
const retryDelay = (error: unknown) =>
  error instanceof GuestRequestError ? error.retryAfterMs : null;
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
    <T,>(path: string, body?: unknown, signal?: AbortSignal) =>
      guestRequest<T>(fetchImpl, apiBase, path, body === undefined ? { signal } : { method: 'POST', body, signal }),
    [fetchImpl, apiBase],
  );

  // A page that is an answer is final for everything that was still under way.
  const epoch = useRef(0);
  const pendingRead = useRef<{ epoch: number; promise: Promise<GuestSession | null> } | null>(null);
  const checking = useRef(false);
  const redeeming = useRef(false);
  const retrySecret = useRef('');
  const redemptionStorage = useRef<string | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const applySession = useCallback((next: GuestSession) => {
    setSession((prior) => prior?.guest.id === next.guest.id && prior.guest.version > next.guest.version ? prior : next);
  }, []);
  const show = useCallback((key: GuestAnswerKey, more: Omit<GuestAnswerState, 'key'> = {}) => {
    epoch.current++;
    setConnection(null);
    setWait('');
    setError('');
    setAnswer({ key, ...more });
    setPhase('answer');
  }, []);

  const waitingSince = useRef(0);
  const begin = useCallback((next: GuestSession) => {
    epoch.current++;
    setSession(next);
    setAnswer(null);
    setError('');
    setJoinFailed(false);
    setReminded(false);
    setSilent(false);
    setAsks((n) => n + 1);
    waitingSince.current = Date.now();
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

  const refresh = useCallback(() => {
    const at = epoch.current;
    if (pendingRead.current?.epoch === at) return pendingRead.current.promise;
    const promise = (async () => {
      try {
        const next = parseGuestSession(await call<unknown>(guestPaths.session, undefined, AbortSignal.timeout(15_000)));
        if (at !== epoch.current) return null;
        if (!next) throw new GuestRequestError('The meeting could not be loaded.', 0, 'invalid');
        applySession(next);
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
    })();
    pendingRead.current = { epoch: at, promise };
    const clear = () => {
      if (pendingRead.current?.promise === promise) pendingRead.current = null;
    };
    void promise.then(clear, clear);
    return promise;
  }, [call, accessEnded, applySession]);

  // Looks at the link: what meeting it is and whether it is open. An older
  // server does not know this question; then the form asks without it.
  const check = useCallback(async function run(): Promise<void> {
    if (checking.current) return;
    checking.current = true;
    setBusy(true);
    let next: GuestPreview | null = null;
    try {
      if (retrySecret.current) {
        try {
          const recovered = parseGuestSession(await call<unknown>(guestPaths.redeem, {
            token: invite, retrySecret: retrySecret.current, recoverOnly: true,
          }, AbortSignal.timeout(35_000)));
          if (recovered) {
            clearGuestRedemption(redemptionStorage.current);
            retrySecret.current = '';
            return begin(recovered);
          }
        } catch (e) {
          if (!(e instanceof GuestRequestError) || e.status !== 404) throw e;
        }
      }
      next = parseGuestPreview(await call<unknown>(guestPaths.preview, { token: invite }, AbortSignal.timeout(35_000)));
    } catch (e) {
      const key = guestAnswerFor(e);
      if (key === 'expired') return show(key);
      if (key === 'tooManyTries') {
        const delay = jitter(retryDelay(e) ?? 900_000);
        return show(key, { retry: () => void run(), pollMs: delay, retryAt: Date.now() + delay });
      }
      if (key === 'offline' || key === 'serviceDown') return show(key, { retry: () => void run(), pollMs: OFFLINE_POLL_MS });
    } finally {
      checking.current = false;
      setBusy(false);
    }
    setPreview(next);
    if (next && next.state !== 'open') return show(PREVIEW_ANSWER[next.state], { retry: () => void run(), pollMs: next.pollAfterMs });
    setAnswer(null);
    setPhase('join');
  }, [call, invite, show, begin]);

  // First load: an invite is looked at; without one, an existing guest
  // session (a reload while waiting) continues, otherwise nothing.
  const start = useCallback(async function run(): Promise<void> {
    if (invite) {
      redemptionStorage.current = await guestRedemptionStorage(invite);
      retrySecret.current = loadGuestRedemption(redemptionStorage.current);
      if (mounted.current) return check();
      return;
    }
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

  const poll = session?.pollAfterMs ?? 3000;
  const live = phase === 'lobby' || phase === 'call';
  const waiting = phase === 'lobby' && session?.guest.state === 'waiting';
  // Waiting stays responsive. Connected participants and background pages
  // reconcile less often, and reconnecting clients request a fresh snapshot.
  useEffect(() => {
    if (!live) return;
    let stopped = false;
    let running = false;
    let failures = 0;
    let retryAt = 0;
    let timer: number;
    const interval = () => {
      if (document.hidden) return Math.max(15_000, poll);
      if (connected) return Math.max(8000, poll);
      if (waiting && Date.now() - waitingSince.current >= 60_000) return Math.max(6000, poll * 2);
      return poll;
    };
    const schedule = (ms: number) => {
      if (!stopped) timer = window.setTimeout(() => void again(), jitter(ms));
    };
    async function again() {
      if (running || stopped) return;
      window.clearTimeout(timer);
      if (Date.now() < retryAt) {
        schedule(retryAt - Date.now());
        return;
      }
      running = true;
      try {
        await refresh();
        failures = 0;
      } catch (error) {
        failures++;
        retryAt = Date.now() + Math.max(retryDelay(error) ?? 0, Math.min(60_000, poll * 2 ** Math.min(failures, 6)));
      } finally {
        running = false;
        schedule(Math.max(interval(), retryAt - Date.now()));
      }
    }
    const foreground = () => { if (!document.hidden) void again(); };
    schedule(interval());
    window.addEventListener('online', foreground);
    document.addEventListener('visibilitychange', foreground);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener('online', foreground);
      document.removeEventListener('visibilitychange', foreground);
    };
  }, [live, poll, connected, waiting, refresh]);

  useEffect(() => {
    if (phase !== 'answer' || !answer?.pollMs || !answer.retry) return;
    const timer = window.setTimeout(answer.retry, Math.max(0,
      answer.retryAt === undefined ? jitter(answer.pollMs) : answer.retryAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [phase, answer]);

  async function redeem() {
    if (redeeming.current) return;
    const found = { name: guestNameProblem(name), company: preview ? guestCompanyProblem(company) : '' };
    setProblems(found);
    if (found.name || found.company) return;
    redeeming.current = true;
    setBusy(true);
    setError('');
    try {
      // Older servers reject unrecognized request fields.
      if (preview?.retrySupported) retrySecret.current ||= createGuestRedemption(redemptionStorage.current);
      const body = {
        token: invite, displayName: name.trim(),
        ...(retrySecret.current ? { retrySecret: retrySecret.current } : {}),
        ...(preview && company.trim() ? { company: company.trim() } : {}),
      };
      const submit = () => call<unknown>(guestPaths.redeem, body, AbortSignal.timeout(45_000));
      let response: unknown;
      try {
        response = await submit();
      } catch (e) {
        // This response is sent before reserving an attempt or starting a write.
        // Transport timeouts and generic 503s have an unknown outcome.
        if (!(e instanceof GuestRequestError) || e.code !== 'guest_entry_busy') throw e;
        const delay = jitter(e.retryAfterMs ?? 1000);
        if (delay > 5000) throw e;
        await new Promise((resolve) => window.setTimeout(resolve, delay));
        if (!mounted.current) return;
        response = await submit();
      }
      if (!mounted.current) return;
      const next = parseGuestSession(response);
      if (!next) throw new GuestRequestError('The meeting could not be loaded.', 0, 'invalid');
      clearGuestRedemption(redemptionStorage.current);
      retrySecret.current = '';
      begin(next);
    } catch (e) {
      const key = guestAnswerFor(e);
      if (key === 'tooManyTries') {
        const delay = jitter(retryDelay(e) ?? 900_000);
        // A rejected queue or rate-limit request has not changed a guest.
        show(key, { retry: () => void check(), pollMs: delay, retryAt: Date.now() + delay });
      } else if (staysOnPage(key)) setError(errorText(e, 'The meeting link could not be used. Try again.'));
      else show(key, preview ? { retry: () => void check(), pollMs: preview.pollAfterMs } : { retry: () => void redeem() });
    } finally {
      redeeming.current = false;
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
      if (next) applySession(next);
      setReminded(true);
      waitingSince.current = Date.now();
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
    // An answer that was asked for before the disconnect may still name the old place.
    const older = pendingRead.current?.epoch === at ? pendingRead.current.promise : null;
    void Promise.resolve(older?.catch(() => null))
      .then(() => (at === epoch.current ? refresh() : null))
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
