// T038 on web: prejoin and lobby for members. Before a meeting call the person
// checks their microphone and camera (device preview and a live microphone
// meter, through the PrejoinDevices seam), then asks to join. The server
// decides: the host and admitted people go straight in (POST /start, then the
// media room); everyone else waits in the lobby, which this view
// polls until the host decides. No call token is asked for before admission.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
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
  return e instanceof ApiError ? lobbyErrorText(e.code, e.message || fallback) : e instanceof Error ? e.message || fallback : fallback;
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
}: {
  company: string;
  meetingId: string;
  occurrenceId: string;
  title: string;
  onJoined: (join: MeetingJoin) => void | Promise<void>;
  onClose: () => void;
  devices?: PrejoinDevices;
  pollMs?: number;
}) {
  const devices = useRef<PrejoinDevices>(given ?? webPrejoinDevices());
  const video = useRef<HTMLVideoElement | null>(null);
  const [camera, setCamera] = useState(true);
  const [check, setCheck] = useState<PrejoinResult | null>(null);
  const [level, setLevel] = useState(0);
  const [lobby, setLobby] = useState<MeetingLobby | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [asked, setAsked] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const entering = useRef(false);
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
      const stream = devices.current.previewStream?.();
      if (video.current && stream && 'srcObject' in video.current) video.current.srcObject = stream as MediaStream;
    });
    return () => {
      live = false;
    };
  }, [kind, attempt]);
  useEffect(() => () => devices.current.release(), []);
  useEffect(() => {
    if (!check?.ok || !devices.current.micLevel) return;
    const timer = window.setInterval(() => setLevel(devices.current.micLevel?.() ?? 0), 150);
    return () => window.clearInterval(timer);
  }, [check]);

  const load = useCallback(async () => {
    try {
      const next = parseMeetingLobby(await request<unknown>(lobbyPaths.view(company, meetingId, occurrenceId)));
      if (next) setLobby(next);
      return next;
    } catch (e) {
      setNotice(errorText(e, 'The lobby could not be loaded. Retry.'));
      return null;
    }
  }, [company, meetingId, occurrenceId]);
  useEffect(() => {
    void load();
  }, [load]);

  const enter = useCallback(async () => {
    if (entering.current) return;
    entering.current = true;
    setBusy(true);
    setNotice('');
    try {
      // The call takes the devices: the preview stops first.
      devices.current.release();
      const result = await request<{ callId?: string }>(meetingPaths.start(company, meetingId), {
        method: 'POST',
        body: { occurrenceId, callKind: check?.audioOnly ? 'audio' : kind },
      });
      if (!result.callId) throw new Error('The meeting did not return a call. Try joining again.');
      await onJoined({ callId: result.callId, audioOnly: !camera || !!check?.audioOnly, warning: check?.warning ?? '' });
    } catch (e) {
      entering.current = false;
      setAsked(false);
      setNotice(errorText(e, 'The meeting could not be joined. Retry.'));
      void load();
    } finally {
      setBusy(false);
    }
  }, [company, meetingId, occurrenceId, camera, kind, check, onJoined, load]);

  // While waiting, follow the host's decision.
  const waiting = lobby?.you.state === 'waiting';
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => void load(), pollMs ?? lobby?.pollAfterMs ?? 3000);
    return () => window.clearInterval(timer);
  }, [waiting, load, pollMs, lobby?.pollAfterMs]);
  useEffect(() => {
    if (asked && lobby && canEnterNow(lobby.you)) void enter();
  }, [asked, lobby, enter]);

  async function ask() {
    setBusy(true);
    setNotice('');
    try {
      const next = parseMeetingLobby(
        await request<unknown>(lobbyPaths.join(company, meetingId), { method: 'POST', body: { occurrenceId } }),
      );
      setAsked(true);
      if (next) setLobby(next);
    } catch (e) {
      setNotice(errorText(e, 'You could not ask to join. Retry.'));
    } finally {
      setBusy(false);
    }
  }

  async function withdraw() {
    setBusy(true);
    try {
      await request(lobbyPaths.leave(company, meetingId), { method: 'POST', body: { occurrenceId } });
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
        <p className="notice" role="alert">
          {notice}
        </p>
      )}
      <section aria-labelledby="prejoin-devices">
        <h3 id="prejoin-devices">Microphone and camera</h3>
        {camera && check?.ok && !check.audioOnly ? (
          <video ref={video} className="meeting-prejoin-preview" autoPlay muted playsInline aria-label="Camera preview" />
        ) : (
          <p className="meeting-meta">{camera ? 'Camera preview is off.' : 'You will join without your camera.'}</p>
        )}
        {check === null && <p role="status">Checking your microphone and camera…</p>}
        {check && !check.ok && (
          <p className="notice" role="alert">
            {check.blocking}
          </p>
        )}
        {check?.warning && <p role="status">{check.warning}</p>}
        {check?.ok && (
          <meter aria-label="Microphone level" min={0} max={1} value={level}>
            {Math.round(level * 100)}%
          </meter>
        )}
        <label>
          <input type="checkbox" checked={camera} onChange={(e) => setCamera(e.target.checked)} /> Join with camera
        </label>
        <Button variant="secondary" size="workspace" className="button button-secondary" disabled={busy} onClick={() => setAttempt((n) => n + 1)}>
          Test again
        </Button>
      </section>
      <section aria-labelledby="prejoin-lobby">
        <h3 id="prejoin-lobby">Lobby</h3>
        {you && <p role="status">{lobbyYouText(you, !!lobby?.lobby.locked)}</p>}
        {you?.state === 'waiting' ? (
          <Button variant="secondary" size="workspace" className="button button-secondary" disabled={busy} onClick={() => void withdraw()}>
            Leave the lobby
          </Button>
        ) : (
          <Button
            className="button button-primary"
            disabled={busy || blocked || !you || !you.canRequest}
            onClick={() => void (direct ? enter() : ask())}
          >
            {direct ? 'Join now' : you?.state === 'rejected' || you?.state === 'removed' ? 'Ask again' : 'Join meeting'}
          </Button>
        )}
        <Button variant="secondary" size="workspace" className="button button-secondary" onClick={onClose}>
          Cancel
        </Button>
      </section>
    </div>
  );
}
