import { Button } from '@/components/ui/button';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LiveKitRoom,
  RoomAudioRenderer,
  ControlBar,
  useRemoteParticipants,
  useMaybeRoomContext,
} from '@livekit/components-react';
import { Phone } from 'lucide-react';
import {
  CALL_GONE_CODES,
  bindCallLifecycleRoom,
  callReporterForConnection,
  createCallReporterLifetime,
  type CallReportBody,
  type CallReportOptions,
  type CallReporter,
} from '../../../shared/communication/callLifecycle';
import { Modal } from '../components/UI';
import { ApiError } from '../data/api';
import { holdWebCall } from './callPresence';
import { callStatusLabel, isLocalMediaError } from '../../../shared/communication/callMedia';
import type { CallMediaSession, CallMediaState } from '../../../shared/communication/callMediaSession';
import { CallMediaMonitor, useCallRoomSetup } from './CallMedia';
import { CallDeviceControls } from '../calls/devices/CallDeviceControls';
import { CallShareControl } from '../calls/devices/CallShareControl';
import { CallStage } from '../calls/devices/CallStage';
import { isSessionCall, type PushToTalkInput } from '../../../shared/communication/huddles';
import { usePushToTalk, usePushToTalkKeyboard, usePushToTalkState, webPushToTalkInputs } from './pushToTalk';
import { deviceMicrophoneSwitch, type MicrophoneRoomLike } from '../calls/devices/microphoneSwitch';
import {
  CALL_DISCONNECT_REASON,
  bindNativeCallBridge,
  callMovedAway,
  callReconnectMessage,
  createCallReconnector,
  initialCallMediaIntent,
  trackCallMediaIntent,
  type CallMediaIntent,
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
  /** T034: "huddle" or "voice_room" for a session that rang nobody. */
  mode?: string;
  voiceRoomId?: string;
  sessionGeneration?: number;
  threadRootId?: string;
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
  /** T032: the sources the grant may publish (absent from older servers). */
  publish?: unknown;
}

/**
 * Sends one participant report for the call (T028.02/.03). `keepalive`
 * asks the transport to outlive the page (a leave on tab close).
 */
export type CallReport = (callId: string, body: CallReportBody, options?: CallReportOptions) => Promise<unknown>;

/** T033: a new join grant on the same reservation (POST /calls/{call}/renew). */
export type CallRenew = (callId: string, body: CallRenewalBody) => Promise<CallConnection>;

const isGone = (e: unknown) => e instanceof ApiError && CALL_GONE_CODES.includes(e.code);

/** Binds the LiveKit room of this call to the shared lifecycle reporter. */
function LifecycleEvents({ reporter }: { reporter: CallReporter }) {
  const room = useMaybeRoomContext();
  useEffect(() => (room ? bindCallLifecycleRoom(room, reporter) : undefined), [room, reporter]);
  return null;
}

/** Remembers what this device sends, so a renewed connection sends the same (T033). */
function MediaIntent({ intent }: { intent: CallMediaIntent }) {
  const room = useMaybeRoomContext();
  useEffect(() => (room ? trackCallMediaIntent(room, intent) : undefined), [room, intent]);
  return null;
}

/**
 * The call's microphone, camera and device controls, with push-to-talk for a
 * huddle or voice room (T034.04) where the platform supports it (`inputs`
 * non-empty). One microphone control at a time (batch 2 integration of T032
 * and T034): with push-to-talk on, the hold button and Space are the
 * microphone control and LiveKit's microphone toggle is hidden; with it off,
 * the toggle is back and the microphone reopens. Both go through T032's
 * device microphone switch (the selected input).
 */
function CallControlsBar({
  video,
  userId,
  inputs,
  onPushToTalk,
}: {
  video: boolean;
  userId: string;
  inputs: PushToTalkInput[];
  /** Push-to-talk was turned on or off (a renewal keeps the microphone closed, T033). */
  onPushToTalk: (enabled: boolean) => void;
}) {
  const room = useMaybeRoomContext() as unknown as MicrophoneRoomLike | undefined;
  const microphone = useMemo(() => (room && inputs.length > 0 ? deviceMicrophoneSwitch(room) : undefined), [room, inputs.length]);
  const controller = usePushToTalk(microphone);
  const { enabled, talking } = usePushToTalkState(controller);
  usePushToTalkKeyboard(controller, inputs.includes('keyboard'));
  useEffect(() => onPushToTalk(enabled), [enabled, onPushToTalk]);
  return (
    <>
      {controller && (
        <div className="connect-ptt" role="group" aria-label="Push to talk">
          <label className="connect-hint">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => void controller.setEnabled(e.target.checked, true)}
            />{' '}
            Push to talk{inputs.includes('keyboard') ? ' (hold Space)' : ''}
          </label>
          {enabled && inputs.includes('hold_button') && (
            <Button
              type="button"
              className={`button button-small ${talking ? 'button-primary' : 'button-secondary'}`}
              aria-pressed={talking}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture?.(e.pointerId);
                void controller.press();
              }}
              onPointerUp={() => void controller.release()}
              onPointerCancel={() => void controller.release()}
              onLostPointerCapture={() => void controller.release()}
            >
              {talking ? 'Talking…' : 'Hold to talk'}
            </Button>
          )}
        </div>
      )}
      <div className="connect-call-controls">
        <ControlBar
          variation="minimal"
          // Device choices are remembered per user by CallDeviceControls
          // (cleared at sign-out), not in LiveKit's unscoped localStorage.
          saveUserChoices={false}
          controls={{
            microphone: !enabled,
            camera: video,
            screenShare: false,
            chat: false,
            leave: false,
          }}
        />
        {/* T032.01: microphone, camera and speaker choice. */}
        <CallDeviceControls userId={userId} video={video} />
      </div>
    </>
  );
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
      callReporterForConnection(
        connection,
        canReport
          ? (id, body, options) => {
              if (typeof body.stats?.lossPermille === 'number') lastLoss.current = body.stats.lossPermille;
              return reportRef.current!(id, body, options);
            }
          : undefined,
        isGone,
      ),
    [connection, canReport],
  );
  // T033: the grant the room connects with; a renewal replaces it while the
  // reservation, reporter and sequence stay the same.
  const [renewed, setRenewed] = useState<{ of: CallConnection; token: string; url: string; rtc?: unknown; publish?: unknown; microphone: boolean; camera: boolean } | null>(null);
  const grant = renewed?.of === connection ? renewed : { ...connection, microphone: true, camera: false };
  const mediaIntent = useRef(initialCallMediaIntent()).current;
  const pushToTalkOn = useRef(false);
  const onPushToTalk = useCallback((enabled: boolean) => {
    pushToTalkOn.current = enabled;
  }, []);
  const [renewing, setRenewing] = useState(false);
  // While a renewal is on its way the room must not connect: LiveKitRoom
  // connects again on every render, and the old grant is still valid until the
  // renewal commits. The ref is read by the room's event handlers.
  const [awaitingGrant, setAwaitingGrant] = useState(false);
  const awaitingRef = useRef(false);
  const awaitGrant = useCallback((waiting: boolean) => {
    awaitingRef.current = waiting;
    setAwaitingGrant(waiting);
  }, []);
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
    awaitGrant(false);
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
      onGrant: (next) => {
        // The fresh connection sends what this device was sending: a muted
        // microphone stays muted, push-to-talk opens nothing by itself.
        setRenewed({
          of: connection,
          token: next.token,
          url: next.url,
          rtc: next.rtc ?? connection.rtc,
          publish: next.publish ?? connection.publish,
          microphone: mediaIntent.microphone && !pushToTalkOn.current,
          camera: mediaIntent.camera,
        });
        awaitGrant(false);
      },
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
  }, [connection, canRenew, reporter, bridge, platform, mediaIntent, awaitGrant]);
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
  const lifetime = useRef(createCallReporterLifetime()).current;
  useEffect(() => {
    lifetime.mount(reporter);
    // Deferred in the shared lifetime so a StrictMode remount is not a leave.
    return () => lifetime.unmount(reporter);
  }, [lifetime, reporter]);
  useEffect(() => {
    if (!reporter) return;
    // Closing the tab: the leave goes out at once with fetch keepalive, so
    // it is not lost with the page (the server would otherwise wait for the
    // reconnect grace or the provider).
    const gone = () => void reporter.report('left', 'app_closed', { immediate: true });
    window.addEventListener('pagehide', gone);
    return () => window.removeEventListener('pagehide', gone);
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
  // T034: a huddle or voice room session rings nobody and belongs to the
  // room: it never shows Ringing, and only the server's canEnd offers End.
  const session = isSessionCall(connection.call);
  const canEnd = connection.canEnd ?? (!session && !!userId && connection.call.createdBy === userId);
  const ringing = !session && connected && !!userId && connection.call.createdBy === userId && !joined;
  const pushToTalk = useMemo(() => (session ? webPushToTalkInputs() : []), [session]);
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
      title={session ? (connection.call.mode === 'voice_room' ? 'Voice room' : 'Huddle') : video ? 'Video call' : 'Audio call'}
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
        connect={!failed && !reconnectEnd && !awaitingGrant}
        audio={grant.microphone}
        // Audio first (T029.03): the camera is published by CallMediaMonitor
        // once the microphone is up. A renewal restores a camera that was on.
        video={grant.camera}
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
          if (failedRef.current || reconnectEndRef.current || closing.current || awaitingRef.current) return;
          // T033: after a connection, a provider drop renews the grant on
          // the same reservation instead of leaving the call.
          const reconnector = reconnectorRef.current;
          if (everConnected.current && reconnector && reconnector.dropped(reason) === 'renew') {
            awaitGrant(true);
            return;
          }
          leave('disconnected');
          onDisconnected?.();
        }}
        onError={(e) => {
          // T033: a renewed grant that cannot connect is the same drop.
          if (awaitingRef.current) return;
          const reconnector = reconnectorRef.current;
          // A microphone or camera that cannot be opened is not a failed join.
          if (reconnector?.state === 'rejoining' && !isLocalMediaError(e)) {
            if (reconnector.dropped(CALL_DISCONNECT_REASON.JOIN_FAILURE) === 'renew') awaitGrant(true);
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
        <MediaIntent intent={mediaIntent} />
        <RemoteCount onChange={onRemote} />
        {video ? (
          // T032.03: speaker/gallery layouts with pin and share recovery.
          <CallStage />
        ) : (
          <div className="connect-call-audio">
            <span className="connect-call-avatar" aria-hidden="true">
              <Phone size={32} />
            </span>
          </div>
        )}
        {/* T032.02: the share (grant-aware) with its always-visible stop. */}
        <CallShareControl kind={connection.call.kind} publish={grant.publish} connected={connected && !renewing && !reconnectEnd} />
        <CallControlsBar video={video} userId={userId} inputs={pushToTalk} onPushToTalk={onPushToTalk} />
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
            {reconnectEnd ? 'Close' : session ? 'Leave' : 'Leave call'}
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
