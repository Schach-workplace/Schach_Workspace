import { Button } from '@/components/ui/button';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LiveKitRoom,
  GridLayout,
  ParticipantTile,
  RoomAudioRenderer,
  ControlBar,
  isTrackReference,
  useIsMuted,
  useRemoteParticipants,
  useMaybeRoomContext,
  useTrackRefContext,
  useTracks,
} from '@livekit/components-react';
import { Phone } from 'lucide-react';
import { RoomEvent, Track } from 'livekit-client';
import {
  CALL_GONE_CODES,
  createCallReporter,
  type CallReportBody,
  type CallReporter,
} from '../../../shared/communication/callLifecycle';
import { Modal } from '../components/UI';
import { ApiError } from '../data/api';
import { holdWebCall } from './callPresence';
import { callStatusLabel } from '../../../shared/communication/callMedia';
import type { CallMediaSession, CallMediaState } from '../../../shared/communication/callMediaSession';
import { CallMediaMonitor, useCallRoomSetup } from './CallMedia';

// End refusals meaning the call is already over (missing, version moved on).
const CALL_GONE = [404, 409, 410];
import '@livekit/components-styles';
import '../styles/connect-dialogs.css';

export interface CallSummary {
  id: string;
  kind: string;
  version: number;
  state: string;
  createdBy?: string;
  /** T028 canonical phase and end reason (absent from older servers). */
  phase?: string;
  endReason?: string;
}

export interface CallConnection {
  token: string;
  url: string;
  call: CallSummary;
  canEnd?: boolean;
  /** T028: this device's answer reservation (absent from older servers). */
  participant?: { reservationId?: string; state?: string };
  /** The registered device the token was issued to (set by the client). */
  deviceId?: string;
  /** T029.01: ICE routes of the join grant (absent from older servers). */
  rtc?: unknown;
  /** T029.02: the prejoin decision (set by the client). */
  prejoin?: { audioOnly: boolean; warning: string };
}

/** Sends one participant report for the call (T028.02/.03). */
export type CallReport = (callId: string, body: CallReportBody) => Promise<unknown>;

const isGone = (e: unknown) => e instanceof ApiError && CALL_GONE_CODES.includes(e.code);

export function callReporterFor(connection: CallConnection, report?: CallReport) {
  const reservationId = connection.participant?.reservationId;
  if (!report || !connection.deviceId || !reservationId) return undefined;
  return createCallReporter(
    { deviceId: connection.deviceId, reservationId },
    (body) => report(connection.call.id, body),
    isGone,
  );
}

/**
 * Reports what this device observes, apart from signaling (which the server
 * sees at the transport gateway): local media published, the first remote
 * audio and video track, and reconnects.
 */
function LifecycleEvents({ reporter }: { reporter: CallReporter }) {
  const room = useMaybeRoomContext();
  useEffect(() => {
    if (!room) return;
    const published = () => void reporter.report('media_active');
    const subscribed = (track: { kind?: string }) => {
      if (track.kind === Track.Kind.Audio) void reporter.report('first_audio');
      else if (track.kind === Track.Kind.Video) void reporter.report('first_video');
    };
    const reconnecting = () => void reporter.report('reconnecting', 'network_lost');
    const reconnected = () => void reporter.report('media_active');
    room.on(RoomEvent.LocalTrackPublished, published);
    room.on(RoomEvent.TrackSubscribed, subscribed);
    room.on(RoomEvent.Reconnecting, reconnecting);
    room.on(RoomEvent.Reconnected, reconnected);
    return () => {
      room.off(RoomEvent.LocalTrackPublished, published);
      room.off(RoomEvent.TrackSubscribed, subscribed);
      room.off(RoomEvent.Reconnecting, reconnecting);
      room.off(RoomEvent.Reconnected, reconnected);
    };
  }, [room, reporter]);
  return null;
}

function VideoStage() {
  const tracks = useTracks([
    { source: Track.Source.Camera, withPlaceholder: true },
    { source: Track.Source.ScreenShare, withPlaceholder: false },
  ]);
  return (
    <GridLayout tracks={tracks} className="connect-call-video" aria-label="Call video feeds">
      <CallVideoTile />
    </GridLayout>
  );
}

function CallVideoTile() {
  const track = useTrackRefContext();
  const muted = useIsMuted(track);
  if (
    !track.participant.isLocal &&
    track.source === Track.Source.Camera &&
    (muted || !isTrackReference(track))
  ) {
    return (
      <div className="lk-participant-tile connect-call-camera-off">
        <span role="status">Their camera is off</span>
      </div>
    );
  }
  return <ParticipantTile />;
}

function RemoteCount({ onChange }: { onChange: (count: number) => void }) {
  const count = useRemoteParticipants().length;
  useEffect(() => onChange(count), [count, onChange]);
  return null;
}

/**
 * The in-call screen, shared by Connect and the global incoming-call host.
 * Until someone else joins, the caller's own call is still ringing: the
 * end action is then a cancel through the existing end route (T008.02).
 */
export default function CallRoom({
  connection,
  name,
  userId,
  onClose,
  onDisconnected,
  endCall,
  report,
}: {
  connection: CallConnection;
  name: string;
  userId: string;
  onClose: () => void;
  onDisconnected?: () => void;
  endCall: (call: CallSummary) => Promise<unknown>;
  report?: CallReport;
}) {
  // T028: one reporter per reservation; leaving (any way) is reported once.
  // The report callback may be a new function on every parent render; the
  // reporter (and its sequence) lives as long as the connection.
  const reportRef = useRef(report);
  reportRef.current = report;
  const canReport = !!report;
  const reporter = useMemo(
    () =>
      callReporterFor(
        connection,
        canReport ? (id, body) => reportRef.current!(id, body) : undefined,
      ),
    [connection, canReport],
  );
  const active = useRef<CallReporter | undefined>(undefined);
  useEffect(() => {
    active.current = reporter;
    // Deferred so a StrictMode remount (same reporter) does not read as a leave.
    return () => {
      active.current = undefined;
      setTimeout(() => {
        if (active.current !== reporter) void reporter?.report('left', 'app_closed');
      }, 0);
    };
  }, [reporter]);
  const leave = (reason: 'user_left' | 'disconnected') => {
    void reporter?.report('left', reason);
    onClose();
  };
  const [connected, setConnected] = useState(false);
  // T029: media supervision; "Connected" needs remote media, and a media
  // path that never connects is an actionable failure (QA-029-02).
  const media = useCallRoomSetup(connection.call.kind, connection.rtc);
  const mediaControl = useRef<CallMediaSession | undefined>(undefined);
  const [mediaState, setMediaState] = useState<CallMediaState>({
    connected: false,
    remoteMedia: false,
    reconnecting: false,
    failure: '',
    notice: '',
  });
  const failed = !!mediaState.failure;
  const failedRef = useRef(false);
  failedRef.current = failed;
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState('');
  // Someone else has been in the room at least once: no longer a ringing call.
  const [joined, setJoined] = useState(false);
  const onRemote = useCallback((count: number) => {
    if (count > 0) setJoined(true);
  }, []);
  useEffect(() => holdWebCall(), []);
  const video = connection.call.kind === 'video';
  const canEnd = connection.canEnd ?? (!!userId && connection.call.createdBy === userId);
  const ringing = connected && !!userId && connection.call.createdBy === userId && !joined;
  async function end() {
    if (ending) return;
    setEnding(true);
    setError('');
    try {
      await endCall(connection.call);
      reporter?.stop();
      onClose();
    } catch (e) {
      // Already ended, missed or declined elsewhere: the goal is met.
      if (e instanceof ApiError && CALL_GONE.includes(e.status)) {
        reporter?.stop();
        onClose();
      }
      else setError((e as Error).message);
    } finally {
      setEnding(false);
    }
  }
  const endLabel = ringing
    ? ending
      ? 'Cancelling call…'
      : 'Cancel call'
    : ending
      ? 'Ending call…'
      : 'End call for everyone';
  return (
    <Modal
      open
      title={video ? 'Video call' : 'Audio call'}
      description={name}
      onClose={() => leave('user_left')}
      className="connect-call-screen"
      showClose={false}
    >
      <LiveKitRoom
        token={connection.token}
        serverUrl={connection.url}
        // A failed join disconnects the room (T029, QA-029-02); the
        // explanation stays on screen until Leave.
        connect={!failed}
        audio
        // Audio first (T029.03): the camera is published by CallMediaMonitor
        // once the microphone is up.
        video={false}
        options={media.options}
        connectOptions={media.connectOptions}
        data-lk-theme="default"
        className="connect-call-room"
        onConnected={() => setConnected(true)}
        onDisconnected={() => {
          // A failed join stays on screen with its explanation until Leave.
          if (failedRef.current) return;
          leave('disconnected');
          onDisconnected?.();
        }}
        onError={(e) => {
          mediaControl.current?.connectError(e);
          setError(e.message);
        }}
      >
        <CallMediaMonitor
          kind={connection.call.kind}
          audioOnly={!!connection.prejoin?.audioOnly}
          rtc={media.rtc}
          reporter={reporter}
          onState={setMediaState}
          control={mediaControl}
        />
        <RoomAudioRenderer />
        {reporter && <LifecycleEvents reporter={reporter} />}
        <RemoteCount onChange={onRemote} />
        {video ? (
          <VideoStage />
        ) : (
          <div className="connect-call-audio">
            <span className="connect-call-avatar" aria-hidden="true">
              <Phone size={32} />
            </span>
          </div>
        )}
        <ControlBar
          variation="minimal"
          controls={{
            microphone: true,
            camera: video,
            screenShare: video,
            chat: false,
            leave: false,
          }}
        />
      </LiveKitRoom>
      <footer className="connect-call-footer">
        <div className="connect-call-status">
          <span role="status">
            {callStatusLabel({
              failed,
              reconnecting: mediaState.reconnecting,
              ringing,
              remoteMedia: mediaState.remoteMedia,
            })}
          </span>
          <span>Recording off</span>
          {!!(connection.prejoin?.warning || mediaState.notice) && !failed && (
            <p aria-live="polite" className="connect-hint">
              {mediaState.notice || connection.prejoin?.warning}
            </p>
          )}
          {!!(mediaState.failure || error) && (
            <p role="alert" className="connect-error">
              {mediaState.failure || error}
            </p>
          )}
        </div>
        <div className="connect-call-exit">
          <Button
            variant="secondary"
            size="workspace"
            className="button button-secondary"
            onClick={() => leave('user_left')}
          >
            Leave call
          </Button>
          {canEnd && (
            <Button
              className="button button-secondary connect-danger"
              disabled={ending}
              onClick={() => void end()}
            >
              {endLabel}
            </Button>
          )}
        </div>
      </footer>
    </Modal>
  );
}
