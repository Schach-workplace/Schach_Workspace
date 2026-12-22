// T037: the web guest page (the primary guest path). A meeting link
// (`/#/meet?invite=cmg_…`) opens this page instead of the workspace. It never
// touches the member API client, store or session: guest requests go through
// guestRequest with the guest cookie only, so a refused guest credential can
// never look like a member's session ending, and nothing of the workspace is
// loaded for a guest.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { breakoutPaths, joinCallPlace, placeChanged } from '../../../shared/communication/breakouts';
import { BreakoutCountdown } from './BreakoutManager';
import {
  LiveKitRoom,
  GridLayout,
  RoomAudioRenderer,
  StartAudio,
  ControlBar,
  VideoTrack,
  isTrackReference,
  useLocalParticipant,
  useLocalParticipantPermissions,
  useTrackRefContext,
  useTracks,
} from '@livekit/components-react';
import { Track } from 'livekit-client';
import { ArrowRight, CalendarDays, Clock3, LogOut, MessageSquare, MicOff, ShieldCheck, UserRound, Video, VideoOff, X } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import './MeetingAccess.css';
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
import { createRejoinBudget, disconnectMayRejoin, mayPublishNow, tokenMayPublish, type RestoreAction } from '../../../shared/communication/callPermissions';
import { OwnMediaNotices } from './CallModerationBar';
import { CallShareControl } from '../calls/devices/CallShareControl';
import { initials } from '../../../shared/communication/callLayout';
import '@livekit/components-styles';
import '../styles/connect-dialogs.css';
import './GuestMeeting.css';

const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
const guestFetch: typeof fetch = (...args) => fetch(...args);

type Phase = 'loading' | 'join' | 'lobby' | 'call' | 'unavailable' | 'ended';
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
  return format.formatRange(new Date(session.meeting.startAt), new Date(session.meeting.endAt));
}

function GuestMeetingBrand() {
  return (
    <div className="guest-entry-brand">
      <img src="/meeting-brand.webp" width={36} height={36} alt="" />
      <span>Schach <strong>Workspace</strong></span>
      <span className="guest-entry-brand-service">Meetings</span>
    </div>
  );
}

function GuestMeetingDetails({ session }: { session: GuestSession }) {
  return (
    <dl className="guest-entry-details" aria-label="Meeting details">
      <div>
        <CalendarDays aria-hidden="true" />
        <div><dt>Meeting time (your local time)</dt><dd>{meetingTime(session)}</dd></div>
      </div>
      {session.meeting.organizerName && (
        <div>
          <UserRound aria-hidden="true" />
          <div><dt>Organizer</dt><dd>{session.meeting.organizerName}</dd></div>
        </div>
      )}
      {session.meeting.companyName && (
        <div>
          <ShieldCheck aria-hidden="true" />
          <div><dt>Workspace</dt><dd>{session.meeting.companyName}</dd></div>
        </div>
      )}
    </dl>
  );
}

/** A tile that shows a display name only: never a provider identity. */
function GuestTile() {
  const track = useTrackRefContext();
  const p = track.participant;
  const name = p.isLocal
    ? 'You'
    : isGuestIdentity(p.identity)
      ? p.name || 'Guest'
      : p.name || 'Participant';
  const screen = track.source === Track.Source.ScreenShare;
  const label = screen ? (p.isLocal ? 'Your screen' : `${name}'s screen`) : name;
  return (
    <div className="lk-participant-tile connect-guest-tile" aria-label={label} data-local={p.isLocal} data-source={track.source}>
      {isTrackReference(track) && !track.publication.isMuted ? <VideoTrack trackRef={track} /> : (
        <div className="guest-tile-placeholder">
          <Avatar className="guest-tile-avatar"><AvatarFallback>{initials(label)}</AvatarFallback></Avatar>
          <span>Camera off</span>
        </div>
      )}
      <span className="connect-guest-tile-name"><span>{label}</span>{!screen && !p.isMicrophoneEnabled && <MicOff size={14} role="img" aria-label="Microphone off" />}</span>
    </div>
  );
}

/** Remembers whether the guest's microphone and camera are on (T042). */
function GuestMedia({ onChange }: { onChange: (media: { audio: boolean; video: boolean }) => void }) {
  const { isMicrophoneEnabled: audio, isCameraEnabled: video } = useLocalParticipant();
  useEffect(() => {
    onChange({ audio, video });
  }, [audio, video, onChange]);
  return null;
}

function GuestStage({ video }: { video: boolean }) {
  const tracks = useTracks([
    { source: Track.Source.Camera, withPlaceholder: true },
    { source: Track.Source.ScreenShare, withPlaceholder: false },
  ]);
  const screens = tracks.filter((track) => track.source === Track.Source.ScreenShare && isTrackReference(track) && !track.publication.isMuted);
  const presented = screens.filter((track) => !track.participant.isLocal).at(-1) ?? screens.at(-1);
  const otherTiles = [...tracks.filter((track) => track.source === Track.Source.Camera), ...screens.filter((track) => track !== presented)];
  return (
    <div className="guest-meeting-media">
      {presented && (
        <GridLayout tracks={[presented]} className="guest-video-grid guest-share-stage" aria-label="Shared screen">
          <GuestTile />
        </GridLayout>
      )}
      <GridLayout tracks={otherTiles} className={`guest-video-grid${presented ? ' guest-video-previews' : ''}`} data-count={otherTiles.length} aria-label={video ? 'Meeting video' : 'Audio meeting participants'}>
        <GuestTile />
      </GridLayout>
    </div>
  );
}

function GuestShareControl({ connection, connected, stopped }: { connection: GuestCallConnection; connected: boolean; stopped?: boolean }) {
  const permissions = useLocalParticipantPermissions();
  const allowed = connection.call.kind === 'video' && !stopped && (permissions
    ? mayPublishNow(permissions, 'screen_share')
    : connection.publishSources?.includes('screen_share'));
  return <CallShareControl kind={connection.call.kind} publish={{ sources: allowed ? ['screen_share'] : [] }} connected={connected} direct />;
}

export default function GuestMeetingPage({
  fetchImpl = guestFetch,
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
  const [joinFailed, setJoinFailed] = useState(false);
  const [waitingForRoom, setWaitingForRoom] = useState(false);
  const [connection, setConnection] = useState<GuestCallConnection | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [toolsSection, setToolsSection] = useState<'chat' | 'activity'>('chat');
  const toolsButton = useRef<HTMLButtonElement>(null);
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
      if (e instanceof GuestRequestError && e.code === 'invite_unavailable') setPhase('unavailable');
    } finally {
      setBusy(false);
    }
  }

  // T042: the guest goes where the host has it: the main room, or one
  // breakout room. Its microphone and camera stay as they were.
  const media = useRef({ audio: false, video: false });
  const [connected, setConnected] = useState(false);
  const remember = useCallback((next: { audio: boolean; video: boolean }) => {
    media.current = next;
  }, []);
  const joining = useRef(false);
  const token = useRef('');
  const join = useCallback(async (mode: 'initial' | 'move' | 'reconnect' = 'initial') => {
    if (joining.current) return;
    joining.current = true;
    setBusy(true);
    setJoinFailed(false);
    setWaitingForRoom(false);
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
      });
      setConnected(false);
      token.current = joined.connection.token;
      setConnection({ ...joined.connection, place: joined.place });
      setPhase('call');
    } catch (e) {
      if (e instanceof GuestRequestError && e.status === 401) ended(e.message);
      else if (mode === 'initial' && e instanceof GuestRequestError && ['meeting_host_absent', 'meeting_not_started'].includes(e.code)) {
        setWaitingForRoom(true);
      }
      else {
        if (mode === 'reconnect') {
          setConnection(null);
          setPhase('lobby');
        }
        setJoinFailed(mode !== 'move');
        setError(errorText(e, mode === 'reconnect' ? 'The call could not be joined again. Retry.' : 'The call could not be joined. Retry.'));
      }
    } finally {
      joining.current = false;
      setBusy(false);
    }
  }, [call, ended, refresh]);

  const readyToJoin = phase === 'lobby' && session?.guest.state === 'admitted' && session.meeting.callActive;
  useEffect(() => {
    if (!readyToJoin || busy || joinFailed) return;
    // A meeting can be marked active before the host reaches the media room.
    const timer = window.setTimeout(() => void join(), waitingForRoom ? poll : 0);
    return () => window.clearTimeout(timer);
  }, [readyToJoin, busy, joinFailed, waitingForRoom, poll, join]);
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
    void refresh()
      .then((s) => {
        if (!s || (from.place && s.breakout && placeChanged(from.place, s.breakout))) return;
        returnToLobby();
      })
      .catch(returnToLobby);
  }

  function returnToLobby() {
    setConnection(null);
    setJoinFailed(true);
    setError('The connection ended. Retry if the meeting is still running.');
    setPhase('lobby');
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
  const inCall = phase === 'call' && !!connection;
  const canUseTools = (phase === 'lobby' || phase === 'call') && state === 'admitted';
  return (
    <main className={inCall ? 'guest-meeting guest-meeting-active' : 'guest-meeting guest-meeting-entry'} aria-labelledby="guest-meeting-title">
      {!inCall && <GuestMeetingBrand />}
      <header className="guest-meeting-header">
        <div className="guest-meeting-heading">
          <h1 id="guest-meeting-title">{session?.meeting.title ?? (phase === 'ended' ? 'Meeting ended' : phase === 'unavailable' ? 'Guest link unavailable' : 'Join a meeting')}</h1>
          {inCall && <Badge variant="outline" className="guest-status-badge">Guest</Badge>}
        </div>
        {session && inCall && (
          <p className="guest-meeting-meta">
            {session.meeting.companyName || session.meeting.organizerName}
          </p>
        )}
        {session && !inCall && <GuestMeetingDetails session={session} />}
        {!inCall && phase !== 'ended' && phase !== 'unavailable' && <p className="guest-meeting-note">
          <ShieldCheck size={18} aria-hidden="true" />
          Guests can participate in this meeting and use its meeting chat without a Workspace account.
        </p>}
        {inCall && <p className="guest-connection-state" role="status" data-connected={connected}>{connected ? 'Connected' : 'Connecting…'}</p>}
      </header>
      <div className={inCall ? 'guest-call-notices' : 'guest-entry-controls'}>
      {session?.meeting.recording && (
        <div role="status" className="connect-recording-banner connect-recording-live">
          <span className="connect-recording-dot" aria-hidden="true" />
          <strong>{session.meeting.recording === 'stopping' ? 'Recording is stopping' : 'Recording'}</strong>
          <span>{session.breakout?.place === 'room' ? 'The main meeting room is being recorded.' : 'This meeting is being recorded.'}</span>
        </div>
      )}
      {error && (
        <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>
      )}
      {phase === 'loading' && <Card className="guest-meeting-status"><p role="status">Loading meeting…</p></Card>}
      {phase === 'join' && (
        <FieldGroup
          as="form"
          className="guest-meeting-join"
          onSubmit={(event) => {
            event.preventDefault();
            void redeem();
          }}
        >
          <div className="guest-entry-card-heading">
            <span className="guest-lobby-icon" aria-hidden="true"><Video /></span>
            <h2>Enter your name</h2>
            <p>The organizer will see your request to join under this name.</p>
          </div>
          <Field>
            <FieldLabel htmlFor="guest-name">Your name</FieldLabel>
            <Input
              id="guest-name"
              value={name}
              maxLength={60}
              autoComplete="name"
              placeholder="Enter your full name"
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Button type="submit" variant="default" className="guest-entry-button" disabled={busy}>
            {busy ? 'Joining…' : 'Continue to the lobby'}
            {!busy && <ArrowRight size={18} aria-hidden="true" />}
          </Button>
        </FieldGroup>
      )}
      {phase === 'lobby' && session && (
        <Card as="section" className="guest-meeting-lobby" aria-label="Lobby">
          <div className="guest-entry-card-heading">
            <span className="guest-lobby-icon" aria-hidden="true">{state === 'waiting' ? <Clock3 /> : <Video />}</span>
            <h2 role="status">
              {state === 'waiting'
                ? 'Waiting for the organizer to let you in…'
                : !session.meeting.callActive || waitingForRoom
                  ? 'You are in. Waiting for the organizer to start the meeting…'
                  : joinFailed ? 'You can retry joining the call.' : 'Joining the meeting…'}
            </h2>
            <p>{joinFailed ? 'Use Retry join when you are ready.' : 'Keep this page open. You’ll enter automatically once you’re admitted and the meeting is ready.'}</p>
          </div>
          <div className="guest-entry-person">
            <Avatar className="guest-entry-avatar"><AvatarFallback>{initials(session.guest.displayName)}</AvatarFallback></Avatar>
            <div><p>Shown to others as</p><strong>{guestDisplayLabel(session.guest.displayName)}</strong></div>
          </div>
          <div className="guest-entry-media">
            {!media.current.audio && <MicOff size={17} aria-hidden="true" />}
            {!media.current.video && <VideoOff size={17} aria-hidden="true" />}
            <p>{media.current.audio || media.current.video ? 'Your media preferences will be restored where allowed.' : 'You’ll join with your microphone and camera off.'}</p>
          </div>
          <div className="guest-meeting-actions">
            {readyToJoin && joinFailed && (
              <Button variant="default" className="guest-entry-button" disabled={busy} onClick={() => void join()}>
                Retry join
              </Button>
            )}
            <Button
              variant="outline"
              className="guest-entry-button"
              disabled={busy}
              onClick={() => void leave()}
            >
              <LogOut size={17} aria-hidden="true" />
              Leave
            </Button>
          </div>
        </Card>
      )}
      {phase === 'ended' && <Card className="guest-meeting-status"><p className="guest-meeting-ended">You can close this page.</p></Card>}
      </div>
      <div className="guest-room-layout" data-active={inCall} data-tools-open={toolsOpen && canUseTools}>
        {inCall && connection && (
          <section className="guest-meeting-call" aria-label="Meeting call">
            <LiveKitRoom
              key={connection.token}
              token={connection.token}
              serverUrl={connection.url}
              connect
              audio={tokenMayPublish(connection.publishSources, 'microphone') && media.current.audio}
              video={connection.call.kind === 'video' && tokenMayPublish(connection.publishSources, 'camera') && media.current.video}
              data-lk-theme="default"
              className="guest-call-room"
              onConnected={() => setConnected(true)}
              onDisconnected={(reason) => disconnected(connection, reason)}
              onError={(e) => {
                if (!joining.current) setError(e.message);
              }}
            >
              <RoomAudioRenderer />
              {connected && <GuestMedia onChange={remember} />}
              {session?.breakout?.open && (
                <div className="breakout-panel">
                  <p>
                    <strong>{session.breakout.place === 'room' ? `Breakout room: ${session.breakout.roomName}` : 'Main room'}</strong>
                  </p>
                  <BreakoutCountdown view={session.breakout} />
                  {session.breakout.announcements[0] && (
                    <p role="status" className="breakout-note">
                      <strong>{session.breakout.announcements[0].authorName}:</strong> {session.breakout.announcements[0].text}
                    </p>
                  )}
                </div>
              )}
              <OwnMediaNotices me={session?.moderation} busy={busy} restore={restore} />
              <GuestStage video={connection.call.kind === 'video'} />
              <footer className="guest-call-dock" aria-label="Call controls">
                <ControlBar
                  variation="minimal"
                  controls={{ microphone: true, camera: connection.call.kind === 'video', screenShare: false, chat: false, leave: false, settings: false }}
                />
                <GuestShareControl connection={connection} connected={connected} stopped={session?.moderation?.shareStopped} />
                <StartAudio label="Enable meeting audio" className="lk-button guest-dock-button" />
                {canUseTools && <Button ref={toolsButton} variant="outline" className="guest-dock-button" aria-label="Meeting tools" aria-expanded={toolsOpen} aria-controls="guest-meeting-tools" onClick={() => setToolsOpen((open) => !open)}>
                  <MessageSquare data-icon="inline-start" aria-hidden="true" /><span>Tools</span>
                </Button>}
                <Button variant="destructive" className="guest-dock-button guest-leave-button" aria-label="Leave meeting" disabled={busy} onClick={() => void leave()}>
                  <LogOut data-icon="inline-start" aria-hidden="true" /><span>Leave</span>
                </Button>
              </footer>
            </LiveKitRoom>
          </section>
        )}
        {canUseTools && (
          <aside className="guest-meeting-live" id="guest-meeting-tools" aria-label="Meeting tools" hidden={inCall && !toolsOpen}>
            <div className="guest-tools-heading">
              <h2>Meeting tools</h2>
              {inCall && <Button variant="ghost" size="icon" aria-label="Close meeting tools" onClick={() => { setToolsOpen(false); toolsButton.current?.focus(); }}><X /></Button>}
            </div>
            <div className="guest-tools-switch" role="group" aria-label="Choose meeting tools">
              <Button variant={toolsSection === 'chat' ? 'secondary' : 'ghost'} aria-pressed={toolsSection === 'chat'} onClick={() => setToolsSection('chat')}><MessageSquare data-icon="inline-start" />Chat</Button>
              <Button variant={toolsSection === 'activity' ? 'secondary' : 'ghost'} aria-pressed={toolsSection === 'activity'} onClick={() => setToolsSection('activity')}><UserRound data-icon="inline-start" />Activity</Button>
            </div>
            <MeetingLivePanel transport={liveTransport} target={GUEST_TARGET} section={toolsSection} />
          </aside>
        )}
      </div>
    </main>
  );
}
