import { Button } from '@/components/ui/button';
import { Suspense, lazy, useEffect, useId, useRef, useState } from 'react';
import { Phone, PhoneCall, Video, CircleDot, FileText } from 'lucide-react';
import { businessKey } from '../data/businessAttempts';
import { callHistoryStatus, callKindLabel } from '../../../shared/communication/callHistory';
import CallRoom, { type CallConnection, type CallSummary } from './CallRoom';
import { registerWebDevice, useSignedInUserId } from './webDevice';
import {
  browserCapabilities,
  browserPreflightMessage,
  featureUnavailableMessage,
  type BrowserCapabilities,
  type CommunicationReadiness,
} from '../../../shared/communication/readiness';
import '../styles/connect-dialogs.css';
import type { RecapPerson } from './MeetingRecap';

// T046: loaded only when someone opens a recap.
const MeetingRecap = lazy(() => import('./MeetingRecap'));

interface Call extends CallSummary {
  createdAt?: string;
  answered?: boolean;
  declined?: boolean;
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
        const kind = callKindLabel(call.kind);
        const status = callHistoryStatus(call, userId);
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
            {status !== 'In progress' && onRedial && (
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
  company,
  people,
}: {
  conversation: string;
  name?: string;
  revision?: number;
  command: <T>(path: string, body: unknown, method?: string) => Promise<T>;
  readiness?: CommunicationReadiness | null;
  onRecheck?: () => Promise<CommunicationReadiness | null>;
  capabilities?: BrowserCapabilities;
  /** T046: with both, a completed call offers its recap. */
  company?: string;
  people?: readonly RecapPerson[];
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
  const [connection, setConnection] = useState<CallConnection | null>(null);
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
  async function join(id: string) {
    if (browserBlocked) throw new Error(browserBlocked);
    // Reuses this browser's registration so joins do not pile up duplicate devices.
    const deviceId = await registerWebDevice(userId);
    if (!alive.current) return;
    const result = await command<CallConnection>(`/calls/${id}/token`, {
      deviceId,
    });
    if (alive.current) setConnection(result);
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
  const leave = (id: string) =>
    setConnection((current) => (current?.call.id === id ? null : current));
  return (
    <section aria-label="Conversation calls" className="connect-calls">
      {connection ? (
        <CallRoom
          key={connection.call.id}
          connection={connection}
          name={name}
          userId={userId}
          onClose={() => leave(connection.call.id)}
          onDisconnected={() => void load().catch((e) => setError(e.message))}
          endCall={(call) => command(`/calls/${call.id}/end`, { expectedVersion: call.version })}
        />
      ) : (
        <>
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
          <CallHistory
            calls={available}
            userId={userId}
            disabled={busy || !!browserBlocked}
            onRedial={attempt.current ? undefined : (kind) => void start(kind)}
            onRecap={company ? setRecapCall : undefined}
          />
        </>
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
