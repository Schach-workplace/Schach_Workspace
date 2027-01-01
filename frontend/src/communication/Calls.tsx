import { Button } from '@/components/ui/button';
import { CallEndedNotice } from './CallEndedNotice';
import {
  Suspense,
  lazy,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Phone,
  PhoneCall,
  Video,
  CircleDot,
  FileText,
} from 'lucide-react';
import { businessKey } from '../data/businessAttempts';
import { callHistoryStatus, callKindLabel } from '../../../shared/communication/callHistory';
import { webPrejoin } from './callPrejoin';
import type { PrejoinResult } from '../../../shared/communication/callMedia';
import { type CallConnection, type CallReport, type CallSummary } from './CallRoom';
import { joinCall, type PlacedConnection } from './joinCall';
import HuddleCard from './Huddle';
import { ApiError } from '../data/api';
import { CALL_GONE_CODES } from '../../../shared/communication/callLifecycle';
import {
  isSessionCall,
  joinHuddle,
  retryWhileBusy,
  type HuddleJoinOptions,
  type HuddleStart,
} from '../../../shared/communication/huddles';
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
import { useWorkspaceCallHost } from './WorkspaceCallHost';

// T046: loaded only when someone opens a recap.
const MeetingRecap = lazy(() => import('./MeetingRecap'));
const MeetingCallRoom = lazy(() => import('./MeetingCallRoom'));

interface Call extends CallSummary {
  createdAt?: string;
  connectedAt?: string;
  endedAt?: string;
  answered?: boolean;
  declined?: boolean;
  meeting?: boolean;
  /** The words of the call were written down and this person may read them. */
  hasTranscript?: boolean;
  /** T044: the call's pending or running recording (absent from older servers). */
  recording?: unknown;
}

export interface CallTimelineEntry {
  id: string;
  createdAt: string;
  card: ReactNode;
}

export interface ConversationCallLayout {
  controls: ReactNode;
  details: ReactNode;
  notices: ReactNode;
  history: CallTimelineEntry[];
}

function CallHistoryCard({
  call,
  userId,
  disabled,
  onRedial,
  onJoin,
  onRecap,
  inline = false,
}: {
  call: Call;
  userId: string;
  disabled: boolean;
  onRedial?: (kind: string) => void;
  onJoin?: () => void;
  onRecap?: (call: string) => void;
  inline?: boolean;
}) {
  // Huddles and voice rooms ring nobody and are rejoined from their room card.
  const session = isSessionCall(call);
  const kind = session
    ? call.mode === 'voice_room'
      ? 'Voice room'
      : 'Huddle'
    : callKindLabel(call.kind);
  const status = session
    ? call.state === 'active'
      ? 'In progress'
      : 'Ended'
    : callHistoryStatus(call, userId);
  const outgoing = !!userId && call.createdBy === userId;
  const direction = outgoing ? 'Outgoing' : 'Incoming';
  const created = call.createdAt ? new Date(call.createdAt) : undefined;
  const time =
    created && !Number.isNaN(created.getTime())
      ? created.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
      : '';
  const details = [kind, status, direction, time].filter(Boolean).join(', ');
  const missed = status === 'Missed' || status === 'Declined';
  const elapsed = Date.parse(call.endedAt ?? '') - Date.parse(call.connectedAt ?? '');
  const seconds = Math.floor(elapsed / 1000);
  const duration =
    status === 'Completed' && seconds >= 0
      ? [
          Math.floor(seconds / 3600) ? `${Math.floor(seconds / 3600)}h` : '',
          Math.floor(seconds / 60) % 60 ? `${Math.floor(seconds / 60) % 60}m` : '',
          `${seconds % 60}s`,
        ]
          .filter(Boolean)
          .join(' ')
      : '';
  const KindIcon = call.kind === 'video' ? Video : Phone;
  const DirectionIcon = outgoing ? ArrowUpRight : ArrowDownLeft;
  return (
    <article
      className={`connect-call-card${outgoing ? ' connect-call-card-outgoing' : ''}${missed ? ' connect-call-card-missed' : ''}`}
    >
      <span className="connect-call-card-icon" aria-hidden="true">
        <KindIcon size={18} />
      </span>
      <div className="connect-call-card-copy">
        <strong>
          {kind} · {status}
        </strong>
        <span className="connect-call-card-meta">
          {!session && (
            <>
              <DirectionIcon size={13} aria-hidden="true" />
              {direction}
            </>
          )}
          {duration && <span>· {duration}</span>}
          {time && (
            <time dateTime={call.createdAt}>
              {inline
                ? created!.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
                : time}
            </time>
          )}
        </span>
      </div>
      {/* Only with its words there is something to recap (owner, 1 January 2027) */}
      {status === 'Completed' && call.hasTranscript && onRecap && (
        <Button
          className="connect-icon"
          aria-label={`Recap: ${details}`}
          title="Open call recap"
          onClick={() => onRecap(call.id)}
        >
          <FileText size={17} aria-hidden="true" />
        </Button>
      )}
      {status === 'In progress' && onJoin && (
        <Button
          className="connect-icon"
          disabled={disabled}
          aria-label={`Join ${kind.toLowerCase()}`}
          title={`Join ${kind.toLowerCase()}`}
          onClick={onJoin}
        >
          <KindIcon size={17} aria-hidden="true" />
        </Button>
      )}
      {status !== 'In progress' && !session && onRedial && (
        <Button
          className="connect-icon"
          disabled={disabled}
          aria-label={`Call again: ${details}`}
          title="Call again"
          onClick={() => onRedial(call.kind)}
        >
          <KindIcon size={17} aria-hidden="true" />
        </Button>
      )}
    </article>
  );
}

export default function Calls({
  conversation,
  groupCall = false,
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
  enabled = true,
  children,
  onHistoryLayout,
}: {
  conversation: string;
  /** Derived from the authorized conversation kind, even before others join. */
  groupCall?: boolean;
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
  /** T046: with both, a completed call that was written down offers its recap. */
  company?: string;
  people?: readonly RecapPerson[];
  enabled?: boolean;
  children?: (layout?: ConversationCallLayout) => ReactNode;
  onHistoryLayout?: () => void;
}) {
  const recordings = useMemo(() => (companyId ? recordingApi(companyId) : undefined), [companyId]);
  // T045: the room's caption transcripts.
  const transcripts = useMemo(
    () => (companyId ? webCaptionApi(companyId) : undefined),
    [companyId],
  );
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
  const host = useWorkspaceCallHost();
  const hostRef = useRef(host);
  hostRef.current = host;
  const pendingConsent = useRef(consentAsk);
  pendingConsent.current = consentAsk;
  useEffect(() => () => pendingConsent.current?.resolve('dismissed'), []);
  useEffect(() => {
    if (host?.active) pendingConsent.current?.resolve('dismissed');
  }, [host?.active]);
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
  const present = (next: PlacedConnection) => {
    const current = hostRef.current;
    if (current && companyId) {
      if (
        !current.open({
          company: companyId,
          userId,
          conversationId: conversation,
          groupCall,
          connection: next,
          name,
        })
      )
        throw new Error('A call is already open or the workspace changed.');
    } else setConnection(next);
  };
  const [endedId, setEndedId] = useState('');
  const [available, setAvailable] = useState<Call[]>([]);
  const regularCalls = available.filter((call) => !call.meeting);
  useLayoutEffect(() => {
    if (
      !connection ||
      !available.some((call) => call.id === connection.call.id && call.state !== 'active')
    )
      return;
    // History can see the terminal state before the media room does.
    if (!connection.place && !isSessionCall(connection.call)) setEndedId(connection.call.id);
    setConnection(null);
  }, [available, connection]);
  const syncHistoryLayout = useEffectEvent(() => onHistoryLayout?.());
  useLayoutEffect(() => {
    if (enabled && available.length) syncHistoryLayout();
  }, [enabled, available]);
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
    if (alive.current && sequence === loadSequence.current) setAvailable(v.calls);
  }
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, [conversation]);
  useEffect(() => {
    if (!enabled) return;
    void load().catch((e) => {
      if (alive.current) setError(e.message);
    });
    return () => {
      loadSequence.current++;
    };
  }, [conversation, revision, enabled, host?.active]);
  async function checkPrejoin(kind: string) {
    if (browserBlocked) throw new Error(browserBlocked);
    const check = await (prejoin ?? ((k: string) => webPrejoin(k, undefined, capabilities)))(kind);
    if (!check.ok) throw new Error(check.blocking);
    return check;
  }
  async function join(id: string, check: PrejoinResult) {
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
      present({ ...result, prejoin: { audioOnly: check.audioOnly, warning: check.warning } });
  }
  // T034: join the room's huddle or voice room (created for the first
  // joiner), then the T028 token for this device. Nobody is rung.
  async function joinSession(options: HuddleJoinOptions & { kind: 'audio' | 'video' }) {
    if (busy || hostRef.current?.active) return;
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
        : await checkPrejoin(options.kind);
      const deviceId = await registerWebDevice(userId);
      if (!alive.current) return;
      const { connection: result } = await joinHuddle<CallConnection>(
        {
          start: async (body) => {
            const started = await command<HuddleStart>(
              `/conversations/${conversation}/huddle`,
              body,
            );
            session = started.call;
            return started;
          },
          // T044: a huddle or voice room join answers a recording waiting
          // for this person's consent like any other join.
          token: (id, body) =>
            joinWithRecordingConsent(
              () => command<CallConnection>(`/calls/${id}/token`, body),
              recordings,
              id,
              askConsent,
            ),
        },
        deviceId,
        options,
        (e) => e instanceof ApiError && CALL_GONE_CODES.includes(e.code),
      );
      // A voice room that turns out to be video after an audio check joins
      // audio only (the check is not re-run after the reservation).
      const audioOnly =
        check.audioOnly || (result.call.kind === 'video' && options.kind !== 'video');
      if (alive.current)
        present({ ...result, deviceId, prejoin: { audioOnly, warning: check.warning } });
    } catch (e) {
      // T033: the person is in this session on another device: offer to move it.
      if (!session || !canOfferHandoff((e as { code?: string } | null)?.code)) throw e;
      if (alive.current) setHandoff({ id: session.id, kind: session.kind });
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  async function joinAdmitted(id: string, kind: string) {
    if (busy || hostRef.current?.active) return;
    setBusy(true);
    setError('');
    setHandoff(null);
    try {
      if (await admitted()) await join(id, await checkPrejoin(kind));
    } catch (e) {
      // T033: the person is in this call on another device: offer to move it.
      if (canOfferHandoff((e as { code?: string } | null)?.code)) {
        if (alive.current) setHandoff({ id, kind });
        return;
      }
      throw e;
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  // T033.03: explicit transfer of the person's live call to this browser.
  const [handoff, setHandoff] = useState<{ id: string; kind: string } | null>(null);
  async function moveHere(id: string, kind: string) {
    if (busy || hostRef.current?.active) return;
    setBusy(true);
    setError('');
    try {
      const check = await checkPrejoin(kind);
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
        present({
          ...result,
          deviceId,
          prejoin: { audioOnly: check.audioOnly, warning: check.warning },
        });
      }
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  async function start(kind: string) {
    if (busy || hostRef.current?.active) return;
    setBusy(true);
    setError('');
    try {
      if (!(await admitted())) return;
      // Check access to capture before creating a call that rings other people.
      const check = await checkPrejoin(attempt.current?.kind ?? kind);
      if (!alive.current) return;
      const pending = attempt.current ?? { kind, retryKey: businessKey() };
      attempt.current = pending;
      if (!pending.id) {
        const call = await command<{ id: string }>(`/conversations/${conversation}/calls`, {
          kind: pending.kind,
          retryKey: pending.retryKey,
        });
        pending.id = call.id;
      }
      await join(pending.id, check);
      attempt.current = null;
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  const leave = (id: string) =>
    setConnection((current) => (current?.call.id === id ? null : current));
  if (!enabled) return children?.() ?? null;

  const pendingKind = attempt.current?.kind;
  const actionDisabled = busy || !!browserBlocked || !!connection || !!host?.active;
  const joinActiveCall = (call: Call) =>
    void joinAdmitted(call.id, call.kind).catch((e) => setError(e.message));
  const controls = (
    <div
      className={children ? 'connect-header-calls' : 'connect-call-actions'}
      role="group"
      aria-label="Call controls"
    >
      {pendingKind ? (
        <Button
          className={
            children ? 'connect-icon connect-header-call' : 'button button-secondary button-small'
          }
          disabled={actionDisabled}
          aria-disabled={gated}
          aria-describedby={describedBy}
          aria-label="Retry same call"
          title="Retry same call"
          onClick={() => void start(pendingKind)}
        >
          <PhoneCall size={19} aria-hidden="true" />
          {!children && 'Retry same call'}
        </Button>
      ) : (
        <>
          <Button
            className={
              children ? 'connect-icon connect-header-call' : 'button button-secondary button-small'
            }
            disabled={actionDisabled}
            aria-disabled={gated}
            aria-describedby={describedBy}
            aria-label={children ? 'Voice call' : undefined}
            title="Voice call"
            onClick={() => void start('audio')}
          >
            <Phone size={children ? 19 : 14} aria-hidden="true" />
            {!children && 'Start audio call'}
          </Button>
          <Button
            className={
              children ? 'connect-icon connect-header-call' : 'button button-secondary button-small'
            }
            disabled={actionDisabled}
            aria-disabled={gated}
            aria-describedby={describedBy}
            aria-label={children ? 'Video call' : undefined}
            title="Video call"
            onClick={() => void start('video')}
          >
            <Video size={children ? 20 : 14} aria-hidden="true" />
            {!children && 'Start video call'}
          </Button>
        </>
      )}
    </div>
  );
  const notices = (
    <>
      {!!unavailable && (
        <p
          id={noticeId}
          role="status"
          aria-label="Calls unavailable"
          className="connect-hint connect-call-notice"
        >
          {unavailable}
        </p>
      )}
      {error && !connection && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
      {handoff && !connection && (
        <div role="group" aria-label="Call on another device" className="connect-call-handoff">
          <p className="connect-hint">You are in this call on another device.</p>
          <Button
            className="button button-primary button-small"
            disabled={actionDisabled}
            onClick={() => void moveHere(handoff.id, handoff.kind)}
          >
            <PhoneCall size={14} aria-hidden="true" />
            Move call here
          </Button>
        </div>
      )}
    </>
  );
  const details = !connection && (
    <section aria-label="Conversation calls" className="connect-calls">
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
        {regularCalls
          .filter((call) => call.state === 'active' && !isSessionCall(call))
          .map((call) => (
            <Button
              className="button button-primary button-small"
              disabled={actionDisabled}
              aria-disabled={gated}
              aria-describedby={describedBy}
              key={call.id}
              onClick={() => joinActiveCall(call)}
            >
              <CircleDot size={14} aria-hidden="true" />
              Join {call.kind} call
            </Button>
          ))}
      </div>
      {recordings && (
        <CallRecordings conversation={conversation} api={recordings} revision={revision} />
      )}
      {transcripts && (
        <CallTranscripts conversation={conversation} api={transcripts} revision={revision} company={companyId} people={people} />
      )}
    </section>
  );
  const callCard = (call: Call) => (
    <CallHistoryCard
      call={call}
      userId={userId}
      disabled={actionDisabled}
      onJoin={
        children && call.state === 'active' && !isSessionCall(call)
          ? () => joinActiveCall(call)
          : undefined
      }
      onRedial={pendingKind ? undefined : (kind) => void start(kind)}
      onRecap={company ? setRecapCall : undefined}
      inline={!!children}
    />
  );
  return (
    <>
      {children
        ? children({
            controls,
            details,
            notices,
            history: regularCalls.flatMap((call) =>
              call.createdAt && Number.isFinite(Date.parse(call.createdAt))
                ? [{ id: call.id, createdAt: call.createdAt, card: callCard(call) }]
                : [],
            ),
          })
        : !connection && (
            <>
              {notices}
              {controls}
              {details}
              {regularCalls.length > 0 && (
                <ul className="connect-call-history" aria-label="Recent calls">
                  {regularCalls.slice(0, 10).map((call) => (
                    <li key={call.id}>{callCard(call)}</li>
                  ))}
                </ul>
              )}
            </>
          )}
      {connection && (
        <Suspense
          fallback={
            <p className="connect-hint connect-call-notice" role="status">
              Opening call…
            </p>
          }
        >
          <MeetingCallRoom
            key={connection.call.id}
            connection={connection}
            request={command}
            conversationId={conversation}
            groupCall={groupCall}
            name={name}
            userId={userId}
            onClose={(result) => {
              if (result === 'ended') setEndedId(connection.call.id);
              leave(connection.call.id);
            }}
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
        </Suspense>
      )}
      <CallEndedNotice callId={endedId} company={companyId} userId={userId} />
      {consentAsk && (
        <Modal
          open
          title={consentTitle(consentAsk.view)}
          onClose={() => answerConsent('dismissed')}
        >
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
    </>
  );
}
