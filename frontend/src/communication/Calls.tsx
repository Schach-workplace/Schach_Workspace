import { Button } from '@/components/ui/button';
import { useEffect, useId, useRef, useState } from 'react';
import {
  LiveKitRoom,
  GridLayout,
  ParticipantTile,
  RoomAudioRenderer,
  ControlBar,
  isTrackReference,
  useIsMuted,
  useTrackRefContext,
  useTracks,
} from '@livekit/components-react';
import { Phone, Video, CircleDot } from 'lucide-react';
import { Track } from 'livekit-client';
import { businessKey } from '../data/businessAttempts';
import { Modal } from '../components/UI';
import { registerWebDevice, useSignedInUserId } from './webDevice';
import {
  browserCapabilities,
  browserPreflightMessage,
  featureUnavailableMessage,
  type BrowserCapabilities,
  type CommunicationReadiness,
} from '../../../shared/communication/readiness';
import '@livekit/components-styles';
import '../styles/connect-dialogs.css';
interface Call {
  id: string;
  kind: string;
  version: number;
  state: string;
  createdBy?: string;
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

export default function Calls({
  conversation,
  name = 'Conversation',
  revision = 0,
  command,
  readiness,
  onRecheck,
  capabilities,
}: {
  conversation: string;
  name?: string;
  revision?: number;
  command: <T>(path: string, body: unknown, method?: string) => Promise<T>;
  readiness?: CommunicationReadiness | null;
  onRecheck?: () => Promise<CommunicationReadiness | null>;
  capabilities?: BrowserCapabilities;
}) {
  const userId = useSignedInUserId();
  const noticeId = useId();
  // Checked before any capture or token request so an insecure origin or a
  // server without calling explains itself instead of failing obscurely.
  // A browser block cannot change without reopening the page, so those
  // controls are disabled. A server block stays pressable: a press re-reads
  // readiness and proceeds if an operator has since fixed the dependency.
  const browserBlocked = browserPreflightMessage(capabilities ?? browserCapabilities(), 'call');
  const serverBlocked = featureUnavailableMessage(readiness, 'calls');
  const unavailable = browserBlocked || serverBlocked;
  const describedBy = unavailable ? noticeId : undefined;
  const gated = !browserBlocked && serverBlocked ? true : undefined;
  async function admitted() {
    if (browserBlocked) return false;
    if (!serverBlocked) return true;
    if (!onRecheck) return false;
    // Unknown readiness never blocks; the server endpoints stay fail-closed.
    return !featureUnavailableMessage(await onRecheck(), 'calls');
  }
  const [connection, setConnection] = useState<{
    token: string;
    url: string;
    call: Call;
    canEnd?: boolean;
  } | null>(null);
  const [connected, setConnected] = useState(false);
  const [ending, setEnding] = useState(false);
  const [available, setAvailable] = useState<Call[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const attempt = useRef<{ kind: string; retryKey: string; id?: string } | null>(null);
  const alive = useRef(true);
  const loadSequence = useRef(0);
  async function load() {
    const sequence = ++loadSequence.current;
    const v = await command<{ calls: Call[] }>(
      `/conversations/${conversation}/calls`,
      undefined,
      'GET',
    );
    if (alive.current && sequence === loadSequence.current) {
      setAvailable(v.calls);
      setConnection((current) =>
        current && v.calls.some((call) => call.id === current.call.id && call.state !== 'active')
          ? null
          : current,
      );
    }
  }
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, [conversation]);
  useEffect(() => {
    void load().catch((e) => {
      if (alive.current) setError(e.message);
    });
  }, [conversation, revision]);
  async function join(id: string) {
    if (browserBlocked) throw new Error(browserBlocked);
    // Reuses this browser's registration so joins do not pile up duplicate devices.
    const deviceId = await registerWebDevice(userId);
    if (!alive.current) return;
    const result = await command<NonNullable<typeof connection>>(`/calls/${id}/token`, {
      deviceId,
    });
    if (alive.current) {
      setConnected(false);
      setConnection(result);
    }
  }
  async function joinAdmitted(id: string) {
    if (await admitted()) await join(id);
  }
  async function start(kind: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (!(await admitted())) return;
      const pending = attempt.current ?? { kind, retryKey: businessKey() };
      attempt.current = pending;
      if (!pending.id) {
        const call = await command<{ id: string }>(`/conversations/${conversation}/calls`, {
          kind: pending.kind,
          retryKey: pending.retryKey,
        });
        pending.id = call.id;
      }
      await join(pending.id);
      attempt.current = null;
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  async function endCall() {
    if (!connection || ending) return;
    setEnding(true);
    setError('');
    try {
      await command(`/calls/${connection.call.id}/end`, {
        expectedVersion: connection.call.version,
      });
      setConnection((current) => (current?.call.id === connection.call.id ? null : current));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setEnding(false);
    }
  }
  const video = connection?.call.kind === 'video';
  const canEnd = connection?.canEnd ?? (!!userId && connection?.call.createdBy === userId);
  return (
    <section aria-label="Conversation calls" className="connect-calls">
      {connection ? (
        <Modal
          open
          title={video ? 'Video call' : 'Audio call'}
          description={name}
          onClose={() => setConnection(null)}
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
              setConnection((current) =>
                current?.call.id === connection.call.id ? null : current,
              );
              void load().catch((e) => setError(e.message));
            }}
            onError={(e) => setError(e.message)}
          >
            <RoomAudioRenderer />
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
              <span role="status">{connected ? 'Connected' : 'Connecting…'}</span>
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
                onClick={() => setConnection(null)}
              >
                Leave call
              </Button>
              {canEnd && (
                <Button
                  className="button button-secondary connect-danger"
                  disabled={ending}
                  onClick={() => void endCall()}
                >
                  {ending ? 'Ending call…' : 'End call for everyone'}
                </Button>
              )}
            </div>
          </footer>
        </Modal>
      ) : (
        <div className="connect-call-actions">
          {!!unavailable && (
            <p id={noticeId} role="status" aria-label="Calls unavailable" className="connect-hint">
              {unavailable}
            </p>
          )}
          {attempt.current ? (
            <Button
              className="button button-secondary button-small"
              disabled={busy || !!browserBlocked}
              aria-disabled={gated}
              aria-describedby={describedBy}
              onClick={() => void start(attempt.current!.kind)}
            >
              Retry same call
            </Button>
          ) : (
            <>
              <Button
                className="button button-secondary button-small"
                disabled={busy || !!browserBlocked}
                aria-disabled={gated}
                aria-describedby={describedBy}
                onClick={() => void start('audio')}
              >
                <Phone size={14} aria-hidden="true" />
                Start audio call
              </Button>
              <Button
                className="button button-secondary button-small"
                disabled={busy || !!browserBlocked}
                aria-disabled={gated}
                aria-describedby={describedBy}
                onClick={() => void start('video')}
              >
                <Video size={14} aria-hidden="true" />
                Start video call
              </Button>
            </>
          )}
          {available
            .filter((c) => c.state === 'active')
            .map((c) => (
              <Button
                className="button button-primary button-small"
                disabled={busy || !!browserBlocked}
                aria-disabled={gated}
                aria-describedby={describedBy}
                key={c.id}
                onClick={() => void joinAdmitted(c.id).catch((e) => setError(e.message))}
              >
                <CircleDot size={14} aria-hidden="true" />
                Join {c.kind} call
              </Button>
            ))}
        </div>
      )}
      {error && !connection && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
    </section>
  );
}
