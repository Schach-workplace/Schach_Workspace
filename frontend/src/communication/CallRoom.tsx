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
import { callStatusLabel } from '../../../shared/communication/callMedia';
import type { CallMediaSession, CallMediaState } from '../../../shared/communication/callMediaSession';
import { CallMediaMonitor, useCallRoomSetup } from './CallMedia';
import { CallDeviceControls } from '../calls/devices/CallDeviceControls';
import { CallShareControl } from '../calls/devices/CallShareControl';
import { CallStage } from '../calls/devices/CallStage';
import { isSessionCall, type PushToTalkInput } from '../../../shared/communication/huddles';
import { usePushToTalk, usePushToTalkKeyboard, usePushToTalkState, webPushToTalkInputs } from './pushToTalk';
import { deviceMicrophoneSwitch, type MicrophoneRoomLike } from '../calls/devices/microphoneSwitch';
import StagePanel, { type StageContext } from './StagePanel';
import { createStageRejoins, joinedInAnotherTab } from '../../../shared/communication/stage';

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
  /** T043: a stage session; its people join muted, most as listeners. */
  stage?: boolean;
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
  /** T032: the sources the grant may publish (absent from older servers). */
  publish?: unknown;
  /** T043: names this grant in an automatic rejoin (absent from older servers). */
  grantId?: string;
}

/**
 * Sends one participant report for the call (T028.02/.03). `keepalive`
 * asks the transport to outlive the page (a leave on tab close).
 */
export type CallReport = (callId: string, body: CallReportBody, options?: CallReportOptions) => Promise<unknown>;

const isGone = (e: unknown) => e instanceof ApiError && CALL_GONE_CODES.includes(e.code);

/** Binds the LiveKit room of this call to the shared lifecycle reporter. */
function LifecycleEvents({ reporter }: { reporter: CallReporter }) {
  const room = useMaybeRoomContext();
  useEffect(() => (room ? bindCallLifecycleRoom(room, reporter) : undefined), [room, reporter]);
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
function CallControlsBar({ video, userId, inputs }: { video: boolean; userId: string; inputs: PushToTalkInput[] }) {
  const room = useMaybeRoomContext() as unknown as MicrophoneRoomLike | undefined;
  const microphone = useMemo(() => (room && inputs.length > 0 ? deviceMicrophoneSwitch(room) : undefined), [room, inputs.length]);
  const controller = usePushToTalk(microphone);
  const { enabled, talking } = usePushToTalkState(controller);
  usePushToTalkKeyboard(controller, inputs.includes('keyboard'));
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
  stage,
}: {
  connection: CallConnection;
  name: string;
  userId: string;
  onClose: () => void;
  onDisconnected?: () => void;
  endCall: (call: CallSummary) => Promise<unknown>;
  report?: CallReport;
  /** T043: what the stage panel needs; only for a stage session. */
  stage?: StageContext & {
    /** A fresh token for this device, with the person's current rights. */
    rejoin: (grantId?: string) => Promise<CallConnection>;
    /** The server gave a new reservation: continue with that connection. */
    onReplaced: (connection: CallConnection) => void;
  };
}) {
  // T028: one reporter per reservation; leaving (any way) is reported once.
  // The report callback may be a new function on every parent render; the
  // reporter (and its sequence) lives as long as the connection.
  const reportRef = useRef(report);
  reportRef.current = report;
  const canReport = !!report;
  const reporter = useMemo(
    () =>
      callReporterForConnection(
        connection,
        canReport ? (id, body, options) => reportRef.current!(id, body, options) : undefined,
        isGone,
      ),
    [connection, canReport],
  );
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
  // T034: a huddle or voice room session rings nobody and belongs to the
  // room: it never shows Ringing, and only the server's canEnd offers End.
  const session = isSessionCall(connection.call);
  const canEnd = connection.canEnd ?? (!session && !!userId && connection.call.createdBy === userId);
  const ringing = !session && connected && !!userId && connection.call.createdBy === userId && !joined;
  // T043: on a stage nothing is published on join. The sources are what the
  // person may publish now (none for a listener); the server enforces it.
  const onStage = !!connection.call.stage;
  const [stageSources, setStageSources] = useState<string[]>([]);
  const listening = onStage && !stageSources.includes('microphone');
  const pushToTalk = useMemo(() => (session && !onStage ? webPushToTalkInputs() : []), [session, onStage]);
  // T043: a role change can end the stage connection (see
  // createStageRejoins): take a fresh token and connect again in place.
  const rejoins = useRef(createStageRejoins()).current;
  const [access, setAccess] = useState({ of: connection.token, token: connection.token, url: connection.url, grantId: connection.grantId });
  const [rejoining, setRejoining] = useState(false);
  const rejoiningRef = useRef(false);
  const present = useRef(true);
  useEffect(() => {
    present.current = true;
    return () => {
      present.current = false;
    };
  }, []);
  async function rejoin() {
    rejoiningRef.current = true;
    setRejoining(true);
    setError('');
    try {
      const fresh = await stage!.rejoin(current.grantId);
      if (!present.current) return;
      if (fresh.participant?.reservationId === connection.participant?.reservationId)
        setAccess({ of: connection.token, token: fresh.token, url: fresh.url, grantId: fresh.grantId });
      else {
        // Reports name the reservation; the old one is already over.
        reporter?.stop();
        stage!.onReplaced(fresh);
      }
      rejoiningRef.current = false;
      setRejoining(false);
    } catch (e) {
      // Ended, removed or answered elsewhere.
      if (!present.current) return;
      // Another tab of this browser has the place. The two share one
      // reservation, so a leave reported here would end that tab's place.
      if (joinedInAnotherTab(e)) reporter?.stop();
      leave('disconnected');
      onDisconnected?.();
    }
  }
  const current = access.of === connection.token ? access : connection;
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
      title={session ? (onStage ? 'Stage' : connection.call.mode === 'voice_room' ? 'Voice room' : 'Huddle') : video ? 'Video call' : 'Audio call'}
      description={name}
      onClose={() => leave('user_left')}
      className="connect-call-screen"
      showClose={false}
    >
      <LiveKitRoom
        token={current.token}
        serverUrl={current.url}
        // A failed join disconnects the room (T029, QA-029-02); the
        // explanation stays on screen until Leave.
        connect={!failed && !rejoining}
        audio={!onStage}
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
          if (failedRef.current || rejoiningRef.current) return;
          if (onStage && stage && rejoins.allow()) {
            void rejoin();
            return;
          }
          leave('disconnected');
          onDisconnected?.();
        }}
        onError={(e) => {
          // The refused connect that the rejoin is already replacing.
          if (rejoiningRef.current) return;
          mediaControl.current?.connectError(e);
          setError(e.message);
        }}
      >
        <CallMediaMonitor
          kind={connection.call.kind}
          // On a stage the camera, too, waits for the person's own click.
          audioOnly={onStage || !!connection.prejoin?.audioOnly}
          rtc={media.rtc}
          reporter={reporter}
          onState={setMediaState}
          control={mediaControl}
        />
        <RoomAudioRenderer />
        {reporter && <LifecycleEvents reporter={reporter} />}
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
        {onStage && stage && (
          <StagePanel
            conversation={stage.conversation}
            command={stage.command}
            revision={stage.revision}
            nameOf={stage.nameOf}
            callId={connection.call.id}
            userId={userId}
            onSources={setStageSources}
          />
        )}
        {!listening && (
          <>
            <CallShareControl
              kind={connection.call.kind}
              publish={onStage ? { sources: stageSources } : connection.publish}
              connected={connected}
            />
            <CallControlsBar video={video} userId={userId} inputs={pushToTalk} />
          </>
        )}
      </LiveKitRoom>
      <footer className="connect-call-footer">
        <div className="connect-call-status">
          <span role="status">
            {callStatusLabel({
              failed,
              reconnecting: mediaState.reconnecting || rejoining,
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
            {session ? 'Leave' : 'Leave call'}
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
