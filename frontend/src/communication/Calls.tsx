import { Button } from '@/components/ui/button';
import { Suspense, lazy, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Phone, PhoneCall, Video, CircleDot, FileText } from 'lucide-react';
import { businessKey } from '../data/businessAttempts';
import { callHistoryStatus, callKindLabel } from '../../../shared/communication/callHistory';
import { webPrejoin } from './callPrejoin';
import type { PrejoinResult } from '../../../shared/communication/callMedia';
import { type CallConnection, type CallReport, type CallSummary } from './CallRoom';
import MeetingCallRoom from './MeetingCallRoom';
import { joinCall, type PlacedConnection } from './joinCall';
import HuddleCard from './Huddle';
import { ApiError } from '../data/api';
import { CALL_GONE_CODES } from '../../../shared/communication/callLifecycle';
import { isSessionCall, joinHuddle, retryWhileBusy, type HuddleJoinOptions, type HuddleStart } from '../../../shared/communication/huddles';
import { registerWebDevice, useSignedInUserId } from './webDevice';
import {
  browserCapabilities,
  browserPreflightMessage,
  featureUnavailableMessage,
  type BrowserCapabilities,
  type CommunicationReadiness,
} from '../../../shared/communication/readiness';
import { canOfferHandoff, type CallMovedSource } from '../../../shared/communication/callReconnect';
import { Modal } from '../components/UI';
import { readRecording, type CallRecordingView } from '../../../shared/communication/callRecording';
import { joinWithRecordingConsent, recordingApi, type ConsentAnswer } from './callRecordingClient';
import { consentTitle, RecordingConsentContent } from './CallRecordingControls';
import CallRecordings from './CallRecordings';
import CallTranscripts from './CallTranscripts';
import { webCaptionApi } from './callCaptionsClient';
import '../styles/connect-dialogs.css';
import type { RecapPerson } from './MeetingRecap';

// T046: loaded only when someone opens a recap.
const MeetingRecap = lazy(() => import('./MeetingRecap'));

interface Call extends CallSummary {
  createdAt?: string;
  answered?: boolean;
  declined?: boolean;
  /** T044: the call's pending or running recording (absent from older servers). */
  recording?: unknown;
}

// Newest first, as the server orders them; enough to call someone back.
const HISTORY_ROWS = 10;

function CallHistory({
  calls,
  userId,
  disabled,
  onRedial,
  onRecap,
}: {
  calls: Call[];
  userId: string;
  disabled: boolean;
  onRedial?: (kind: string) => void;
  onRecap?: (call: string) => void;
}) {
  if (!calls.length) return null;
  return (
    <ul className="connect-call-history" aria-label="Recent calls">
      {calls.slice(0, HISTORY_ROWS).map((call) => {
        // T034: a huddle or voice room session rang nobody: it is never
        // missed or unanswered, and it is rejoined from the card, not redialled.
        const session = isSessionCall(call);
        const kind = session ? (call.mode === 'voice_room' ? 'Voice room' : 'Huddle') : callKindLabel(call.kind);
        const status = session ? (call.state === 'active' ? 'In progress' : 'Ended') : callHistoryStatus(call, userId);
        const direction = userId && call.createdBy === userId ? 'Outgoing' : 'Incoming';
        const created = call.createdAt ? new Date(call.createdAt) : undefined;
        const time =
          created && !Number.isNaN(created.getTime())
            ? created.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
            : '';
        const details = [kind, status, direction, time].filter(Boolean).join(', ');
        return (
          <li
            key={call.id}
            className={status === 'Missed' || status === 'Declined' ? 'connect-call-history-missed' : ''}
          >
            <span>
              {kind} · {status}
              <span className="connect-hint">
                {' '}
                · {direction}
                {time ? ` · ${time}` : ''}
              </span>
            </span>
            {status === 'Completed' && onRecap && (
              <Button
                className="button button-secondary button-small"
                aria-label={`Recap: ${details}`}
                onClick={() => onRecap(call.id)}
              >
                <FileText size={14} aria-hidden="true" />
                Recap
              </Button>
            )}
            {status !== 'In progress' && !session && onRedial && (
              <Button
                className="button button-secondary button-small"
                disabled={disabled}
                aria-label={`Call again: ${details}`}
                onClick={() => onRedial(call.kind)}
              >
                <PhoneCall size={14} aria-hidden="true" />
                Call again
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export default function Calls({
  conversation,
  name = 'Conversation',
  revision = 0,
  command,
  readiness,
  onRecheck,
  capabilities,
  report,
  prejoin,
  companyId,
  nameOf,
  moved,
  company,
  people,
}: {
  conversation: string;
  /** For the voice room's notes-thread link (T034). */
  companyId?: string;
  /** Display names for the huddle roster (T034). */
  nameOf?: (userId: string) => string;
  name?: string;
  revision?: number;
  command: <T>(path: string, body: unknown, method?: string) => Promise<T>;
  readiness?: CommunicationReadiness | null;
  onRecheck?: () => Promise<CommunicationReadiness | null>;
  capabilities?: BrowserCapabilities;
  /**
   * Sends participant reports directly (T028): no room refresh per report,
   * and keepalive for a leave on tab close. Without it, reports go through
   * `command`.
   */
  report?: CallReport;
  /** T029.02 prejoin check (injectable for tests). */
  prejoin?: (kind: string) => Promise<PrejoinResult>;
  /** T033: this user's realtime call_moved frames (absent: none). */
  moved?: CallMovedSource;
  /** T046: with both, a completed call offers its recap. */
  company?: string;
  people?: readonly RecapPerson[];
}) {
  const recordings = useMemo(() => (companyId ? recordingApi(companyId) : undefined), [companyId]);
  // T045: the room's caption transcripts.
  const transcripts = useMemo(() => (companyId ? webCaptionApi(companyId) : undefined), [companyId]);
  const [consentAsk, setConsentAsk] = useState<{
    view: CallRecordingView;
    resolve: (answer: ConsentAnswer) => void;
  } | null>(null);
  const askConsent = (view: CallRecordingView) =>
    new Promise<ConsentAnswer>((resolve) => setConsentAsk({ view, resolve }));
  const answerConsent = (answer: ConsentAnswer) => {
    consentAsk?.resolve(answer);
    setConsentAsk(null);
  };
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
  const [connection, setConnection] = useState<PlacedConnection | null>(null);
  const [available, setAvailable] = useState<Call[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [recapCall, setRecapCall] = useState('');
  const attempt = useRef<{ kind: string; retryKey: string; id?: string } | null>(null);
  const alive = useRef(true);
  const loadSequence = useRef(0);
  async function load() {
    const sequence = ++loadSequence.current;
    // Rows carry answered/declined, so this one read feeds both the join
    // actions and the history; ended rows are limited to the member's
    // current interval exactly as with ?history=1 (A09).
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
  async function join(id: string, kind: string) {
    if (browserBlocked) throw new Error(browserBlocked);
    // T029.02: permissions, devices and network before taking the reservation.
    const check = await (prejoin ?? ((k: string) => webPrejoin(k, undefined, capabilities)))(kind);
    if (!check.ok) throw new Error(check.blocking);
    // Reuses this browser's registration so joins do not pile up duplicate devices.
    // The token takes this device's answer reservation (T028); this client
    // sends lifecycle reports, so the server bounds its connecting state.
    // T042: joinCall joins where the server has the person in a meeting (the
    // main room or a breakout room). T044: a recording waiting for this
    // person's consent is answered first (prejoin when the row shows it, or
    // after a 409 on the main-room token; a breakout room is never recorded).
    const known = readRecording(available.find((call) => call.id === id)?.recording);
    const result = await joinWithRecordingConsent(
      () => joinCall(command, userId, id, () => alive.current, { lifecycleReports: true }),
      recordings,
      id,
      askConsent,
      known,
    );
    if (alive.current)
      setConnection({ ...result, prejoin: { audioOnly: check.audioOnly, warning: check.warning } });
  }
  // T034: join the room's huddle or voice room (created for the first
  // joiner), then the T028 token for this device. Nobody is rung.
  async function joinSession(options: HuddleJoinOptions & { kind: 'audio' | 'video' }) {
    if (busy) return;
    setBusy(true);
    setError('');
    setHandoff(null);
    let session: { id: string; kind: string } | undefined;
    try {
      if (!(await admitted())) return;
      // T029.02 before taking the reservation, as for every other join.
      // T043: a stage is joined without capture, so a listener needs no
      // microphone; the browser asks when a speaker turns theirs on.
      const check = options.stage
        ? { ok: true, blocking: '', audioOnly: true, warning: '' }
        : await (prejoin ?? ((k: string) => webPrejoin(k, undefined, capabilities)))(options.kind);
      if (!check.ok) throw new Error(check.blocking);
      const deviceId = await registerWebDevice(userId);
      if (!alive.current) return;
      const { connection: result } = await joinHuddle<CallConnection>(
        {
          start: async (body) => {
            const started = await command<HuddleStart>(`/conversations/${conversation}/huddle`, body);
            session = started.call;
            return started;
          },
          // T044: a huddle or voice room join answers a recording waiting
          // for this person's consent like any other join.
          token: (id, body) =>
            joinWithRecordingConsent(() => command<CallConnection>(`/calls/${id}/token`, body), recordings, id, askConsent),
        },
        deviceId,
        options,
        (e) => e instanceof ApiError && CALL_GONE_CODES.includes(e.code),
      );
      // A voice room that turns out to be video after an audio check joins
      // audio only (the check is not re-run after the reservation).
      const audioOnly = check.audioOnly || (result.call.kind === 'video' && options.kind !== 'video');
      if (alive.current) setConnection({ ...result, deviceId, prejoin: { audioOnly, warning: check.warning } });
    } catch (e) {
      // T033: the person is in this session on another device: offer to move it.
      if (!session || !canOfferHandoff((e as { code?: string } | null)?.code)) throw e;
      if (alive.current) setHandoff({ id: session.id, kind: session.kind });
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  async function joinAdmitted(id: string, kind: string) {
    setHandoff(null);
    try {
      if (await admitted()) await join(id, kind);
    } catch (e) {
      // T033: the person is in this call on another device: offer to move it.
      if (canOfferHandoff((e as { code?: string } | null)?.code)) {
        if (alive.current) setHandoff({ id, kind });
        return;
      }
      throw e;
    }
  }
  // T033.03: explicit transfer of the person's live call to this browser.
  const [handoff, setHandoff] = useState<{ id: string; kind: string } | null>(null);
  async function moveHere(id: string, kind: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const check = await (prejoin ?? ((k: string) => webPrejoin(k, undefined, capabilities)))(kind);
      if (!check.ok) throw new Error(check.blocking);
      const deviceId = await registerWebDevice(userId);
      if (!alive.current) return;
      // T044: moving the call here needs consent to its recording too.
      const result = await joinWithRecordingConsent(
        () =>
          command<CallConnection>(`/calls/${id}/handoff`, {
            deviceId,
            // T043: this build joins a stage muted (an older one would be refused).
            stage: true,
          }),
        recordings,
        id,
        askConsent,
      );
      if (alive.current) {
        setHandoff(null);
        setConnection({ ...result, deviceId, prejoin: { audioOnly: check.audioOnly, warning: check.warning } });
      }
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setBusy(false);
    }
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
      await join(pending.id, pending.kind);
      attempt.current = null;
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  const leave = (id: string) =>
    setConnection((current) => (current?.call.id === id ? null : current));
  return (
    <section aria-label="Conversation calls" className="connect-calls">
      {connection ? (
        <MeetingCallRoom
          key={connection.call.id}
          connection={connection}
          request={command}
          name={name}
          userId={userId}
          onClose={() => leave(connection.call.id)}
          onDisconnected={() => void load().catch((e) => setError(e.message))}
          onRefused={(e) => {
            setError((e as Error).message);
            void load().catch(() => undefined);
          }}
          joinBody={{ lifecycleReports: true }}
          consent={(id, join) => joinWithRecordingConsent(join, recordings, id, askConsent)}
          endCall={(call) => command(`/calls/${call.id}/end`, { expectedVersion: call.version })}
          report={report ?? ((id, body) => command(`/calls/${id}/participant`, body))}
          renew={(id, body) => command<CallConnection>(`/calls/${id}/renew`, body)}
          moved={moved}
          company={companyId}
          // T039/T043: a fresh token for this device when the server refuses
          // the one in use (a host restricted the person, or a stage role
          // changed, after it was issued). One mechanism for meetings and
          // stages; a stage join waits out a busy stage (stage_busy).
          rejoin={(grantId) =>
            (connection.call.stage
              ? retryWhileBusy(() =>
                  command<CallConnection>(`/calls/${connection.call.id}/token`, {
                    deviceId: connection.deviceId,
                    lifecycleReports: true,
                    stage: true,
                    ...(grantId ? { rejoinOf: grantId } : {}),
                  }),
                )
              : command<CallConnection>(`/calls/${connection.call.id}/token`, {
                  deviceId: connection.deviceId,
                  lifecycleReports: true,
                })
            ).catch((e: unknown) => {
              // The call screen closes; the reason stays shown here.
              if (alive.current) setError((e as Error).message);
              throw e;
            })
          }
          onReplaced={(fresh) =>
            setConnection((old) => (old?.call.id === fresh.call.id ? { ...old, ...fresh } : old))
          }
          stage={
            connection.call.stage
              ? { conversation, command, revision, nameOf: nameOf ?? (() => '') }
              : undefined
          }
          recording={recordings && { api: recordings, revision }}
          captions={companyId ? { company: companyId, revision } : undefined}
        />
      ) : (
        <>
          <HuddleCard
            conversation={conversation}
            companyId={companyId}
            revision={revision}
            command={command}
            nameOf={nameOf ?? (() => '')}
            userId={userId}
            canAct={!browserBlocked}
            busy={busy}
            onJoin={joinSession}
          />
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
              .filter((c) => c.state === 'active' && !isSessionCall(c))
              .map((c) => (
                <Button
                  className="button button-primary button-small"
                  disabled={busy || !!browserBlocked}
                  aria-disabled={gated}
                  aria-describedby={describedBy}
                  key={c.id}
                  onClick={() => void joinAdmitted(c.id, c.kind).catch((e) => setError(e.message))}
                >
                  <CircleDot size={14} aria-hidden="true" />
                  Join {c.kind} call
                </Button>
              ))}
            {handoff && (
              <div role="group" aria-label="Call on another device" className="connect-call-handoff">
                <p className="connect-hint">You are in this call on another device.</p>
                <Button
                  className="button button-primary button-small"
                  disabled={busy || !!browserBlocked}
                  onClick={() => void moveHere(handoff.id, handoff.kind)}
                >
                  <PhoneCall size={14} aria-hidden="true" />
                  Move call here
                </Button>
              </div>
            )}
          </div>
          <CallHistory
            calls={available}
            userId={userId}
            disabled={busy || !!browserBlocked}
            onRedial={attempt.current ? undefined : (kind) => void start(kind)}
            onRecap={company ? setRecapCall : undefined}
          />
          {recordings && <CallRecordings conversation={conversation} api={recordings} revision={revision} />}
          {transcripts && <CallTranscripts conversation={conversation} api={transcripts} revision={revision} />}
        </>
      )}
      {consentAsk && (
        <Modal open title={consentTitle(consentAsk.view)} onClose={() => answerConsent('dismissed')}>
          <RecordingConsentContent joining onDecide={answerConsent} />
        </Modal>
      )}
      {company && recapCall && (
        <Suspense fallback={null}>
          <MeetingRecap
            key={recapCall}
            company={company}
            call={recapCall}
            people={people ?? []}
            onClose={() => setRecapCall('')}
          />
        </Suspense>
      )}
      {error && !connection && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
    </section>
  );
}
