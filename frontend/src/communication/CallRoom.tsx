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
import { Track } from 'livekit-client';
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
import { isSessionCall, type PushToTalkInput } from '../../../shared/communication/huddles';
import {
  pushToTalkMicrophone,
  usePushToTalk,
  usePushToTalkKeyboard,
  usePushToTalkState,
  webPushToTalkInputs,
} from './pushToTalk';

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
  participant?: { reservationId?: string; state?: string };
  /** The registered device the token was issued to (set by the client). */
  deviceId?: string;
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

/**
 * Push-to-talk for a huddle or voice room (T034.04), shown only where the
 * platform supports it. The microphone switch goes through the T032 seam
 * (pushToTalkMicrophone).
 */
function PushToTalk({ inputs }: { inputs: PushToTalkInput[] }) {
  const room = useMaybeRoomContext();
  const microphone = useMemo(() => (room ? pushToTalkMicrophone(room.localParticipant) : undefined), [room]);
  const controller = usePushToTalk(microphone);
  const { enabled, talking } = usePushToTalkState(controller);
  usePushToTalkKeyboard(controller, inputs.includes('keyboard'));
  if (!controller) return null;
  return (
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
        token={connection.token}
        serverUrl={connection.url}
        connect
        audio
        video={video}
        data-lk-theme="default"
        className="connect-call-room"
        onConnected={() => setConnected(true)}
        onDisconnected={() => {
          leave('disconnected');
          onDisconnected?.();
        }}
        onError={(e) => setError(e.message)}
      >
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
        {pushToTalk.length > 0 && <PushToTalk inputs={pushToTalk} />}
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
          <span role="status">{ringing ? 'Ringing…' : connected ? 'Connected' : 'Connecting…'}</span>
          <span>Recording off</span>
          {!!error && (
            <p role="alert" className="connect-error">
              {error}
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
