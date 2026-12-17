import { Button } from '@/components/ui/button';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  LiveKitRoom,
  GridLayout,
  ParticipantTile,
  RoomAudioRenderer,
  ControlBar,
  isTrackReference,
  useIsMuted,
  useLocalParticipant,
  useRemoteParticipants,
  useTrackRefContext,
  useTracks,
} from '@livekit/components-react';
import { Phone } from 'lucide-react';
import { Track } from 'livekit-client';
import { Modal } from '../components/UI';
import { ApiError } from '../data/api';
import { holdWebCall } from './callPresence';
import { parseCallMeeting, tokenMayPublish } from '../../../shared/communication/callPermissions';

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
}

export interface CallConnection {
  token: string;
  url: string;
  call: CallSummary;
  canEnd?: boolean;
  /** T039: the call's meeting and what the token may publish (parseCallMeeting). */
  meeting?: unknown;
}

/** Whether the person's own microphone and camera are on. */
export interface CallMedia {
  audio: boolean;
  video: boolean;
}

function LocalMedia({ onChange }: { onChange: (media: CallMedia) => void }) {
  const { isMicrophoneEnabled: audio, isCameraEnabled: video } = useLocalParticipant();
  useEffect(() => {
    onChange({ audio, video });
  }, [audio, video, onChange]);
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
  rejoin,
  endCall,
  media,
  onMedia,
  panel,
}: {
  connection: CallConnection;
  name: string;
  userId: string;
  onClose: () => void;
  onDisconnected?: () => void;
  /** T039, T042: takes over after a disconnect (joins again, moves or closes); false when it does not. */
  rejoin?: (reason?: number) => boolean;
  endCall: (call: CallSummary) => Promise<unknown>;
  /** Start with this microphone and camera state (T042: after a move). */
  media?: CallMedia;
  onMedia?: (media: CallMedia) => void;
  panel?: ReactNode;
}) {
  // T042: another token is another room; the old room's disconnect is no news.
  const [connectedToken, setConnectedToken] = useState('');
  const connected = connectedToken === connection.token;
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState('');
  // Someone else has been in the room at least once: no longer a ringing call.
  const [joined, setJoined] = useState(false);
  const onRemote = useCallback((count: number) => {
    if (count > 0) setJoined(true);
  }, []);
  useEffect(() => holdWebCall(), []);
  const token = useRef(connection.token);
  token.current = connection.token;
  const reportMedia = useRef(onMedia);
  reportMedia.current = onMedia;
  const onLocalMedia = useCallback((next: CallMedia) => reportMedia.current?.(next), []);
  const video = connection.call.kind === 'video';
  // T039: what the token may publish; a new token is a new join.
  const sources = parseCallMeeting(connection.meeting)?.publishSources;
  const rejoining = useRef(false);
  useEffect(() => {
    rejoining.current = false;
    setError('');
  }, [connection.token]);
  const canEnd = connection.canEnd ?? (!!userId && connection.call.createdBy === userId);
  const ringing = connected && !!userId && connection.call.createdBy === userId && !joined;
  async function end() {
    if (ending) return;
    setEnding(true);
    setError('');
    try {
      await endCall(connection.call);
      onClose();
    } catch (e) {
      // Already ended, missed or declined elsewhere: the goal is met.
      if (e instanceof ApiError && CALL_GONE.includes(e.status)) onClose();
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
      onClose={onClose}
      className="connect-call-screen"
      showClose={false}
    >
      <LiveKitRoom
        key={connection.token}
        token={connection.token}
        serverUrl={connection.url}
        connect
        audio={tokenMayPublish(sources, 'microphone') && (media?.audio ?? true)}
        video={video && tokenMayPublish(sources, 'camera') && (media?.video ?? true)}
        data-lk-theme="default"
        className="connect-call-room"
        onConnected={() => setConnectedToken(connection.token)}
        onDisconnected={(reason) => {
          if (token.current !== connection.token) return;
          if (rejoin?.(reason)) {
            rejoining.current = true;
            setConnectedToken('');
            return;
          }
          onClose();
          onDisconnected?.();
        }}
        onError={(e) => {
          if (!rejoining.current) setError(e.message);
        }}
      >
        <RoomAudioRenderer />
        <RemoteCount onChange={onRemote} />
        {connected && onMedia && <LocalMedia onChange={onLocalMedia} />}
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
      {panel}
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
            onClick={onClose}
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
