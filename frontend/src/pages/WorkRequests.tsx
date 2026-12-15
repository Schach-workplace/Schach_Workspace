import { Card } from '@/components/ui/card';
import { FieldGroup } from '@/components/ui/field';
import { Button } from '@/components/ui/button';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { useConfirmation } from '../components/ConfirmationDialog';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CalendarClock, Inbox, Send, TriangleAlert } from 'lucide-react';
import { request } from '../data/api';
import { useWorkspace } from '../store';
import { mergeExecutionPage } from '../../../shared/business/pagination';
import {
  EmptyState,
  ErrorMessage,
  Field,
  Modal,
  SectionHeader,
  addDays,
  cx,
  dateLabel,
  today,
} from '../components/UI';

export interface WorkRequest {
  id: string;
  requestedBy: string;
  requestedByName: string;
  fromDepartmentId: string;
  fromDepartmentName: string;
  departmentId: string;
  departmentName: string;
  title: string;
  details: string;
  neededBy: string;
  state: 'open' | 'scheduled' | 'declined' | 'cancelled';
  version: number;
  assigneeId: string;
  assigneeName: string;
  taskId: string;
  taskStatus: string;
  committedStart: string;
  committedDue: string;
  commitNote: string;
  declineReason: string;
  createdAt: string;
  canTriage: boolean;
  laterThanNeeded: boolean;
}
export interface PipelinePerson {
  id: string;
  name: string;
  openTasks: number;
  remainingHours: number;
  capacityHours: number;
  nextDue: string;
  lastDue: string;
  overdue: number;
}
interface Listing {
  incoming: WorkRequest[];
  mine: WorkRequest[];
  pipelines: Record<string, PipelinePerson[]>;
  departments: { id: string; name: string }[];
  nextCursor?: string;
}

const stateLabel: Record<WorkRequest['state'], string> = {
  open: 'Waiting for a timeline',
  scheduled: 'Scheduled',
  declined: 'Declined',
  cancelled: 'Withdrawn',
};
const taskStatusLabel: Record<string, string> = {
  backlog: 'Backlog',
  todo: 'Not started',
  in_progress: 'In progress',
  blocked: 'Blocked',
  in_review: 'In review',
  done: 'Delivered',
  cancelled: 'Cancelled',
};
const retryKey = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** Weeks of open work at this person's weekly capacity. */
export function pipelineWeeks(p: PipelinePerson) {
  return p.capacityHours > 0 ? p.remainingHours / p.capacityHours : 0;
}

function Timeline({ item, onTask }: { item: WorkRequest; onTask: (id: string) => void }) {
  if (item.state === 'declined') return <p className="wr-note">Declined: {item.declineReason}</p>;
  if (item.state !== 'scheduled') return null;
  return (
    <div className="wr-timeline">
      <span>
        <CalendarClock size={15} /> {item.assigneeName || 'Assigned'} starts{' '}
        <strong>{dateLabel(item.committedStart)}</strong>, delivers by{' '}
        <strong>{dateLabel(item.committedDue)}</strong>
      </span>
      {item.laterThanNeeded && (
        <p className="wr-late">
          <TriangleAlert size={14} /> Later than needed ({dateLabel(item.neededBy)})
          {item.commitNote ? `: ${item.commitNote}` : '.'}
        </p>
      )}
      {!item.laterThanNeeded && item.commitNote && <p className="wr-note">{item.commitNote}</p>}
      {item.taskId && (
        <Button
          className="button button-secondary button-small"
          onClick={() => onTask(item.taskId)}
        >
          {taskStatusLabel[item.taskStatus] ?? 'Open task'} · Open task
        </Button>
      )}
    </div>
  );
}

function RequestCard({
  item,
  incoming,
  onTask,
  onSchedule,
  onWithdraw,
}: {
  item: WorkRequest;
  incoming: boolean;
  onTask: (id: string) => void;
  onSchedule?: () => void;
  onWithdraw?: () => void;
}) {
  return (
    <Card as="article" className="wr-card">
      <header>
        <div>
          <h3>{item.title}</h3>
          <p className="wr-meta">
            {incoming
              ? `From ${item.requestedByName}${item.fromDepartmentName ? ` · ${item.fromDepartmentName}` : ''}`
              : `To ${item.departmentName}`}
            {item.neededBy && ` · Needed by ${dateLabel(item.neededBy)}`}
          </p>
        </div>
        <span className={cx('wr-state', `wr-state-${item.state}`)}>{stateLabel[item.state]}</span>
      </header>
      {item.details && <p className="wr-details">{item.details}</p>}
      <Timeline item={item} onTask={onTask} />
      {(onSchedule || onWithdraw) && (
        <div className="wr-actions">
          {onSchedule && (
            <Button className="button button-primary button-small" onClick={onSchedule}>
              Set timeline
            </Button>
          )}
          {onWithdraw && (
            <Button className="button button-secondary button-small" onClick={onWithdraw}>
              Withdraw
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}

function NewRequestForm({
  targets,
  onDone,
}: {
  targets: { id: string; name: string }[];
  onDone: () => void;
}) {
  const store = useWorkspace();
  const data = store.data!;
  const [departmentId, setDepartmentId] = useState(targets[0]?.id ?? '');
  const chosen = targets.some((d) => d.id === departmentId) ? departmentId : (targets[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [neededBy, setNeededBy] = useState('');
  const [key] = useState(retryKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await request(`/companies/${data.company.id}/work-requests`, {
        method: 'POST',
        body: {
          retryKey: key,
          departmentId: chosen,
          title: title.trim(),
          details: details.trim(),
          neededBy,
        },
      });
      store.notify('Request sent. The team will set a timeline.');
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to send the request.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <FieldGroup as="form" onSubmit={submit} className="entity-form form-grid wr-form">
      <ErrorMessage error={error} />
      <Field label="Team that should do it">
        <WorkspaceSelect
          value={chosen}
          onValueChange={(selectedValue) => setDepartmentId(selectedValue)}
          required
        >
          {targets.map((d) => (
            <SelectOption key={d.id} value={d.id}>
              {d.name}
            </SelectOption>
          ))}
        </WorkspaceSelect>
      </Field>
      <Field label="What do you need?">
        <Input value={title} maxLength={160} required onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label="Details (optional)">
        <Textarea
          value={details}
          maxLength={4000}
          rows={4}
          onChange={(e) => setDetails(e.target.value)}
        />
      </Field>
      <Field
        label="Needed by (optional)"
        hint="The team commits its own delivery date from its current workload."
      >
        <span className={cx('wr-date-control', !neededBy && 'wr-date-empty')}>
          <Input
            type="date"
            value={neededBy}
            min={today()}
            onChange={(e) => setNeededBy(e.target.value)}
            onClick={(e) => {
              if (!neededBy) e.currentTarget.showPicker?.();
            }}
          />
          {!neededBy && (
            <span className="wr-date-placeholder" aria-hidden="true">
              Choose a date
            </span>
          )}
        </span>
      </Field>
      <div className="form-actions">
        <Button
          variant="default"
          size="workspace"
          className="button button-primary"
          type="submit"
          disabled={busy || !title.trim()}
        >
          <Send size={16} /> Send request
        </Button>
      </div>
    </FieldGroup>
  );
}

export function ScheduleForm({
  item,
  pipeline,
  company,
  onDone,
}: {
  item: WorkRequest;
  pipeline: PipelinePerson[];
  company: string;
  onDone: (message: string) => void;
}) {
  const [assigneeId, setAssigneeId] = useState(pipeline[0]?.id ?? '');
  const [startDate, setStartDate] = useState(today());
  const [dueDate, setDueDate] = useState(item.neededBy || addDays(today(), 7));
  const [hours, setHours] = useState('4');
  const [reason, setReason] = useState('');
  const [requesterReviews, setRequesterReviews] = useState(true);
  const [declining, setDeclining] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const late = !!item.neededBy && dueDate > item.neededBy;
  const selected = pipeline.find((p) => p.id === assigneeId);
  // Suggest a start after the chosen person's current open work.
  useEffect(() => {
    if (!selected) return;
    const weeks = pipelineWeeks(selected);
    setStartDate(addDays(today(), Math.min(Math.ceil(weeks * 7), 180)));
  }, [selected]);
  useEffect(() => {
    if (dueDate < startDate) setDueDate(startDate);
  }, [startDate, dueDate]);
  async function send(path: string, body: object, message: string) {
    setBusy(true);
    setError('');
    try {
      await request(`/companies/${company}/work-requests/${item.id}/${path}`, {
        method: 'POST',
        body: { expectedVersion: item.version, ...body },
      });
      onDone(message);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update the request.');
    } finally {
      setBusy(false);
    }
  }
  if (declining)
    return (
      <FieldGroup
        as="form"
        className="entity-form form-grid wr-form-single"
        onSubmit={(e) => {
          e.preventDefault();
          void send('decline', { reason: reason.trim() }, 'Request declined.');
        }}
      >
        <ErrorMessage error={error} />
        <Field label="Why can the team not take this on?">
          <Textarea
            value={reason}
            rows={3}
            maxLength={1000}
            required
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <div className="form-actions">
          <Button
            variant="secondary"
            size="workspace"
            type="button"
            className="button button-secondary"
            onClick={() => setDeclining(false)}
          >
            Back
          </Button>
          <Button
            className="button button-secondary text-danger"
            type="submit"
            disabled={busy || !reason.trim()}
          >
            Decline request
          </Button>
        </div>
      </FieldGroup>
    );
  return (
    <FieldGroup
      as="form"
      className="entity-form form-grid wr-form-single"
      onSubmit={(e) => {
        e.preventDefault();
        void send(
          'schedule',
          {
            assigneeId,
            startDate,
            dueDate,
            estimatedHours: Number(hours) || 0,
            reason: reason.trim(),
            requesterReviews,
          },
          'Timeline committed and shared with the requester.',
        );
      }}
    >
      <ErrorMessage error={error} />
      <div className="wr-request-summary">
        <strong>{item.title}</strong>
        <span>
          From {item.requestedByName}
          {item.neededBy ? ` · needed by ${dateLabel(item.neededBy)}` : ' · no date given'}
        </span>
        {item.details && <p>{item.details}</p>}
      </div>
      <div className="wr-pipeline" role="radiogroup" aria-label="Team workload">
        <div className="wr-pipeline-head">
          <span>Who does it</span>
          <span>Open tasks</span>
          <span>Work left</span>
          <span>Busy until</span>
        </div>
        {pipeline.length === 0 && (
          <p className="wr-note">No active members in {item.departmentName} yet.</p>
        )}
        {pipeline.map((p) => {
          const weeks = pipelineWeeks(p);
          return (
            <Button
              type="button"
              role="radio"
              aria-checked={p.id === assigneeId}
              key={p.id}
              className={cx('wr-pipeline-row', p.id === assigneeId && 'selected')}
              onClick={() => setAssigneeId(p.id)}
            >
              <span>{p.name}</span>
              <span>
                {p.openTasks}
                {p.overdue > 0 && <em className="wr-overdue"> · {p.overdue} overdue</em>}
              </span>
              <span>
                {p.remainingHours} h{p.capacityHours > 0 && ` · ${weeks.toFixed(1)} wk`}
              </span>
              <span>{p.lastDue ? dateLabel(p.lastDue) : 'Free'}</span>
            </Button>
          );
        })}
      </div>
      <div className="wr-dates">
        <Field label="Start date">
          <Input
            type="date"
            value={startDate}
            required
            onChange={(e) => setStartDate(e.target.value)}
          />
        </Field>
        <Field label="Delivery date">
          <Input
            type="date"
            value={dueDate}
            min={startDate}
            required
            onChange={(e) => setDueDate(e.target.value)}
          />
        </Field>
        <Field label="Effort (hours)">
          <Input
            type="number"
            min={0}
            max={10000}
            step={0.5}
            value={hours}
            onChange={(e) => setHours(e.target.value)}
          />
        </Field>
      </div>
      <Field
        label={late ? 'Why is delivery later than needed?' : 'Note for the requester (optional)'}
        hint={
          late
            ? `Needed by ${dateLabel(item.neededBy)}; the requester sees this reason.`
            : undefined
        }
      >
        <Textarea
          value={reason}
          rows={2}
          maxLength={1000}
          required={late}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      <Label className="wr-check">
        <Input
          type="checkbox"
          checked={requesterReviews}
          onChange={(e) => setRequesterReviews(e.target.checked)}
        />
        {item.requestedByName} reviews the result before it is done
      </Label>
      <div className="form-actions">
        <Button
          variant="secondary"
          size="workspace"
          type="button"
          className="button button-secondary"
          onClick={() => setDeclining(true)}
        >
          Decline
        </Button>
        <Button
          variant="default"
          size="workspace"
          className="button button-primary"
          type="submit"
          disabled={busy || !assigneeId || (late && !reason.trim())}
        >
          Commit timeline
        </Button>
      </div>
    </FieldGroup>
  );
}

export default function WorkRequestsPage({ onTask }: { onTask: (id: string) => void }) {
  const store = useWorkspace();
  const confirm = useConfirmation();
  const data = store.data!;
  const company = data.company.id;
  const [listing, setListing] = useState<Listing>({
    incoming: [],
    mine: [],
    pipelines: {},
    departments: [],
  });
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [scheduling, setScheduling] = useState<WorkRequest | null>(null);
  const activeRead = useRef<AbortController | null>(null);
  const demo = store.mode === 'demo';
  const load = useCallback(async () => {
    if (demo) return setLoaded(true);
    activeRead.current?.abort();
    const controller = new AbortController();
    activeRead.current = controller;
    const { signal } = controller;
    try {
      const path = `/companies/${company}/work-requests?limit=100`;
      const r = { ...(await request<Listing>(path, { signal })) };
      const seen = new Set<string>();
      while (r.nextCursor && !signal.aborted) {
        const cursor = r.nextCursor;
        if (seen.has(cursor)) throw Error('The requests list could not continue. Try again.');
        seen.add(cursor);
        const page = await request<Listing>(`${path}&cursor=${encodeURIComponent(cursor)}`, { signal });
        mergeExecutionPage(r, { ...page });
      }
      if (signal.aborted) return;
      setListing({
        incoming: r.incoming ?? [],
        mine: r.mine ?? [],
        pipelines: r.pipelines ?? {},
        departments: r.departments ?? [],
      });
      setLoadError('');
    } catch (e) {
      if (!signal.aborted) setLoadError(e instanceof Error ? e.message : 'Unable to load requests.');
    } finally {
      if (!signal.aborted) setLoaded(true);
    }
  }, [company, demo]);
  useEffect(() => {
    void load();
    return () => activeRead.current?.abort();
  }, [load]);
  const open = useMemo(() => listing.incoming.filter((r) => r.state === 'open'), [listing]);
  const rest = useMemo(() => listing.incoming.filter((r) => r.state !== 'open'), [listing]);
  const targets = listing.departments.filter(
    (department) => department.id !== data.me.departmentId,
  );
  async function withdraw(item: WorkRequest) {
    if (
      !(await confirm({
        title: 'Withdraw this work request?',
        description: 'The receiving team will no longer be able to schedule it.',
        confirmLabel: 'Withdraw request',
      }))
    )
      return;
    setError('');
    try {
      await request(`/companies/${company}/work-requests/${item.id}/cancel`, {
        method: 'POST',
        body: { expectedVersion: item.version },
      });
      store.notify('Request withdrawn.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to withdraw.');
    }
  }
  const viewer = data.me.role === 'viewer';
  // People who triage for a team, or have work assigned through a request.
  const showTeam = Object.keys(listing.pipelines).length > 0 || listing.incoming.length > 0;
  return (
    <div className="page wr-page">
      <ErrorMessage error={error || (creating ? '' : loadError)} />
      {demo && (
        <p className="wr-note">
          Work requests are available when connected to your company server.
        </p>
      )}
      <div className="wr-toolbar">
        {!viewer && !demo && (
          <Button
            variant="default"
            size="workspace"
            className="button button-primary"
            onClick={() => setCreating(true)}
          >
            <Send size={16} /> Request work
          </Button>
        )}
      </div>
      {showTeam && (
        <>
          <SectionHeader
            title="For your team"
            subtitle="Requests from other teams. Commit a timeline that fits your team's current work."
          />
          {loaded && open.length === 0 && rest.length === 0 && (
            <EmptyState
              icon={<Inbox size={24} />}
              title="Nothing waiting for your team"
              description="When another team asks yours for work, it appears here for a timeline."
            />
          )}
          <div className="wr-list">
            {open.map((r) => (
              <RequestCard
                key={r.id}
                item={r}
                incoming
                onTask={onTask}
                onSchedule={r.canTriage ? () => setScheduling(r) : undefined}
              />
            ))}
            {rest.map((r) => (
              <RequestCard key={r.id} item={r} incoming onTask={onTask} />
            ))}
          </div>
        </>
      )}
      <SectionHeader
        title="Your requests"
        subtitle="What you asked other teams for, and when they will deliver."
      />
      {loaded && listing.mine.length === 0 && (
        <p className="wr-note">You have not requested work from another team yet.</p>
      )}
      <div className="wr-list">
        {listing.mine.map((r) => (
          <RequestCard
            key={r.id}
            item={r}
            incoming={false}
            onTask={onTask}
            onWithdraw={r.state === 'open' ? () => void withdraw(r) : undefined}
          />
        ))}
      </div>
      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title="Request work from another team"
        description="The receiving team sets the start and delivery dates from its current workload."
      >
        {creating &&
          (loaded && !loadError && targets.length > 0 ? (
            <NewRequestForm
              targets={targets}
              onDone={() => {
                setCreating(false);
                void load();
              }}
            />
          ) : (
            <div className="entity-form wr-dialog-message">
              {!loaded ? (
                <p className="wr-note" role="status">
                  Loading receiving teams…
                </p>
              ) : loadError ? (
                <>
                  <ErrorMessage error="Couldn’t load receiving teams." />
                  <Button
                    variant="secondary"
                    size="workspace"
                    className="button button-secondary"
                    onClick={() => {
                      setLoaded(false);
                      void load();
                    }}
                  >
                    Retry
                  </Button>
                </>
              ) : (
                <div role="status">
                  <h3>No other department available</h3>
                  <p className="wr-note">
                    Ask a company admin to add a department to receive work requests.
                  </p>
                </div>
              )}
            </div>
          ))}
      </Modal>
      <Modal
        open={!!scheduling}
        wide
        onClose={() => setScheduling(null)}
        title="Set a timeline"
        description="Pick who does it, based on what is already on their plate."
      >
        {scheduling && (
          <ScheduleForm
            item={scheduling}
            company={company}
            pipeline={listing.pipelines[scheduling.departmentId] ?? []}
            onDone={(message) => {
              store.notify(message);
              setScheduling(null);
              void store.refresh?.();
              void load();
            }}
          />
        )}
      </Modal>
    </div>
  );
}
