// T037: the web guest page (the primary guest path). A meeting link
// (`/#/meet?invite=cmg_…`) opens this page instead of the workspace. It never
// touches the member API client, store or session: guest requests go through
// guestRequest with the guest cookie only, so a refused guest credential can
// never look like a member's session ending, and nothing of the workspace is
// loaded for a guest.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LiveKitRoom,
  GridLayout,
  RoomAudioRenderer,
  ControlBar,
  VideoTrack,
  isTrackReference,
  useTrackRefContext,
  useTracks,
} from '@livekit/components-react';
import { Track } from 'livekit-client';
import { Button } from '@/components/ui/button';
import {
  GuestRequestError,
  guestDisplayLabel,
  guestInviteFromHash,
  guestNameProblem,
  guestPaths,
  guestRequest,
  isGuestIdentity,
  parseGuestSession,
  type GuestCallConnection,
  type GuestSession,
} from '../../../shared/communication/meetingGuests';
import { MeetingLivePanel } from './MeetingLivePanel';
import type { MeetingLiveTransport } from '../../../shared/communication/meetingLive';
import { moderationPaths } from '../../../shared/communication/meetingModeration';
import { createRejoinBudget, disconnectMayRejoin, tokenMayPublish, type RestoreAction } from '../../../shared/communication/callPermissions';
import { OwnMediaNotices } from './CallModerationBar';
import '@livekit/components-styles';
import '../styles/connect-dialogs.css';

const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

type Phase = 'loading' | 'join' | 'lobby' | 'call' | 'ended';
const GUEST_TARGET = { kind: 'guest' as const };

function errorText(e: unknown, fallback: string) {
  return e instanceof GuestRequestError ? e.message : fallback;
}

function meetingTime(session: GuestSession) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const format = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: zone,
  });
  const end = new Intl.DateTimeFormat(undefined, { timeStyle: 'short', timeZone: zone });
  return `${format.format(new Date(session.meeting.startAt))} – ${end.format(new Date(session.meeting.endAt))}`;
}

/** A tile that shows a display name only: never a provider identity. */
function GuestTile() {
  const track = useTrackRefContext();
  const p = track.participant;
  const label = p.isLocal
    ? 'You'
    : isGuestIdentity(p.identity)
      ? p.name || 'Guest'
      : p.name || 'Participant';
  return (
    <div className="lk-participant-tile connect-guest-tile">
      {isTrackReference(track) && <VideoTrack trackRef={track} />}
      <span className="connect-guest-tile-name">{label}</span>
    </div>
  );
}

function GuestStage({ video }: { video: boolean }) {
  const tracks = useTracks([{ source: Track.Source.Camera, withPlaceholder: true }]);
  if (!video) return null;
  return (
    <GridLayout tracks={tracks} className="connect-call-video" aria-label="Meeting video">
      <GuestTile />
    </GridLayout>
  );
}

export default function GuestMeetingPage({
  fetchImpl = (...args: Parameters<typeof fetch>) => fetch(...args),
  apiBase = API_BASE,
}: {
  fetchImpl?: typeof fetch;
  apiBase?: string;
}) {
  // The invite is read once and removed from the address bar at once, so it
  // is not kept in history, bookmarks or screenshots of the URL.
  const [invite] = useState(() => guestInviteFromHash(window.location.hash));
  useEffect(() => {
    if (window.location.hash !== '#/meet')
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/meet`);
  }, []);
  const [phase, setPhase] = useState<Phase>('loading');
  const [session, setSession] = useState<GuestSession | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [connection, setConnection] = useState<GuestCallConnection | null>(null);
  const call = useCallback(
    <T,>(path: string, body?: unknown) =>
      guestRequest<T>(fetchImpl, apiBase, path, body === undefined ? {} : { method: 'POST', body }),
    [fetchImpl, apiBase],
  );
  // T040: the admitted guest's meeting chat, hand, reactions and polls go
  // through the same guest-only requests.
  const liveTransport = useMemo<MeetingLiveTransport>(
    () => ({ get: (path) => call<unknown>(path), post: (path, body) => call<unknown>(path, body) }),
    [call],
  );
  const ended = useCallback((message: string) => {
    setConnection(null);
    setSession(null);
    setError(message);
    setPhase('ended');
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = parseGuestSession(await call<unknown>(guestPaths.session));
      if (!next) throw new GuestRequestError('The meeting could not be loaded.', 0, 'invalid');
      setSession(next);
      return next;
    } catch (e) {
      if (e instanceof GuestRequestError && e.status === 401) {
        ended(e.message);
        return null;
      }
      throw e;
    }
  }, [call, ended]);

  // First load: an invite means "ask for a name"; without one, an existing
  // guest session (a reload in the lobby) continues, otherwise nothing.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (invite) {
      setPhase('join');
      return;
    }
    refresh()
      .then((s) => s && setPhase('lobby'))
      .catch(() => ended('Open your meeting link to join.'));
  }, [invite, refresh, ended]);

  // The lobby (and the call) re-check the guest's access on every poll: a
  // removal, revocation or cancellation ends the page within one interval.
  const poll = session?.pollAfterMs ?? 3000;
  useEffect(() => {
    if (phase !== 'lobby' && phase !== 'call') return;
    const timer = window.setInterval(() => void refresh().catch(() => undefined), poll);
    return () => window.clearInterval(timer);
  }, [phase, poll, refresh]);

  async function redeem() {
    const problem = guestNameProblem(name);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const next = parseGuestSession(await call<unknown>(guestPaths.redeem, { token: invite, displayName: name.trim() }));
      if (!next) throw new GuestRequestError('The meeting could not be loaded.', 0, 'invalid');
      setSession(next);
      setPhase('lobby');
    } catch (e) {
      setError(errorText(e, 'The meeting link could not be used. Retry.'));
    } finally {
      setBusy(false);
    }
  }

  async function join() {
    setBusy(true);
    setError('');
    try {
      setConnection(await call<GuestCallConnection>(guestPaths.callToken, {}));
      setPhase('call');
    } catch (e) {
      if (e instanceof GuestRequestError && e.status === 401) ended(e.message);
      else setError(errorText(e, 'The call could not be joined. Retry.'));
    } finally {
      setBusy(false);
    }
  }

  // T039: the server no longer accepts the token in use (a host changed what
  // the guest may publish): get a fresh one and join again.
  const budget = useRef(createRejoinBudget()).current;
  const rejoining = useRef(false);
  async function rejoin() {
    rejoining.current = true;
    try {
      setConnection(await call<GuestCallConnection>(guestPaths.callToken, {}));
    } catch (e) {
      setConnection(null);
      const left = await refresh().catch(() => undefined);
      if (left === null) return; // The guest's access ended; the page says so.
      setPhase('lobby');
      setError(errorText(e, 'The call could not be joined again. Retry.'));
    } finally {
      rejoining.current = false;
    }
  }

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
      setError(errorText(e, 'That did not work. Retry.'));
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
      ended('You left the meeting.');
    }
  }

  const state = session?.guest.state;
  return (
    <main className="guest-meeting" aria-labelledby="guest-meeting-title">
      <header className="guest-meeting-header">
        <h1 id="guest-meeting-title">{session?.meeting.title ?? 'Join a meeting'}</h1>
        {session && (
          <p className="guest-meeting-meta">
            {meetingTime(session)}
            {session.meeting.organizerName && ` · Organizer ${session.meeting.organizerName}`}
            {session.meeting.companyName && ` · ${session.meeting.companyName}`}
          </p>
        )}
        <p className="guest-meeting-note">
          You are joining as a guest. You can only see and hear this meeting and use its meeting chat.
        </p>
      </header>
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
      {phase === 'loading' && <p role="status">Loading…</p>}
      {phase === 'join' && (
        <form
          className="guest-meeting-join"
          onSubmit={(event) => {
            event.preventDefault();
            void redeem();
          }}
        >
          <label htmlFor="guest-name">Your name</label>
          <input
            id="guest-name"
            value={name}
            maxLength={60}
            autoComplete="name"
            onChange={(event) => setName(event.target.value)}
          />
          <Button type="submit" className="button button-primary" disabled={busy}>
            {busy ? 'Joining…' : 'Continue to the lobby'}
          </Button>
        </form>
      )}
      {phase === 'lobby' && session && (
        <section className="guest-meeting-lobby" aria-label="Lobby">
          <p role="status">
            {state === 'waiting'
              ? 'Waiting for the organizer to let you in…'
              : session.meeting.callActive
                ? 'You are in. Join the call when you are ready.'
                : 'You are in. Waiting for the organizer to start the meeting…'}
          </p>
          <p>
            Shown to others as <strong>{guestDisplayLabel(session.guest.displayName)}</strong>
          </p>
          <div className="guest-meeting-actions">
            {state === 'admitted' && session.meeting.callActive && (
              <Button className="button button-primary" disabled={busy} onClick={() => void join()}>
                Join call
              </Button>
            )}
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              disabled={busy}
              onClick={() => void leave()}
            >
              Leave
            </Button>
          </div>
        </section>
      )}
      {phase === 'call' && connection && (
        <section className="guest-meeting-call" aria-label="Meeting call">
          <LiveKitRoom
            key={connection.token}
            token={connection.token}
            serverUrl={connection.url}
            connect
            audio={tokenMayPublish(connection.publishSources, 'microphone')}
            video={connection.call.kind === 'video' && tokenMayPublish(connection.publishSources, 'camera')}
            data-lk-theme="default"
            className="connect-call-room"
            onDisconnected={(reason) => {
              if (disconnectMayRejoin(reason) && budget.take()) {
                void rejoin();
                return;
              }
              setConnection(null);
              void refresh()
                .then((s) => s && setPhase('lobby'))
                .catch(() => setPhase('lobby'));
            }}
            onError={(e) => {
              if (!rejoining.current) setError(e.message);
            }}
          >
            <RoomAudioRenderer />
            <OwnMediaNotices me={session?.moderation} busy={busy} restore={restore} />
            <GuestStage video={connection.call.kind === 'video'} />
            <ControlBar
              variation="minimal"
              controls={{
                microphone: true,
                camera: connection.call.kind === 'video',
                screenShare: false,
                chat: false,
                leave: false,
              }}
            />
          </LiveKitRoom>
          <Button
            variant="secondary"
            size="workspace"
            className="button button-secondary"
            disabled={busy}
            onClick={() => void leave()}
          >
            Leave meeting
          </Button>
        </section>
      )}
      {(phase === 'lobby' || phase === 'call') && state === 'admitted' && (
        <section className="guest-meeting-live" aria-label="Meeting chat, hands and polls">
          <MeetingLivePanel transport={liveTransport} target={GUEST_TARGET} />
        </section>
      )}
      {phase === 'ended' && <p className="guest-meeting-ended">You can close this page.</p>}
    </main>
  );
}
