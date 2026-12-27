// Connect 2.0 T051: the administrator's Connect policy (retention, meeting
// guests, who may change what, holds and audit exports). Each control is
// offered only when the server says this person may use it; the server
// enforces every rule again.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { useConfirmation } from '../components/ConfirmationDialog';
import { downloadAuditExport } from '../data/api';
import type { WorkspaceData } from '../types';
import { communicationRequest } from './api';
import { commitReviewed, policyError, RetentionEditor } from './RetentionEditor';
import {
  auditExportsPath,
  editorChoices,
  editorLabel,
  exportStateText,
  policyPath,
  releaseText,
  daysText,
  ruleText,
  RETENTION_FIELDS,
  type AuditExport,
  type ConnectPolicy,
  type EditorRole,
  type EffectiveRetention,
  type PolicyArea,
  type RetentionEffect,
  type RetentionHold,
} from '../../../shared/communication/policy';
import { MAX_GUEST_LINK_USES } from '../../../shared/communication/meetingGuests';
import '../styles/connect-policy.css';

type Run = (fn: () => Promise<unknown>, done?: string) => Promise<void>;

const day = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';

const guestLifetimes = [
  { minutes: 60, label: '1 hour' },
  { minutes: 24 * 60, label: '1 day' },
  { minutes: 7 * 24 * 60, label: '7 days' },
  { minutes: 30 * 24 * 60, label: '30 days' },
];

const areas: { area: PolicyArea; field: string; label: string }[] = [
  { area: 'retention', field: 'retentionEditor', label: 'Retention' },
  { area: 'guests', field: 'guestEditor', label: 'Meeting guests' },
  { area: 'holds', field: 'holdEditor', label: 'Retention holds' },
  { area: 'exports', field: 'exportEditor', label: 'Audit exports' },
];

export default function ConnectPolicyPanel({ data }: { data: WorkspaceData }) {
  const company = data.company.id;
  const [policy, setPolicy] = useState<ConnectPolicy | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const name = (id: string) => data.people.find((p) => p.id === id)?.name ?? 'Former member';

  const load = useCallback(async () => {
    const run = ++generation.current;
    try {
      const view = await communicationRequest<ConnectPolicy>(company, policyPath);
      if (run === generation.current) setPolicy(view);
    } catch (e) {
      if (run === generation.current) setError(policyError(e));
    }
  }, [company]);
  useEffect(() => {
    setPolicy(null);
    setError('');
    void load();
    return () => {
      generation.current++;
    };
  }, [load]);

  const run: Run = async (fn, done = '') => {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await fn();
      setStatus(done);
    } catch (e) {
      setError(policyError(e));
      await load();
    } finally {
      setBusy(false);
    }
  };
  const patch = (change: Record<string, unknown>, done: string) =>
    run(async () => {
      setPolicy(
        await communicationRequest<ConnectPolicy>(company, policyPath, {
          method: 'PATCH',
          body: { ...change, expectedVersion: policy?.version },
        }),
      );
    }, done);

  if (!policy)
    return error ? (
      <p role="alert" className="connect-error">
        {error}
      </p>
    ) : (
      <p role="status" className="muted">
        Loading the Connect policy…
      </p>
    );
  const fallback = Object.fromEntries(
    RETENTION_FIELDS.map((f) => [f.kind, { days: policy.defaults[f.kind], source: 'deployment' }]),
  ) as unknown as EffectiveRetention;

  return (
    <div className="connect-policy">
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
      {status && <p role="status">{status}</p>}

      <Card as="section" className="panel" aria-label="Retention">
        <h2>Retention</h2>
        <p className="muted">
          Applies to every conversation without its own retention. Direct messages always follow it.
        </p>
        {policy.can.retention ? (
          <RetentionEditor<ConnectPolicy>
            companyId={company}
            path={policyPath}
            version={policy.version}
            values={policy.overrides}
            fallback={fallback}
            limits={policy.limits}
            onSaved={setPolicy}
            onConflict={() => void load()}
          />
        ) : (
          <ul>
            {RETENTION_FIELDS.map((f) => (
              <li key={f.kind}>
                {f.label}: {ruleText(policy.retention[f.kind])}
              </li>
            ))}
          </ul>
        )}
        <h3>Conversations with their own retention</h3>
        {policy.rooms.length === 0 && policy.hiddenRooms === 0 ? (
          <p className="muted">None. Set one in a conversation&apos;s settings.</p>
        ) : (
          <ul className="policy-list">
            {policy.rooms.map((room) => (
              <li key={room.conversationId}>
                <strong>{room.title}</strong>
                <span className="muted">
                  {RETENTION_FIELDS.filter((f) => room.retention[f.kind].source === 'room')
                    .map((f) => `${f.label}: ${daysText(room.retention[f.kind].days)}`)
                    .join(' · ')}
                </span>
              </li>
            ))}
            {policy.hiddenRooms > 0 && (
              <li className="muted">
                {policy.hiddenRooms} private{' '}
                {policy.hiddenRooms === 1 ? 'conversation' : 'conversations'} you are not in
              </li>
            )}
            {policy.moreRooms && <li className="muted">More conversations are not listed.</li>}
          </ul>
        )}
        <p className="muted">
          {policy.removedLast30Days.length
            ? `Deleted in the last 30 days: ${policy.removedLast30Days
                .map((l) => `${l.count.toLocaleString('en')} ${l.label.toLowerCase()}`)
                .join(', ')}.`
            : 'Nothing was deleted by retention in the last 30 days.'}
          {policy.lastSweepAt && ` Last full check: ${day(policy.lastSweepAt)}.`}
        </p>
      </Card>

      <GuestPolicy policy={policy} busy={busy} patch={patch} />
      <Governance policy={policy} busy={busy} patch={patch} />
      <Holds company={company} policy={policy} busy={busy} run={run} reload={load} name={name} />
      {policy.can.exports && (
        <AuditExports company={company} busy={busy} run={run} name={name} me={data.me.id} />
      )}
    </div>
  );
}

type Patch = (change: Record<string, unknown>, done: string) => Promise<void>;

function GuestPolicy({ policy, busy, patch }: { policy: ConnectPolicy; busy: boolean; patch: Patch }) {
  const { guests } = policy;
  const id = useId();
  const disabled = busy || !policy.can.guests;
  const lifetime = guests.linkMaxMinutes?.toString() ?? '';
  const known = guestLifetimes.some((l) => String(l.minutes) === lifetime);
  return (
    <Card as="section" className="panel" aria-label="Meeting guests">
      <h2>Meeting guests</h2>
      <p className="muted">
        Guests can join scheduled meetings only, after a host admits them. Stricter settings also
        apply to links already sent.
      </p>
      <Label className="policy-check" htmlFor={id}>
        <Checkbox
          id={id}
          checked={guests.allowed}
          disabled={disabled}
          onCheckedChange={(checked) =>
            void patch(
              { guestsAllowed: checked === true },
              checked === true ? 'Meeting guests are allowed.' : 'Meeting guests are switched off.',
            )
          }
        />
        Allow guests in meetings
      </Label>
      <div className="policy-fields">
        <div className="policy-field">
          <Label>
            A guest link works for at most
            <WorkspaceSelect
              aria-label="Guest link lifetime"
              value={lifetime}
              disabled={disabled || !guests.allowed}
              onValueChange={(value) =>
                void patch(
                  { guestLinkMaxMinutes: value ? Number(value) : null },
                  'Guest link lifetime saved.',
                )
              }
            >
              <SelectOption value="">Until the meeting ends</SelectOption>
              {guestLifetimes.map((l) => (
                <SelectOption key={l.minutes} value={String(l.minutes)}>
                  {l.label}
                </SelectOption>
              ))}
              {lifetime && !known && (
                <SelectOption value={lifetime}>{lifetime} minutes</SelectOption>
              )}
            </WorkspaceSelect>
          </Label>
        </div>
        <div className="policy-field">
          <Label>
            One link admits at most
            <WorkspaceSelect
              aria-label="Guests per link"
              value={guests.linkMaxUses?.toString() ?? ''}
              disabled={disabled || !guests.allowed}
              onValueChange={(value) =>
                void patch(
                  { guestLinkMaxUses: value ? Number(value) : null },
                  'Guests per link saved.',
                )
              }
            >
              <SelectOption value="">{MAX_GUEST_LINK_USES} guests</SelectOption>
              {[1, 5, 10, 25, 50, 100]
                .concat(
                  guests.linkMaxUses && ![1, 5, 10, 25, 50, 100].includes(guests.linkMaxUses)
                    ? [guests.linkMaxUses]
                    : [],
                )
                .map((n) => (
                  <SelectOption key={n} value={String(n)}>
                    {n === 1 ? '1 guest' : `${n} guests`}
                  </SelectOption>
                ))}
            </WorkspaceSelect>
          </Label>
        </div>
      </div>
    </Card>
  );
}

function Governance({ policy, busy, patch }: { policy: ConnectPolicy; busy: boolean; patch: Patch }) {
  return (
    <Card as="section" className="panel" aria-label="Who can change policies">
      <h2>Who can change policies</h2>
      <p className="muted">
        You can choose roles up to your own. Every change is recorded in the audit log.
      </p>
      <div className="policy-fields">
        {areas.map(({ area, field, label }) => {
          const current = policy.editors[area];
          const choices = editorChoices(policy.role, current);
          return (
            <div key={area} className="policy-field">
              {choices.length > 1 ? (
                <Label>
                  {label}
                  <WorkspaceSelect
                    aria-label={`${label} editors`}
                    value={current}
                    disabled={busy}
                    onValueChange={(value) =>
                      void patch({ [field]: value as EditorRole }, `${label} editors saved.`)
                    }
                  >
                    {choices.map((role) => (
                      <SelectOption key={role} value={role}>
                        {editorLabel[role]}
                      </SelectOption>
                    ))}
                  </WorkspaceSelect>
                </Label>
              ) : (
                <>
                  <strong>{label}</strong>
                  <span className="muted">{editorLabel[current]}</span>
                </>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function Holds({
  company,
  policy,
  busy,
  run,
  reload,
  name,
}: {
  company: string;
  policy: ConnectPolicy;
  busy: boolean;
  run: Run;
  reload: () => Promise<void>;
  name: (id: string) => string;
}) {
  const confirm = useConfirmation();
  const id = useId();
  const [kind, setKind] = useState('');
  const [reason, setReason] = useState('');
  const [includeFiles, setIncludeFiles] = useState(true);
  const release = (hold: RetentionHold) => {
    const path = `${policyPath}/holds/${hold.id}/release`;
    return run(async () => {
      const effect = await communicationRequest<RetentionEffect>(company, path + '/preview', {
        method: 'POST',
        body: {},
      });
      await commitReviewed(
        confirm,
        effect,
        (seen) => ({
          title: 'Release this hold?',
          description: releaseText(seen),
          confirmLabel: seen.total > 0 ? 'Release and delete' : 'Release hold',
        }),
        (confirmation) =>
          communicationRequest(company, path, { method: 'POST', body: { confirmation } }),
      );
      await reload();
    });
  };
  return (
    <Card as="section" className="panel" aria-label="Retention holds">
      <h2>Retention holds</h2>
      <p className="muted">
        A hold pauses automatic deletion. It gives nobody access to what it keeps, and people can
        still remove their own messages.
      </p>
      <ul className="policy-list">
        {policy.holds.map((hold) => (
          <li key={hold.id}>
            <div>
              <strong>
                {hold.scope === 'company'
                  ? 'Whole company'
                  : hold.hidden
                    ? 'A private conversation you are not in'
                    : hold.title}
                {' · '}
                {hold.label}
              </strong>
              <span className="muted">
                {[hold.reason, `Placed by ${name(hold.placedBy)}, ${day(hold.placedAt)}`]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
            {policy.can.holds && (
              <Button
                type="button"
                variant="secondary"
                size="workspace"
                className="button button-secondary"
                disabled={busy}
                aria-label={`Release hold on ${hold.title ?? 'the company'}`}
                onClick={() => void release(hold)}
              >
                Release
              </Button>
            )}
          </li>
        ))}
        {policy.holds.length === 0 && <li className="muted">No content is on hold.</li>}
      </ul>
      {policy.can.holds && (
        <form
          className="policy-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!reason.trim()) return;
            void run(async () => {
              await communicationRequest(company, policyPath + '/holds', {
                method: 'POST',
                body: {
                  kind,
                  reason: reason.trim(),
                  ...(kind === 'messages' ? { includeFiles } : {}),
                },
              });
              setReason('');
              await reload();
            }, 'Automatic deletion is paused.');
          }}
        >
          <div className="policy-fields">
            <div className="policy-field">
              <Label>
                Keep for the whole company
                <WorkspaceSelect
                  aria-label="Content to hold"
                  value={kind}
                  onValueChange={setKind}
                  disabled={busy}
                >
                  <SelectOption value="">Everything</SelectOption>
                  {policy.kinds.map((k) => (
                    <SelectOption key={k.kind} value={k.kind}>
                      {k.label}
                    </SelectOption>
                  ))}
                </WorkspaceSelect>
              </Label>
            </div>
            <div className="policy-field">
              <Label htmlFor={id}>Reason</Label>
              <Input
                id={id}
                maxLength={500}
                value={reason}
                disabled={busy}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
          </div>
          {kind === 'messages' && (
            <div className="policy-field">
              <Label className="policy-check" htmlFor={id + 'files'}>
                <Checkbox
                  id={id + 'files'}
                  checked={includeFiles}
                  disabled={busy}
                  onCheckedChange={(checked) => setIncludeFiles(checked === true)}
                />
                Also keep the files shared in them
              </Label>
              <small className="muted">
                A hold on messages does not keep their files: without this, files are still deleted
                when they expire.
              </small>
            </div>
          )}
          <Button
            type="submit"
            variant="secondary"
            size="workspace"
            className="button button-secondary"
            disabled={busy || !reason.trim()}
          >
            Place hold
          </Button>
        </form>
      )}
    </Card>
  );
}

function AuditExports({
  company,
  busy,
  run,
  name,
  me,
}: {
  company: string;
  busy: boolean;
  run: Run;
  name: (id: string) => string;
  me: string;
}) {
  const id = useId();
  const today = new Date().toISOString().slice(0, 10);
  const [rows, setRows] = useState<AuditExport[]>([]);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [purpose, setPurpose] = useState('');
  // One key per request the person is composing, so a retry never files two.
  const key = useRef(crypto.randomUUID());
  const load = useCallback(
    () =>
      communicationRequest<{ exports: AuditExport[] }>(company, auditExportsPath).then((b) =>
        setRows(b.exports),
      ),
    [company],
  );
  useEffect(() => {
    let alive = true;
    communicationRequest<{ exports: AuditExport[] }>(company, auditExportsPath)
      .then((b) => alive && setRows(b.exports))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [company]);
  const act = (row: AuditExport, action: 'approve' | 'reject' | 'cancel', done: string) =>
    run(async () => {
      await communicationRequest(company, `${auditExportsPath}/${row.id}/${action}`, {
        method: 'POST',
        body: {},
      });
      await load();
    }, done);
  const download = (row: AuditExport) =>
    run(async () => {
      const blob = await downloadAuditExport(company, row.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `connect-audit-${row.from.slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      await load();
    }, 'The download is recorded in the audit log.');
  const button = (label: string, onClick: () => void) => (
    <Button
      type="button"
      variant="secondary"
      size="workspace"
      className="button button-secondary"
      disabled={busy}
      onClick={onClick}
    >
      {label}
    </Button>
  );
  return (
    <Card as="section" className="panel" aria-label="Audit exports">
      <h2>Audit exports</h2>
      <p className="muted">
        Another administrator must approve your request. The file lists who changed what and when.
        Names, titles and reasons are redacted, and message content is never included. Where
        something is not public to you, people and conversations appear under pseudonyms that are
        valid only in that file. An approved export works for 24 hours.
      </p>
      <form
        className="policy-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!purpose.trim()) return;
          void run(async () => {
            await communicationRequest(company, auditExportsPath, {
              method: 'POST',
              body: {
                scope: 'connect_audit',
                from,
                to,
                actionPrefix: '',
                purpose: purpose.trim(),
                retryKey: key.current,
              },
            });
            key.current = crypto.randomUUID();
            setPurpose('');
            await load();
          }, 'Request sent. Another administrator must approve it.');
        }}
      >
        <div className="policy-fields">
          <div className="policy-field">
            <Label htmlFor={id + 'from'}>From</Label>
            <Input
              id={id + 'from'}
              type="date"
              value={from}
              max={today}
              onChange={(e) => {
                setFrom(e.target.value);
                key.current = crypto.randomUUID();
              }}
            />
          </div>
          <div className="policy-field">
            <Label htmlFor={id + 'to'}>To</Label>
            <Input
              id={id + 'to'}
              type="date"
              value={to}
              min={from}
              max={today}
              onChange={(e) => {
                setTo(e.target.value);
                key.current = crypto.randomUUID();
              }}
            />
          </div>
          <div className="policy-field">
            <Label htmlFor={id + 'purpose'}>Purpose</Label>
            <Input
              id={id + 'purpose'}
              maxLength={500}
              value={purpose}
              onChange={(e) => {
                setPurpose(e.target.value);
                key.current = crypto.randomUUID();
              }}
            />
          </div>
        </div>
        <Button
          type="submit"
          variant="secondary"
          size="workspace"
          className="button button-secondary"
          disabled={busy || !purpose.trim() || !from || !to}
        >
          Request export
        </Button>
      </form>
      <ul className="policy-list">
        {rows.map((row) => (
          <li key={row.id}>
            <div>
              <strong>{row.purpose}</strong>
              <span className="muted">
                {row.from.slice(0, 10)} to {row.to.slice(0, 10)} · {exportStateText[row.state]}
                {' · '}
                {row.requestedBy === me ? 'Requested by you' : `Requested by ${name(row.requestedBy)}`}
                {row.decidedBy && `, decided by ${row.decidedBy === me ? 'you' : name(row.decidedBy)}`}
                {row.state === 'approved' && `, works until ${day(row.expiresAt)}`}
              </span>
            </div>
            <div className="policy-actions">
              {row.canDecide &&
                button('Approve', () => void act(row, 'approve', 'Export approved.'))}
              {row.canDecide && button('Reject', () => void act(row, 'reject', 'Export rejected.'))}
              {row.canCancel &&
                button('Cancel request', () => void act(row, 'cancel', 'Request cancelled.'))}
              {row.canDownload && button('Download', () => void download(row))}
            </div>
          </li>
        ))}
        {rows.length === 0 && <li className="muted">No export requests.</li>}
      </ul>
    </Card>
  );
}
