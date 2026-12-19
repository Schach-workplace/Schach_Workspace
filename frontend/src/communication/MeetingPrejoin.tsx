// T038 on web: prejoin and lobby for members. Before a meeting call the person
// checks their microphone and camera (device preview and a live microphone
// meter, through the PrejoinDevices seam), then asks to join. The server
// decides: the host and admitted people go straight in (POST /start, then the
// media room); everyone else waits in the lobby, which this view
// polls until the host decides. No call token is asked for before admission.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, VideoOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldLabel } from '@/components/ui/field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ApiError, request } from '../data/api';
import { meetingPaths } from '../../../shared/communication/meetings';
import {
  canEnterNow,
  lobbyErrorText,
  lobbyPaths,
  lobbyYouText,
  parseMeetingLobby,
  type MeetingCallKind,
  type MeetingLobby,
  type PrejoinDevices,
  type PrejoinResult,
} from '../../../shared/communication/meetingLobby';
import { webPrejoinDevices } from './prejoinDevices';

function errorText(e: unknown, fallback: string) {
  return e instanceof ApiError
    ? lobbyErrorText(e.code, e.message || fallback)
    : e instanceof Error
      ? e.message || fallback
      : fallback;
}

export type MeetingJoin = { callId: string; audioOnly: boolean; warning: string };

export function MeetingPrejoin({
  company,
  meetingId,
  occurrenceId,
  title,
  onJoined,
  onClose,
  devices: given,
  pollMs,
  roomKind = 'video',
}: {
  company: string;
  meetingId: string;
  occurrenceId: string;
  title: string;
  onJoined: (join: MeetingJoin) => void | Promise<void>;
  onClose: () => void;
  devices?: PrejoinDevices;
  pollMs?: number;
  roomKind?: MeetingCallKind;
}) {
  const devices = useRef<PrejoinDevices>(given ?? webPrejoinDevices());
  const video = useRef<HTMLVideoElement | null>(null);
  const [camera, setCamera] = useState(roomKind === 'video');
  const [check, setCheck] = useState<PrejoinResult | null>(null);
  const [level, setLevel] = useState(0);
  const [lobby, setLobby] = useState<MeetingLobby | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [asked, setAsked] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const entering = useRef(false);
  const asking = useRef(false);
  const active = useRef(true);
  const readSequence = useRef(0);
  const kind: MeetingCallKind = camera ? 'video' : 'audio';

  // Device test: re-run whenever the camera choice changes. A newer check (or
  // release) supersedes an older one inside the seam, which stops any stream
  // the older one still receives; `live` only drops its result here.
  useEffect(() => {
    let live = true;
    setCheck(null);
    void devices.current.check(kind).then((result) => {
      if (!live) return;
      setCheck(result);
    });
    return () => {
      live = false;
    };
  }, [kind, attempt]);
  useEffect(() => {
    const preview = video.current;
    const stream = devices.current.previewStream?.();
    if (camera && check?.ok && preview && stream && 'srcObject' in preview) {
      preview.srcObject = stream as MediaStream;
      return () => {
        preview.srcObject = null;
      };
    }
  }, [camera, check]);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      readSequence.current++;
      devices.current.release();
    };
  }, []);
  useEffect(() => {
    if (!check?.ok || !devices.current.micLevel) return;
    const timer = window.setInterval(() => setLevel(devices.current.micLevel?.() ?? 0), 150);
    return () => window.clearInterval(timer);
  }, [check]);

  const load = useCallback(async () => {
    const sequence = ++readSequence.current;
    try {
      const next = parseMeetingLobby(
        await request<unknown>(lobbyPaths.view(company, meetingId, occurrenceId)),
      );
      if (active.current && sequence === readSequence.current && next) setLobby(next);
      return next;
    } catch (e) {
      if (active.current && sequence === readSequence.current) setNotice(errorText(e, 'The lobby could not be loaded. Retry.'));
      return null;
    }
  }, [company, meetingId, occurrenceId]);
  useEffect(() => {
    void load();
  }, [load]);

  const enter = useCallback(async () => {
    if (entering.current || !active.current || !check?.ok) return;
    entering.current = true;
    setBusy(true);
    setNotice('');
    try {
      // The call takes the devices: the preview stops first.
      devices.current.release();
      const result = await request<{ callId?: string }>(meetingPaths.start(company, meetingId), {
        method: 'POST',
        body: { occurrenceId, callKind: roomKind },
      });
      if (!active.current) return;
      if (!result.callId) throw new Error('The meeting did not return a call. Try joining again.');
      await onJoined({
        callId: result.callId,
        audioOnly: roomKind === 'audio' || !camera || !!check?.audioOnly,
        warning: check?.warning ?? '',
      });
    } catch (e) {
      entering.current = false;
      if (!active.current) return;
      setAsked(false);
      setNotice(errorText(e, 'The meeting could not be joined. Retry.'));
      void load();
    } finally {
      if (active.current) setBusy(false);
    }
  }, [company, meetingId, occurrenceId, camera, roomKind, check, onJoined, load]);

  // While waiting, follow the host's decision.
  const waiting = lobby?.you.state === 'waiting';
  useEffect(() => {
    if (!waiting || !lobby?.you.canRequest || lobby.pollAfterMs === 0) return;
    const timer = window.setInterval(() => void load(), pollMs ?? lobby?.pollAfterMs ?? 3000);
    return () => window.clearInterval(timer);
  }, [waiting, load, pollMs, lobby?.pollAfterMs, lobby?.you.canRequest]);
  useEffect(() => {
    if (asked && lobby?.you.canRequest && canEnterNow(lobby.you)) void enter();
  }, [asked, lobby, enter]);

  async function ask() {
    if (asking.current || entering.current || !active.current) return;
    asking.current = true;
    readSequence.current++;
    setBusy(true);
    setNotice('');
    try {
      const next = parseMeetingLobby(
        await request<unknown>(lobbyPaths.join(company, meetingId), {
          method: 'POST',
          body: { occurrenceId },
        }),
      );
      if (!active.current) return;
      if (next) {
        setAsked(true);
        setLobby(next);
      } else setNotice('Could not confirm admission. Try again.');
    } catch (e) {
      if (active.current) setNotice(errorText(e, 'You could not ask to join. Retry.'));
    } finally {
      asking.current = false;
      if (active.current) setBusy(false);
    }
  }

  async function withdraw() {
    setAsked(false);
    readSequence.current++;
    setBusy(true);
    try {
      await request(lobbyPaths.leave(company, meetingId), {
        method: 'POST',
        body: { occurrenceId },
      });
      setAsked(false);
      await load();
    } catch (e) {
      setNotice(errorText(e, 'The request could not be withdrawn. Retry.'));
    } finally {
      setBusy(false);
    }
  }

  const you = lobby?.you;
  const blocked = !check || !check.ok;
  const direct = you ? canEnterNow(you) : false;
  return (
    <div className="meeting-prejoin" aria-label={`Join ${title}`}>
      {notice && (
        <Alert variant="destructive">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}
      <section className="meeting-prejoin-devices" aria-labelledby="prejoin-devices">
        <div className="meeting-prejoin-stage">
          {camera && check?.ok && !check.audioOnly ? (
            <video
              ref={video}
              className="meeting-prejoin-preview"
              autoPlay
              muted
              playsInline
              aria-label="Camera preview"
            />
          ) : (
            <div className="meeting-prejoin-placeholder">
              <VideoOff size={24} aria-hidden="true" />
              <p>{camera && check === null ? 'Checking camera…' : 'Camera preview is off'}</p>
            </div>
          )}
        </div>
        <div className="meeting-prejoin-checks">
          <h3 id="prejoin-devices">Microphone and camera</h3>
          {check && !check.ok && (
            <Alert variant="destructive">
              <AlertDescription>{check.blocking}</AlertDescription>
            </Alert>
          )}
          {check?.warning && <p role="status">{check.warning}</p>}
          {check?.ok && (
            <div className="meeting-prejoin-meter">
              <Mic size={16} aria-hidden="true" />
              <meter aria-label="Microphone level" min={0} max={1} value={level}>
                {Math.round(level * 100)}%
              </meter>
            </div>
          )}
          <Field orientation="horizontal">
            <Checkbox
              id="prejoin-camera"
              checked={camera}
              disabled={roomKind === 'audio' || busy || waiting}
              onCheckedChange={(checked) => setCamera(checked === true)}
            />
            <FieldLabel htmlFor="prejoin-camera">Join with camera</FieldLabel>
          </Field>
          <Button variant="outline" disabled={busy} onClick={() => setAttempt((n) => n + 1)}>
            Test again
          </Button>
        </div>
      </section>
      <section className="meeting-prejoin-lobby" aria-labelledby="prejoin-lobby">
        <div>
          <h3 id="prejoin-lobby">Lobby</h3>
          <p role="status">
            {you ? lobbyYouText(you, !!lobby?.lobby.locked) : 'Checking meeting access…'}
          </p>
        </div>
        <div className="meeting-access-actions">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          {you?.state === 'waiting' && you.canRequest ? (
            <Button variant="outline" disabled={busy} onClick={() => void withdraw()}>
              Leave the lobby
            </Button>
          ) : (
            <Button
              variant="default"
              disabled={busy || blocked || !you || !you.canRequest}
              onClick={() => void (direct ? enter() : ask())}
            >
              {direct
                ? 'Join now'
                : you?.state === 'rejected' || you?.state === 'removed'
                  ? 'Ask again'
                  : 'Join meeting'}
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}
