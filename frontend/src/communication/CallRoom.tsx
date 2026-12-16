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
import {
  CALL_DISCONNECT_REASON,
  bindNativeCallBridge,
  callMovedAway,
  callReconnectMessage,
  createCallReconnector,
  type CallMovedSource,
  type CallReconnectEnd,
  type CallReconnector,
  type CallRenewalBody,
  type NativeCallBridge,
} from '../../../shared/communication/callReconnect';
import { webCallBridge } from './callBridge';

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
  participant?: { reservationId?: string; state?: string; deviceEpoch?: number };
  /** The registered device the token was issued to (set by the client). */
  deviceId?: string;
  /** T029.01: ICE routes of the join grant (absent from older servers). */
  rtc?: unknown;
  /** T029.02: the prejoin decision (set by the client). */
  prejoin?: { audioOnly: boolean; warning: string };
}

/** Sends one participant report for the call (T028.02/.03). */
export type CallReport = (callId: string, body: CallReportBody) => Promise<unknown>;

/** T033: a new join grant on the same reservation (POST /calls/{call}/renew). */
export type CallRenew = (callId: string, body: CallRenewalBody) => Promise<CallConnection>;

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
  renew,
  bridge,
  moved,
}: {
  connection: CallConnection;
  name: string;
  userId: string;
  onClose: () => void;
  onDisconnected?: () => void;
  endCall: (call: CallSummary) => Promise<unknown>;
  report?: CallReport;
  /** T033: grant renewal after the provider session dropped. */
  renew?: CallRenew;
  /** T033: platform events (network, audio route); the browser's by default. */
  bridge?: NativeCallBridge;
  /** T033: this user's realtime call_moved frames (a handoff to another device). */
  moved?: CallMovedSource;
}) {
  // T028: one reporter per reservation; leaving (any way) is reported once.
  // The report callback may be a new function on every parent render; the
  // reporter (and its sequence) lives as long as the connection.
  const reportRef = useRef(report);
  reportRef.current = report;
  const canReport = !!report;
  // T033.04: the last packet loss seen in a stats sample, sent with a renewal.
  const lastLoss = useRef<number | undefined>(undefined);
  const reporter = useMemo(
    () =>
      callReporterFor(
        connection,
        canReport
          ? (id, body) => {
              if (typeof body.stats?.lossPermille === 'number') lastLoss.current = body.stats.lossPermille;
              return reportRef.current!(id, body);
            }
          : undefined,
      ),
    [connection, canReport],
  );
  // T033: the grant the room connects with; a renewal replaces it while the
  // reservation, reporter and sequence stay the same.
  const [grant, setGrant] = useState({ token: connection.token, url: connection.url, rtc: connection.rtc });
  const [renewing, setRenewing] = useState(false);
  const [reconnectEnd, setReconnectEnd] = useState<CallReconnectEnd | null>(null);
  const reconnectEndRef = useRef<CallReconnectEnd | null>(null);
  const everConnected = useRef(false);
  const closing = useRef(false);
  const renewRef = useRef(renew);
  renewRef.current = renew;
  const onEndRef = useRef<(end: CallReconnectEnd) => void>(() => {});
  const canRenew = !!renew;
  const platform = useMemo(() => bridge ?? webCallBridge(), [bridge]);
  // Created per mount (a StrictMode remount gets a fresh one, never a
  // disposed one) and read by the room handlers through the ref.
  const reconnectorRef = useRef<CallReconnector | undefined>(undefined);
  useEffect(() => {
    const reservationId = connection.participant?.reservationId;
    const deviceId = connection.deviceId;
    if (!canRenew || !deviceId || !reservationId) return undefined;
    const created = createCallReconnector<CallConnection>({
      callId: connection.call.id,
      renew: (cause) =>
        renewRef.current!(connection.call.id, {
          deviceId,
          reservationId,
          cause,
          ...(lastLoss.current === undefined ? {} : { lossPermille: lastLoss.current }),
        }),
      onGrant: (next) => setGrant({ token: next.token, url: next.url, rtc: next.rtc ?? connection.rtc }),
      onEnd: (end) => onEndRef.current(end),
      onDrop: () => {
        setRenewing(true);
        // The fresh connection reports media_active again after this.
        void reporter?.report('reconnecting', 'network_lost');
      },
      errorInfo: (e) => (e instanceof ApiError ? { status: e.status, code: e.code } : {}),
      bridge,
    });
    reconnectorRef.current = created;
    const unbind = bindNativeCallBridge(platform, created);
    return () => {
      unbind();
      created.dispose();
      if (reconnectorRef.current === created) reconnectorRef.current = undefined;
    };
  }, [connection, canRenew, reporter, bridge, platform]);
  // T033: the call moved to another of the person's devices: end quietly at
  // once instead of waiting for the provider removal and a renewal answer.
  const movedRef = useRef(moved);
  movedRef.current = moved;
  const hearsMoved = !!moved;
  useEffect(() => {
    if (!hearsMoved) return undefined;
    const own = {
      callId: connection.call.id,
      deviceId: connection.deviceId,
      deviceEpoch: connection.participant?.deviceEpoch,
    };
    return movedRef.current!((frame) => {
      if (!callMovedAway(frame, own) || closing.current) return;
      const reconnector = reconnectorRef.current;
      if (reconnector) reconnector.movedAway();
      else onEndRef.current('handed_off');
    });
  }, [connection, hearsMoved]);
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
    closing.current = true;
    reconnectorRef.current?.dispose();
    void reporter?.report('left', reason);
    onClose();
  };
  onEndRef.current = (end) => {
    setRenewing(false);
    if (end === 'handed_off') {
      // A quiet end: the person continues on the other device.
      reconnectEndRef.current = end;
      reporter?.stop();
      setReconnectEnd(end);
      return;
    }
    leave('disconnected');
    onDisconnected?.();
  };
  const [connected, setConnected] = useState(false);
  // T029: media supervision; "Connected" needs remote media, and a media
  // path that never connects is an actionable failure (QA-029-02). The
  // connect options follow a renewed grant (fresh relay credentials); the
  // media monitor keeps the first grant's routes so it is not remounted.
  const media = useCallRoomSetup(connection.call.kind, grant.rtc);
  const firstMedia = useCallRoomSetup(connection.call.kind, connection.rtc);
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
        token={grant.token}
        serverUrl={grant.url}
        // A failed join disconnects the room (T029, QA-029-02); the
        // explanation stays on screen until Leave. So does a handoff (T033).
        connect={!failed && !reconnectEnd}
        audio
        // Audio first (T029.03): the camera is published by CallMediaMonitor
        // once the microphone is up.
        video={false}
        options={media.options}
        connectOptions={media.connectOptions}
        data-lk-theme="default"
        className="connect-call-room"
        onConnected={() => {
          setConnected(true);
          everConnected.current = true;
          setRenewing(false);
          reconnectorRef.current?.connected();
        }}
        onDisconnected={(reason) => {
          // A failed join stays on screen with its explanation until Leave.
          if (failedRef.current || reconnectEndRef.current || closing.current) return;
          // T033: after a connection, a provider drop renews the grant on
          // the same reservation instead of leaving the call.
          const reconnector = reconnectorRef.current;
          if (everConnected.current && reconnector && reconnector.dropped(reason) === 'renew') return;
          leave('disconnected');
          onDisconnected?.();
        }}
        onError={(e) => {
          // T033: a renewed grant that cannot connect is the same drop.
          const reconnector = reconnectorRef.current;
          if (reconnector?.state === 'rejoining') {
            reconnector.dropped(CALL_DISCONNECT_REASON.JOIN_FAILURE);
            return;
          }
          mediaControl.current?.connectError(e);
          setError(e.message);
        }}
      >
        <CallMediaMonitor
          kind={connection.call.kind}
          audioOnly={!!connection.prejoin?.audioOnly}
          rtc={firstMedia.rtc}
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
            {reconnectEnd
              ? callReconnectMessage(reconnectEnd)
              : callStatusLabel({
                  failed,
                  reconnecting: mediaState.reconnecting || renewing,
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
            {reconnectEnd ? 'Close' : 'Leave call'}
          </Button>
          {canEnd && !reconnectEnd && (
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
