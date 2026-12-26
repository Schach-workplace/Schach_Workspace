// T038 on web: prejoin and lobby for members. Before a meeting call the person
// checks their microphone and camera (device preview and a live microphone
// meter, through the PrejoinDevices seam), then asks to join. The server
// decides: the host and admitted people go straight in (POST /start, then the
// media room); everyone else waits in the lobby, which this view
// polls until the host decides. No call token is asked for before admission.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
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
import { MeetingSpeakerChoice } from './MeetingSpeakerChoice';
import {
  createLobbyWithdrawal,
  terminalLobbyError,
  terminalLobbyText,
} from '../../../shared/communication/meetingPrejoinLifecycle';
import { canOfferHandoff } from '../../../shared/communication/callReconnect';
import { businessAttemptGeneration } from '../../../shared/business/attempts';

function errorText(e: unknown, fallback: string) {
  return e instanceof ApiError
    ? lobbyErrorText(e.code, e.message || fallback)
    : e instanceof Error
      ? e.message || fallback
      : fallback;
}

export type MeetingJoin = {
  callId: string;
  audioOnly: boolean;
  warning: string;
  startMuted?: boolean;
  /** The person is in the meeting on another device and continues here. */
  moveHere?: boolean;
};

export function MeetingPrejoin({
  company,
  userId,
  meetingId,
  occurrenceId,
  title,
  onJoined,
  onClose,
  dismissRef,
  devices: given,
  pollMs,
  roomKind = 'video',
}: {
  company: string;
  userId?: string;
  meetingId: string;
  occurrenceId: string;
  title: string;
  onJoined: (join: MeetingJoin, current: () => boolean) => void | boolean | Promise<void | boolean>;
  onClose: () => void;
  dismissRef?: RefObject<(() => void) | null>;
  devices?: PrejoinDevices;
  pollMs?: number;
  roomKind?: MeetingCallKind;
}) {
  const devices = useRef<PrejoinDevices>(given ?? webPrejoinDevices());
  const video = useRef<HTMLVideoElement | null>(null);
  const [camera, setCamera] = useState(roomKind === 'video');
  const [muted, setMuted] = useState(false);
  const [check, setCheck] = useState<PrejoinResult | null>(null);
  const [level, setLevel] = useState(0);
  const [lobby, setLobby] = useState<MeetingLobby | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [accessError, setAccessError] = useState('');
  const [terminal, setTerminal] = useState('');
  const [closing, setClosing] = useState(false);
  const [needsTest, setNeedsTest] = useState(false);
  const [asked, setAsked] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [elsewhere, setElsewhere] = useState(false);
  const entering = useRef(false);
  const asking = useRef(false);
  const active = useRef(true);
  const readSequence = useRef(0);
  const reading = useRef(0);
  const lastLobbyState = useRef<MeetingLobby['you']['state'] | undefined>(undefined);
  const terminalRef = useRef(false);
  const closingRef = useRef(false);
  const closePending = useRef(false);
  const leavingLobby = useRef(false);
  const [withdrawal] = useState(createLobbyWithdrawal);
  const [authGeneration] = useState(businessAttemptGeneration);
  const kind: MeetingCallKind = camera ? 'video' : 'audio';
  const current = useCallback(
    () =>
      active.current &&
      !closingRef.current &&
      !terminalRef.current &&
      !leavingLobby.current &&
      businessAttemptGeneration() === authGeneration,
    [authGeneration],
  );

  const leave = useCallback(async () => {
    if (businessAttemptGeneration() !== authGeneration) return;
    await request(lobbyPaths.leave(company, meetingId), {
      method: 'POST',
      body: { occurrenceId },
      keepalive: true,
    });
  }, [company, meetingId, occurrenceId, authGeneration]);

  const stop = useCallback((message: string) => {
    terminalRef.current = true;
    setAsked(false);
    devices.current.release();
    setCheck(null);
    setLevel(0);
    setTerminal(message);
  }, []);

  // Device test: re-run whenever the camera choice changes. A newer check (or
  // release) supersedes an older one inside the seam, which stops any stream
  // the older one still receives; `live` only drops its result here.
  useEffect(() => {
    if (terminal || closing || needsTest) return;
    let live = true;
    setCheck(null);
    void devices.current.check(kind).then((result) => {
      if (!live || !current()) return;
      setCheck(result);
    });
    return () => {
      live = false;
    };
  }, [kind, attempt, terminal, closing, needsTest, current]);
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
      devices.current.release();
      void withdrawal.withdraw(leave).catch(() => undefined);
    };
  }, [withdrawal, leave]);
  useEffect(() => {
    if (!check?.ok || !devices.current.micLevel) return;
    const timer = window.setInterval(() => setLevel(devices.current.micLevel?.() ?? 0), 150);
    return () => window.clearInterval(timer);
  }, [check]);

  const load = useCallback(
    () =>
      withdrawal.track(async () => {
        if (!current() || (reading.current !== 0 && reading.current === readSequence.current))
          return null;
        const sequence = ++readSequence.current;
        reading.current = sequence;
        try {
          const next = parseMeetingLobby(
            await request<unknown>(lobbyPaths.view(company, meetingId, occurrenceId)),
          );
          if (!next || next.lobby.occurrenceId !== occurrenceId)
            throw new Error('The lobby response could not be read. Retry.');
          if (sequence !== readSequence.current) return null;
          withdrawal.observe(next.you);
          if (current()) {
            const previous = lastLobbyState.current;
            lastLobbyState.current = next.you.state;
            setLobby(next);
            setAccessError('');
            const message = terminalLobbyText(next.you);
            if (message) stop(message);
            else if (previous === undefined && next.you.state === 'waiting') setAsked(true);
            else if (
              (previous === 'waiting' || previous === 'admitted') &&
              (next.you.state === 'removed' || next.you.state === 'rejected')
            ) {
              setAsked(false);
              devices.current.release();
              setCheck(null);
              setLevel(0);
              setNeedsTest(true);
            }
          }
          return next;
        } catch (e) {
          if (current() && sequence === readSequence.current) {
            const message = terminalLobbyError(e);
            if (message) stop(message);
            else setAccessError(errorText(e, 'The lobby could not be loaded. Retry.'));
          }
          return null;
        } finally {
          if (reading.current === sequence) reading.current = 0;
        }
      }),
    [company, meetingId, occurrenceId, current, stop, withdrawal],
  );
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const retry = () => {
      if (accessError && current()) void load();
    };
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [accessError, load, current]);

  const enter = useCallback(
    () =>
      withdrawal.track(async () => {
        if (entering.current || !current() || !check?.ok || accessError) return;
        entering.current = true;
        setAsked(false);
        setBusy(true);
        setNotice('');
        try {
          // The call takes the devices: the preview stops first.
          devices.current.release();
          setCheck(null);
          setLevel(0);
          const result = await request<{ callId?: string }>(
            meetingPaths.start(company, meetingId),
            {
              method: 'POST',
              body: { occurrenceId, callKind: roomKind },
            },
          );
          if (!current()) return;
          if (!result.callId)
            throw new Error('The meeting did not return a call. Try joining again.');
          const joined = await onJoined(
            {
              callId: result.callId,
              audioOnly: roomKind === 'audio' || !camera || !!check?.audioOnly,
              warning: check?.warning ?? '',
              ...(muted || check?.startMuted ? { startMuted: true } : {}),
              ...(elsewhere ? { moveHere: true } : {}),
            },
            current,
          );
          if (joined !== false) withdrawal.joined();
        } catch (e) {
          if (!current()) return;
          setAsked(false);
          const message = terminalLobbyError(e);
          if (message) stop(message);
          else if (e instanceof ApiError && canOfferHandoff(e.code) && !elsewhere) {
            // Not an error: the devices are checked again, and the button moves the meeting.
            setElsewhere(true);
            setAttempt((n) => n + 1);
            void load();
          } else {
            setElsewhere(false);
            setNeedsTest(true);
            setNotice(
              errorText(e, 'The meeting could not be joined. Test your devices again and retry.'),
            );
            void load();
          }
        } finally {
          entering.current = false;
          if (current()) setBusy(false);
        }
      }),
    [
      company,
      meetingId,
      occurrenceId,
      camera,
      roomKind,
      check,
      onJoined,
      load,
      current,
      stop,
      withdrawal,
      muted,
      accessError,
      elsewhere,
    ],
  );

  // While waiting, follow the host's decision.
  const waiting = lobby?.you.state === 'waiting';
  useEffect(() => {
    if (!waiting || !lobby?.you.canRequest || lobby.pollAfterMs === 0 || terminal || closing)
      return;
    const timer = window.setInterval(() => void load(), pollMs ?? lobby?.pollAfterMs ?? 3000);
    return () => window.clearInterval(timer);
  }, [waiting, load, pollMs, lobby?.pollAfterMs, lobby?.you.canRequest, terminal, closing]);
  useEffect(() => {
    if (asked && lobby?.you.canRequest && canEnterNow(lobby.you)) void enter();
  }, [asked, lobby, enter]);

  function ask() {
    return withdrawal.track(async () => {
      if (asking.current || entering.current || !current()) return;
      asking.current = true;
      withdrawal.request();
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
        if (next) withdrawal.observe(next.you);
        if (!current()) return;
        if (next) {
          lastLobbyState.current = next.you.state;
          setAsked(true);
          setLobby(next);
          setAccessError('');
          const message = terminalLobbyText(next.you);
          if (message) stop(message);
        } else setNotice('Could not confirm admission. Try again.');
      } catch (e) {
        if (current()) {
          const message = terminalLobbyError(e);
          if (message) stop(message);
          else setNotice(errorText(e, 'You could not ask to join. Retry.'));
        }
      } finally {
        asking.current = false;
        if (current()) setBusy(false);
      }
    });
  }

  async function withdraw() {
    setAsked(false);
    leavingLobby.current = true;
    readSequence.current++;
    setBusy(true);
    try {
      await withdrawal.withdraw(leave);
      setAsked(false);
    } catch (e) {
      setNotice(errorText(e, 'The request could not be withdrawn. Retry.'));
    } finally {
      leavingLobby.current = false;
      await load();
      setBusy(false);
    }
  }

  const dismiss = useCallback(() => {
    if (closePending.current) return;
    closePending.current = true;
    closingRef.current = true;
    setClosing(true);
    setAsked(false);
    setBusy(true);
    devices.current.release();
    setCheck(null);
    setLevel(0);
    void withdrawal
      .withdraw(leave)
      .then(onClose, (error) => {
        if (active.current)
          setNotice(errorText(error, 'The request could not be withdrawn. Retry closing.'));
      })
      .finally(() => {
        closePending.current = false;
        if (active.current) setBusy(false);
      });
  }, [leave, onClose, withdrawal]);

  useLayoutEffect(() => {
    if (!dismissRef) return;
    dismissRef.current = dismiss;
    return () => {
      if (dismissRef.current === dismiss) dismissRef.current = null;
    };
  }, [dismissRef, dismiss]);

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
      {accessError && !terminal && (
        <Alert variant="destructive">
          <AlertDescription>{accessError}</AlertDescription>
        </Alert>
      )}
      {!terminal && !closing && (
        <section
          className="meeting-prejoin-devices"
          data-kind={roomKind}
          aria-labelledby="prejoin-devices"
        >
          {roomKind === 'video' && (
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
                  <p>
                    {camera && check === null && !needsTest
                      ? 'Checking camera…'
                      : 'Camera preview is off'}
                  </p>
                </div>
              )}
            </div>
          )}
          <div className="meeting-prejoin-checks">
            <h3 id="prejoin-devices">
              {roomKind === 'audio' ? 'Microphone and audio' : 'Microphone and camera'}
            </h3>
            {roomKind === 'audio' && userId && (
              <MeetingSpeakerChoice userId={userId} checked={!!check?.ok} disabled={busy} />
            )}
            {roomKind === 'audio' && !userId && (
              <p>
                Listen through your current audio output. You can change the speaker in call
                settings.
              </p>
            )}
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
            {roomKind === 'video' && (
              <Field orientation="horizontal">
                <Checkbox
                  id="prejoin-camera"
                  checked={camera}
                  disabled={busy || waiting}
                  onCheckedChange={(checked) => setCamera(checked === true)}
                />
                <FieldLabel htmlFor="prejoin-camera">Join with camera</FieldLabel>
              </Field>
            )}
            <Field orientation="horizontal">
              <Checkbox
                id="prejoin-muted"
                checked={muted}
                disabled={busy}
                onCheckedChange={(checked) => setMuted(checked === true)}
              />
              <FieldLabel htmlFor="prejoin-muted">Join muted</FieldLabel>
            </Field>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                setNotice('');
                setNeedsTest(false);
                setAttempt((n) => n + 1);
                void load();
              }}
            >
              Test again
            </Button>
          </div>
        </section>
      )}
      <section className="meeting-prejoin-lobby" aria-labelledby="prejoin-lobby">
        <div>
          <h3 id="prejoin-lobby">Lobby</h3>
          <p role="status">
            {closing
              ? 'Withdraw your request before leaving the lobby.'
              : terminal ||
                (accessError
                  ? 'Meeting access could not be checked.'
                  : you
                    ? direct && elsewhere
                      ? 'You are in this meeting on another device or in another tab.'
                      : roomKind === 'audio' && you.state === 'none' && !lobby?.lobby.locked
                      ? 'Check your microphone, then join.'
                      : lobbyYouText(you, !!lobby?.lobby.locked)
                    : 'Checking meeting access…')}
          </p>
        </div>
        <div className="meeting-access-actions">
          <Button variant="outline" disabled={closing && busy} onClick={dismiss}>
            Cancel
          </Button>
          {!terminal && !closing && accessError && (
            <Button variant="outline" disabled={busy} onClick={() => void load()}>
              Retry access
            </Button>
          )}
          {!terminal &&
            !closing &&
            (you?.state === 'waiting' && you.canRequest ? (
              <Button variant="outline" disabled={busy} onClick={() => void withdraw()}>
                Leave the lobby
              </Button>
            ) : (
              <Button
                variant="default"
                disabled={busy || blocked || !!accessError || !you || !you.canRequest}
                onClick={() => void (direct ? enter() : ask())}
              >
                {direct
                  ? elsewhere ? 'Move here' : 'Join now'
                  : you?.state === 'rejected' || you?.state === 'removed'
                    ? 'Ask again'
                    : 'Join meeting'}
              </Button>
            ))}
        </div>
      </section>
    </div>
  );
}
