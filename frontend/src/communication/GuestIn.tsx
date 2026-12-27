// The guest in the meeting: the people, and one row of round buttons with
// Leave as the last one. Notices float over the picture, one at a time.
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import {
  GridLayout,
  LiveKitRoom,
  RoomAudioRenderer,
  StartAudio,
  VideoTrack,
  isTrackReference,
  useConnectionState,
  useIsSpeaking,
  useLocalParticipant,
  useLocalParticipantPermissions,
  useMaybeRoomContext,
  useTrackRefContext,
  useTracks,
} from '@livekit/components-react';
import { ConnectionState, RoomEvent, Track } from 'livekit-client';
import { Check, Ellipsis, Hand, Mic, MicOff, MonitorUp, PhoneOff, TriangleAlert, Video, VideoOff, type LucideIcon } from 'lucide-react';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { callDropReason } from '../../../shared/communication/callReconnect';
import { initials } from '../../../shared/communication/callLayout';
import { LISTENER_TEXT, mayPublishNow, ownRestrictions, tokenMayPublish } from '../../../shared/communication/callPermissions';
import { isGuestIdentity, type GuestCallConnection } from '../../../shared/communication/meetingGuests';
import { CallDeviceControls } from '../calls/devices/CallDeviceControls';
import { CallShareControl } from '../calls/devices/CallShareControl';
import { BreakoutCountdown } from './BreakoutManager';
import { OwnMediaNotices, useRestoreMedia } from './CallModerationBar';
import { errorName, guestDeviceProblem, type GuestDevice } from './GuestAnswers';
import type { GuestMediaChoice, GuestSessionState } from './GuestSession';
import { GuestRecordingSign, recordingText } from './GuestWaiting';

const NOTICE_MS = 5000;

/** A tile that shows a display name only: never a provider identity. */
function GuestTile() {
  const track = useTrackRefContext();
  const p = track.participant;
  const speaking = useIsSpeaking(p);
  const guest = isGuestIdentity(p.identity);
  const name = p.isLocal ? 'You' : p.name || (guest ? 'Guest' : 'Participant');
  const screen = track.source === Track.Source.ScreenShare;
  const own = p.isLocal ? 'Your screen' : `${name}'s screen`;
  const label = screen ? own : p.isLocal || (guest && p.name) ? `${name}, guest` : name;
  return (
    <div className="lk-participant-tile connect-guest-tile" aria-label={label} data-local={p.isLocal} data-source={track.source} data-speaking={!screen && speaking}>
      {isTrackReference(track) && !track.publication.isMuted ? <VideoTrack trackRef={track} /> : (
        <div className="guest-tile-placeholder">
          <Avatar className="guest-tile-avatar"><AvatarFallback>{initials(p.isLocal ? p.name || 'You' : name)}</AvatarFallback></Avatar>
          <span className="sr-only">Camera off</span>
        </div>
      )}
      <span className="connect-guest-tile-name"><span>{label}</span>{!screen && !p.isMicrophoneEnabled && <MicOff size={16} role="img" aria-label="Microphone off" />}</span>
    </div>
  );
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

/** Tells the page about the room: the guest's own media, and a cut connection. */
function GuestRoomState({
  onMedia,
  onReconnecting,
  cutNow,
}: {
  onMedia: (media: GuestMediaChoice) => void;
  onReconnecting: (value: boolean) => void;
  /** The same, told at once: the end of the connection can come before the next drawing. */
  cutNow: RefObject<boolean>;
}) {
  const room = useMaybeRoomContext();
  const { isMicrophoneEnabled: audio, isCameraEnabled: video } = useLocalParticipant();
  const connection = useConnectionState();
  const reconnecting = connection === ConnectionState.Reconnecting || connection === ConnectionState.SignalReconnecting;
  useEffect(() => onMedia({ audio, video }), [audio, video, onMedia]);
  useEffect(() => {
    onReconnecting(reconnecting);
    return () => onReconnecting(false);
  }, [reconnecting, onReconnecting]);
  useEffect(() => {
    if (!room) return undefined;
    const cut = () => {
      cutNow.current = true;
    };
    const back = () => {
      cutNow.current = false;
    };
    room.on(RoomEvent.Reconnecting, cut).on(RoomEvent.SignalReconnecting, cut).on(RoomEvent.Reconnected, back);
    return () => {
      room.off(RoomEvent.Reconnecting, cut).off(RoomEvent.SignalReconnecting, cut).off(RoomEvent.Reconnected, back);
      back();
    };
  }, [room, cutNow]);
  return null;
}

/** Screen sharing and the choice of microphone, camera and speaker. Shown under "More". */
function GuestDeviceTools({ connection, connected, stopped }: { connection: GuestCallConnection; connected: boolean; stopped?: boolean }) {
  const permissions = useLocalParticipantPermissions();
  const video = connection.call.kind === 'video';
  const allowed = video && !stopped && (permissions
    ? mayPublishNow(permissions, 'screen_share')
    : connection.publishSources?.includes('screen_share'));
  return (
    <>
      <CallShareControl kind={connection.call.kind} publish={{ sources: allowed ? ['screen_share'] : [] }} connected={connected} />
      {/* A guest has no account: the choice of a device is not remembered. */}
      <CallDeviceControls userId="" video={video} />
    </>
  );
}

/** While the guest shares, the way to stop is always on the page. */
function GuestSharing() {
  const { isScreenShareEnabled, localParticipant } = useLocalParticipant();
  if (!isScreenShareEnabled) return null;
  return (
    <div className="guest-line">
      <MonitorUp size={20} aria-hidden="true" />
      <p role="status">You are sharing your screen</p>
      <Button className="guest-button guest-button-line" onClick={() => void localParticipant.setScreenShareEnabled(false).catch(() => undefined)}>Stop sharing</Button>
    </div>
  );
}

function GuestNotice({ icon: Icon, good, text, children }: { icon?: LucideIcon; good?: boolean; text: string; children?: ReactNode }) {
  return (
    <div className="guest-notice">
      {Icon ? <span className="guest-notice-icon" data-good={good || undefined} aria-hidden="true"><Icon /></span> : <span className="guest-recording-dot" aria-hidden="true" />}
      <p role={good ? 'status' : 'alert'}>{text}</p>
      {children}
    </div>
  );
}

function Control({ icon: Icon, word, does, off, danger, ...button }: {
  icon: LucideIcon;
  /** The state as a word, for example "Mic on". */
  word: string;
  /** What a press does, for a screen reader. */
  does?: string;
  off?: boolean;
  danger?: boolean;
  onClick: () => void;
  'aria-expanded'?: boolean;
  'aria-controls'?: string;
  'aria-label'?: string;
  ref?: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <Button className="guest-control" data-off={off || undefined} data-danger={danger || undefined} aria-label={does ? `${word}. ${does}` : undefined} {...button}>
      <span className="guest-control-circle" aria-hidden="true"><Icon /></span>
      <span>{word}</span>
    </Button>
  );
}

function GuestDock({ guest, video, handUp, onHand, onProblem, moreOpen, moreButton, onMore }: {
  guest: GuestSessionState;
  video: boolean;
  handUp: boolean;
  onHand: () => void;
  onProblem: (text: string) => void;
  moreOpen: boolean;
  moreButton: RefObject<HTMLButtonElement | null>;
  onMore: () => void;
}) {
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const publish = useRestoreMedia();
  const working = useRef(false);
  const me = guest.session?.moderation;

  async function toggle(device: GuestDevice) {
    if (working.current) return;
    working.current = true;
    onProblem('');
    const microphone = device === 'microphone';
    const on = microphone ? isMicrophoneEnabled : isCameraEnabled;
    try {
      if (!on && (microphone ? me?.audioMuted : me?.videoStopped)) {
        // The host turned it off: only the guest's own press lifts that.
        if (me?.listener) onProblem(LISTENER_TEXT);
        else if (microphone && !me?.canUnmute) onProblem('The host has not allowed participants to unmute.');
        else if (await guest.restore(microphone ? 'unmute_self' : 'start_video_self')) publish(microphone ? 'unmute_self' : 'start_video_self');
      } else if (microphone) await localParticipant.setMicrophoneEnabled(!on);
      else await localParticipant.setCameraEnabled(!on);
    } catch (e) {
      onProblem(guestDeviceProblem(errorName(e), device).replace(' You can join without it.', ''));
    } finally {
      working.current = false;
    }
  }

  return (
    <footer className="guest-call-dock" aria-label="Call controls">
      <Control icon={isMicrophoneEnabled ? Mic : MicOff} off={!isMicrophoneEnabled} word={isMicrophoneEnabled ? 'Mic on' : 'Mic off'} does={isMicrophoneEnabled ? 'Turn it off' : 'Turn it on'} onClick={() => void toggle('microphone')} />
      {video && <Control icon={isCameraEnabled ? Video : VideoOff} off={!isCameraEnabled} word={isCameraEnabled ? 'Video on' : 'Video off'} does={isCameraEnabled ? 'Turn it off' : 'Turn it on'} onClick={() => void toggle('camera')} />}
      <Control icon={Hand} off={handUp} word={handUp ? 'Lower hand' : 'Raise hand'} onClick={onHand} />
      <Control ref={moreButton} icon={Ellipsis} word="More" aria-expanded={moreOpen} aria-controls="guest-meeting-tools" onClick={onMore} />
      <Control icon={PhoneOff} danger word="Leave" aria-label="Leave meeting" onClick={() => !guest.busy && void guest.leave()} />
    </footer>
  );
}

export function GuestIn({ guest, connection, handUp, toggleHand, devicesSlot, moreOpen, moreButton, onMore }: {
  guest: GuestSessionState;
  connection: GuestCallConnection;
  handUp: boolean;
  toggleHand: () => Promise<string>;
  devicesSlot: HTMLElement | null;
  moreOpen: boolean;
  moreButton: RefObject<HTMLButtonElement | null>;
  onMore: () => void;
}) {
  const { session, connected, media, letIn, setLetIn, setError } = guest;
  const [reconnecting, setReconnecting] = useState(false);
  const cutNow = useRef(false);
  const [problem, setProblem] = useState('');
  const [recordingSeen, setRecordingSeen] = useState(false);
  const [closedRestriction, setClosedRestriction] = useState('');
  const video = connection.call.kind === 'video';
  const recording = session?.meeting.recording;
  const breakout = session?.breakout;
  const inRoom = breakout?.place === 'room';

  useEffect(() => {
    if (!letIn) return;
    const timer = window.setTimeout(() => setLetIn(false), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [letIn, setLetIn]);
  // Everyone is told once for each recording, also who joins during one.
  useEffect(() => {
    if (!recording) setRecordingSeen(false);
  }, [recording]);

  const restriction = ownRestrictions(session?.moderation).map((item) => item.text).join(' ');
  // The same words after the restriction was lifted are news again.
  useEffect(() => {
    if (!restriction) setClosedRestriction('');
  }, [restriction]);
  const error = guest.error || problem;
  const notice = recording && recording !== 'stopping' && !recordingSeen
    ? 'recording'
    : error ? 'error' : restriction && restriction !== closedRestriction ? 'restriction' : letIn ? 'letIn' : '';
  const cut = reconnecting || guest.offline;

  return (
    <section className="guest-meeting-call" aria-label="Meeting call">
      <header className="guest-in-heading">
        <div>
          <h1 id="guest-meeting-title" tabIndex={-1}>{session?.meeting.title}</h1>
          <p className="guest-connection-state" role="status" data-connected={connected && !cut}>
            {cut ? 'No connection. Trying again…' : connected ? 'You joined as a guest' : 'Connecting…'}
          </p>
        </div>
        {recording && <GuestRecordingSign state={recording} room={inRoom} short />}
      </header>
      {breakout?.open && (
        <div className="guest-line guest-breakout">
          <p role="status"><strong>{inRoom ? `Breakout room: ${breakout.roomName}` : 'Main room'}</strong></p>
          <BreakoutCountdown view={breakout} />
          {breakout.announcements[0] && (
            <p role="status">
              <strong>{breakout.announcements[0].authorName}:</strong> {breakout.announcements[0].text}
            </p>
          )}
        </div>
      )}
      <LiveKitRoom
        key={connection.token}
        token={connection.token}
        serverUrl={connection.url}
        connect
        audio={tokenMayPublish(connection.publishSources, 'microphone') && media.current.audio}
        video={video && tokenMayPublish(connection.publishSources, 'camera') && media.current.video}
        data-lk-theme="default"
        className="guest-call-room"
        onConnected={() => guest.setConnected(true)}
        onDisconnected={(reason) => guest.disconnected(connection, callDropReason(reason, cutNow.current))}
        onError={guest.failed}
      >
        <RoomAudioRenderer />
        {connected && <GuestRoomState onMedia={guest.remember} onReconnecting={setReconnecting} cutNow={cutNow} />}
        <GuestSharing />
        <div className="guest-stage">
          <GuestStage video={video} />
          <div className="guest-notices">
            {notice === 'recording' && (
              <GuestNotice text={recordingText(inRoom)}>
                <Button className="guest-button guest-button-main" onClick={() => setRecordingSeen(true)}>OK</Button>
                <Button className="guest-button guest-button-line" onClick={() => !guest.busy && void guest.leave()}>Leave</Button>
              </GuestNotice>
            )}
            {notice === 'error' && (
              <GuestNotice icon={TriangleAlert} text={error}>
                {!connected && <Button className="guest-button guest-button-main" onClick={() => void guest.join('reconnect')}>Try again</Button>}
                <Button className="guest-button guest-button-line" onClick={() => { setError(''); setProblem(''); }}>Close</Button>
              </GuestNotice>
            )}
            {/* Always mounted: it turns the device on once the provider allows it. */}
            <div className="guest-notice" hidden={notice !== 'restriction'}>
              <OwnMediaNotices me={session?.moderation} busy={guest.busy} restore={guest.restore} />
              <Button className="guest-button guest-button-line" onClick={() => setClosedRestriction(restriction)}>Close</Button>
            </div>
            {notice === 'letIn' && <GuestNotice icon={Check} good text="The host let you in" />}
          </div>
        </div>
        <StartAudio label="Turn on the sound" className="guest-button guest-button-main guest-sound" />
        <GuestDock
          guest={guest}
          video={video}
          handUp={handUp}
          onHand={() => void toggleHand().then(setProblem)}
          onProblem={setProblem}
          moreOpen={moreOpen}
          moreButton={moreButton}
          onMore={onMore}
        />
        {devicesSlot && createPortal(<GuestDeviceTools connection={connection} connected={connected} stopped={session?.moderation?.shareStopped} />, devicesSlot)}
      </LiveKitRoom>
    </section>
  );
}
