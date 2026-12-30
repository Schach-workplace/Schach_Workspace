import { FieldGroup } from '@/components/ui/field';
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { Card } from '@/components/ui/card';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { metricValue } from '../../../shared/reports/types';
import type { WorkspaceData } from '../types';
import { ApiError } from '../data/api';
import { useScrollPagination } from '../data/scrollPagination';
import {
  interpretReportQuestion,
  questionIntent,
  reportQuestionCSV,
  reportQuestionError,
  routeReportQuestion,
  runReportQuestion,
  supportedQuestionOptions,
  type ReportQuestion,
  type ReportQuestionCapabilities,
  type ReportQuestionResult,
  type ReportQuestionSelection,
  type ReportQuestionTask,
} from '../data/reportQuestions';
import { addDays, downloadText, EmptyState, ErrorMessage, Modal, StatusBadge, today } from './UI';
import '../styles/report-questions.css';

const reasons = {
  overdue: 'Review overdue work',
  due_today: 'Work due today',
  review_requested: 'Review requested from you',
};

function ownerText(person: ReportQuestionTask['owner'] | undefined) {
  if (!person?.name) return 'Unknown';
  return person.state === 'inactive' ? `${person.name} (inactive)` : person.name;
}

function dueText(task: ReportQuestionTask) {
  const due = task.due;
  if (!due) return task.dueState === 'invalid' ? 'Invalid deadline' : 'No deadline';
  return due.at
    ? new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: due.timezone,
      }).format(new Date(due.at)) + ` (${due.timezone})`
    : due.date;
}

function visibleDate(instant: string, zone: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: zone,
  }).format(new Date(instant));
}

function TaskReportTable({
  rows,
  onSource,
  serverPaged,
}: {
  rows: ReportQuestionTask[];
  onSource: (id: string) => void;
  serverPaged: boolean;
}) {
  return (
    <div className="table-scroll">
      <Table className="data-table" aria-label="Report tasks" pageSize={serverPaged ? false : undefined}>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Task</TableHead>
            <TableHead scope="col">Status</TableHead>
            <TableHead scope="col">Owner</TableHead>
            <TableHead scope="col">Reviewer</TableHead>
            <TableHead scope="col">Due</TableHead>
            <TableHead scope="col">Suggested next step</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((task) => (
            <TableRow key={task.id}>
              <TableCell>
                <Button className="text-button" type="button" onClick={() => onSource(task.id)}>
                  {task.code}
                </Button>
                <div>{task.title}</div>
              </TableCell>
              <TableCell>
                <StatusBadge status={task.status} />
              </TableCell>
              <TableCell>{ownerText(task.owner)}</TableCell>
              <TableCell>{task.reviewer ? ownerText(task.reviewer) : '—'}</TableCell>
              <TableCell>{dueText(task)}</TableCell>
              <TableCell>{task.advice ? reasons[task.advice.reason] : '—'}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function TaskReportDetail({
  result,
  onSource,
}: {
  result: ReportQuestionResult;
  onSource: (id: string) => void;
}) {
  const task = result.tasks[0];
  const detail = result.detail;
  if (!task || !detail) return null;
  return (
    <div className="report-question-stack task-report-detail">
      <h3>
        {task.code} · {task.title}
      </h3>
      <dl className="report-question-facts">
        <div>
          <dt>Recorded owner</dt>
          <dd>{ownerText(task.owner)}</dd>
        </div>
        <div>
          <dt>Assigned reviewer</dt>
          <dd>{task.reviewer ? ownerText(task.reviewer) : '—'}</dd>
        </div>
        <div>
          <dt>Due date</dt>
          <dd>{dueText(task)}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>
            <StatusBadge status={task.status} />
          </dd>
        </div>
      </dl>
      <section className="task-report-section">
        <h4>Recorded blocker</h4>
        <p>{detail.blockerReason || 'None recorded.'}</p>
      </section>
      {detail.deadlineChangeReason && (
        <section className="task-report-section">
          <h4>Recorded deadline change</h4>
          <p>{detail.deadlineChangeReason}</p>
        </section>
      )}
      <section className="task-report-section">
        <h4>Visible prerequisites</h4>
        {detail.dependencies.length ? (
          <ul>
            {detail.dependencies.map((dep) => (
              <li key={dep.id}>
                <Button className="text-button" type="button" onClick={() => onSource(dep.id)}>
                  {dep.code}
                </Button>{' '}
                {dep.title} · {dep.unresolved ? 'Unresolved' : 'Complete'} · {ownerText(dep.owner)}
              </li>
            ))}
          </ul>
        ) : (
          <p>No visible prerequisites.</p>
        )}
        {detail.dependenciesTruncated && <p>Showing the first 20 visible prerequisites.</p>}
      </section>
    </div>
  );
}

export function TaskSourceDialog({
  source,
  onClose,
  onSource,
  layer,
}: {
  source: { result?: ReportQuestionResult; error?: string } | undefined;
  onClose: () => void;
  onSource: (id: string) => void;
  layer?: number;
}) {
  return (
    <Modal
      title="Task source"
      description="Read-only task details."
      className="task-source-dialog"
      open={!!source}
      onClose={onClose}
      layer={layer}
    >
      <div className="task-source-body">
        {!!source && !source.result && !source.error && <p role="status">Loading task…</p>}
        <ErrorMessage error={source?.error ?? ''} />
        {source?.result && <TaskReportDetail result={source.result} onSource={onSource} />}
      </div>
    </Modal>
  );
}

const historicalLabels: Record<string, string> = {
  'acceptance.unique_tasks': 'Unique accepted tasks',
  'acceptance.episodes': 'Acceptance episodes',
  'state.open': 'Open at the end of the period',
  'state.overdue': 'Overdue at the end of the period',
  'effort.logged_hours': 'Recorded effort',
};

function ReportQuestionSummary({ result }: { result: ReportQuestionResult }) {
  if (result.project) {
    return (
      <div>
        <h3>{result.project.name}</h3>
        <p>
          {result.project.status.replaceAll('_', ' ')}
          {result.project.due ? ` · Due ${result.project.due}` : ''}
        </p>
        <dl className="report-question-facts">
          {Object.entries(result.project.counts).map(([status, count]) => (
            <div key={status}>
              <dt>{status.replaceAll('_', ' ')}</dt>
              <dd>{count}</dd>
            </div>
          ))}
        </dl>
      </div>
    );
  }
  if (result.period) {
    const p = result.period;
    return (
      <dl className="report-question-facts">
        <div>
          <dt>Tasks due in period</dt>
          <dd>{p.cohort}</dd>
        </div>
        <div>
          <dt>Completed from due cohort</dt>
          <dd>{p.done}</dd>
        </div>
        <div>
          <dt>Accepted in period</dt>
          <dd>{p.accepted}</dd>
        </div>
        <div>
          <dt>Overdue</dt>
          <dd>{p.overdue}</dd>
        </div>
        <div>
          <dt>Blocked</dt>
          <dd>{p.blocked}</dd>
        </div>
        <div>
          <dt>In review</dt>
          <dd>{p.pending}</dd>
        </div>
      </dl>
    );
  }
  if (result.historical) {
    return (
      <>
        <dl className="report-question-facts">
          {Object.entries(result.historical.metrics).map(([code, metric]) => (
            <div key={code}>
              <dt>{historicalLabels[code] ?? code.replace(/[._]/g, ' ')}</dt>
              <dd>{metricValue(metric)}</dd>
            </div>
          ))}
        </dl>
        {result.historical.coverage.length > 0 && (
          <ul aria-label="Snapshot coverage">
            {result.historical.coverage.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        )}
      </>
    );
  }
  if (result.workload) {
    return (
      <div className="report-question-stack">
        <p>{result.workload.methodDescription}</p>
        <p>
          {result.workload.coverage.uniqueSelectedRemainingHours} hours of unique selected remaining
          effort.
        </p>
        {result.workload.weeks.map((week) => (
          <section key={week.from}>
            <h4>Week of {week.from}</h4>
            <p>{week.remainingHours} hours planned this week</p>
            {week.people.length > 0 && (
              <div className="table-scroll">
                <Table className="data-table" aria-label={`Workload for week of ${week.from}`}>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">Person</TableHead>
                      <TableHead scope="col">Remaining hours</TableHead>
                      <TableHead scope="col">Recorded capacity</TableHead>
                      <TableHead scope="col">Utilization</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {week.people.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell>{p.name}</TableCell>
                        <TableCell>{p.remainingHours}</TableCell>
                        <TableCell>
                          {p.capacityState === 'recorded_positive' ? p.recordedCapacity : '—'}
                        </TableCell>
                        <TableCell>{p.utilization == null ? '—' : `${p.utilization}%`}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </section>
        ))}
      </div>
    );
  }
  return null;
}

export default function ReportQuestions({
  data,
  capabilities,
  onHistory,
}: {
  data: WorkspaceData;
  capabilities: ReportQuestionCapabilities;
  onHistory: (snapshotId: string) => void;
}) {
  const options = supportedQuestionOptions(capabilities);
  const [selection, setSelection] = useState<ReportQuestionSelection>(
    options[0]?.value ?? 'pending',
  );
  const [wording, setWording] = useState('');
  const [taskRef, setTaskRef] = useState('');
  const [snapshotId, setSnapshotId] = useState('');
  const [department, setDepartment] = useState('');
  const [project, setProject] = useState('');
  const [owner, setOwner] = useState('');
  const currentDay = today(data.company.timezone);
  const monday = addDays(currentDay, -((new Date(`${currentDay}T12:00:00Z`).getUTCDay() + 6) % 7));
  const [from, setFrom] = useState(monday);
  const [to, setTo] = useState(currentDay);
  const [view, setView] = useState<{
    query: ReportQuestion;
    result: ReportQuestionResult;
    loadedTasks?: ReportQuestionTask[];
  }>();
  const [source, setSource] = useState<{
    result?: ReportQuestionResult;
    error?: string;
  }>();
  const [busy, setBusy] = useState(false);
  const [routing, setRouting] = useState(false);
  const [error, setError] = useState('');
  const [clarification, setClarification] = useState<'question' | 'department' | null>(null);
  const job = useRef<AbortController | undefined>(undefined);
  const sourceJob = useRef<AbortController | undefined>(undefined);
  const routeJob = useRef<AbortController | undefined>(undefined);
  const taskPage = view?.query.intent === 'task_list' ? view : undefined;
  const nextCursor = taskPage?.result.pagination.nextCursor;
  const hasNext = !!nextCursor && taskPage?.query.intent === 'task_list' &&
    taskPage.query.filters.cursor !== nextCursor;
  const reportEnd = useScrollPagination<HTMLButtonElement>(hasNext && !busy && !error, nextCursor ?? '', nextPage);
  useEffect(
    () => () => {
      job.current?.abort();
      sourceJob.current?.abort();
      routeJob.current?.abort();
    },
    [],
  );

  const intent = questionIntent(selection);
  const fields = capabilities.intents.find((entry) => entry.intent === intent)?.filters ?? [];
  const showDates = selection === 'period_report' || selection === 'work_summary';
  const dims = selection !== 'historical' && fields.length > 0;

  function clear() {
    job.current?.abort();
    sourceJob.current?.abort();
    routeJob.current?.abort();
    setSource(undefined);
    setBusy(false);
    setRouting(false);
    setError('');
    setView(undefined);
  }

  function choose(value: ReportQuestionSelection) {
    clear();
    setWording('');
    setClarification(null);
    setSelection(value);
  }

  function applyWording(parsed: {
    selection: ReportQuestionSelection;
    reference?: string;
    department?: string;
  }) {
    setClarification(null);
    setSelection(parsed.selection);
    setTaskRef(parsed.selection === 'task_detail' ? (parsed.reference ?? '') : '');
    setSnapshotId('');
    setDepartment('');
    setProject('');
    setOwner('');
    setFrom(monday);
    setTo(currentDay);
    let projectId: string | undefined;
    let departmentId: string | undefined;
    if (parsed.selection === 'project_status') {
      const names = data.projects.filter(
        (p) => p.name.toLowerCase() === parsed.reference?.toLowerCase(),
      );
      if (names.length !== 1) {
        setError('Choose the project below to confirm which one you mean.');
        return;
      }
      projectId = names[0].id;
      setProject(projectId);
    }
    if (parsed.department) {
      const proposalFilters = capabilities.intents.find(
        (entry) => entry.intent === questionIntent(parsed.selection),
      )?.filters;
      if (!proposalFilters?.includes('departmentId')) {
        setClarification('question');
        setError('Choose a report that supports department filters or clarify your question.');
        return;
      }
      const names = data.departments.filter(
        (d) => d.name.toLowerCase() === parsed.department?.toLowerCase(),
      );
      if (names.length !== 1) {
        setClarification('department');
        setError('Choose the department below to confirm which one you mean.');
        return;
      }
      departmentId = names[0].id;
      setDepartment(departmentId);
    }
    if (parsed.selection === 'task_detail' && !parsed.reference) {
      setError('Enter a task code or name below.');
      return;
    }
    if (parsed.selection === 'historical') {
      setError('Enter a snapshot ID below.');
      return;
    }
    readSelection(parsed.selection, { departmentId, projectId, taskRef: parsed.reference });
  }

  async function useWording() {
    const question = wording.trim();
    if (!question || busy || routing) return;
    clear();
    const parsed = interpretReportQuestion(question);
    if (parsed && options.some((option) => option.value === parsed.selection)) {
      applyWording(parsed);
      return;
    }

    setClarification('question');
    const clarify = () => setError('Choose a supported report or clarify your question.');
    if (parsed || !capabilities.wordingRouting) {
      clarify();
      return;
    }

    const controller = new AbortController();
    routeJob.current = controller;
    setRouting(true);
    try {
      const { selection: proposed } = await routeReportQuestion(
        data.company.id,
        question,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (
        proposed &&
        questionIntent(proposed) === 'task_list' &&
        options.some((option) => option.value === proposed)
      ) {
        routeJob.current = undefined;
        applyWording({ selection: proposed });
      } else {
        clarify();
      }
    } catch {
      if (!controller.signal.aborted) {
        setError('Could not match your question. Try again or choose a report below.');
      }
    } finally {
      if (!controller.signal.aborted) setRouting(false);
    }
  }

  function nextPage() {
    if (hasNext && nextCursor && taskPage?.query.intent === 'task_list') {
      const query = taskPage.query;
      void read({ ...query, filters: { ...query.filters, cursor: nextCursor } }, false, true);
    }
  }

  async function read(query: ReportQuestion, download = false, append = false) {
    if (append && job.current) return;
    if (append) setError('');
    else clear();
    const controller = new AbortController();
    job.current = controller;
    setBusy(true);
    try {
      const result = await runReportQuestion(data.company.id, query, controller.signal);
      if (controller.signal.aborted) return;
      setView((previous) => {
        if (!append || !previous) return { query, result };
        const loaded = previous.loadedTasks ?? previous.result.tasks;
        const unique = new Map([...loaded, ...result.tasks].map((task) => [task.id, task]));
        return { query, result, loadedTasks: [...unique.values()] };
      });
      if (download && result.tasks.length)
        downloadText('report-task-page.csv', reportQuestionCSV(result.tasks));
    } catch (err) {
      if (!controller.signal.aborted) {
        if (append && err instanceof ApiError && [401, 403, 404, 409].includes(err.status)) clear();
        setError(reportQuestionError(err));
      }
    } finally {
      if (job.current === controller) job.current = undefined;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function readSelection(
    selected: ReportQuestionSelection,
    filters: {
      departmentId?: string;
      ownerId?: string;
      projectId?: string;
      taskRef?: string;
      snapshotId?: string;
      from?: string;
      to?: string;
    },
  ) {
    const allowed =
      capabilities.intents.find((entry) => entry.intent === questionIntent(selected))?.filters ??
      [];
    const {
      departmentId,
      ownerId,
      projectId,
      taskRef,
      snapshotId,
      from = monday,
      to = currentDay,
    } = filters;
    const dimensions = {
      ...(departmentId && allowed.includes('departmentId') ? { departmentId } : {}),
      ...(ownerId && allowed.includes('ownerId') ? { ownerId } : {}),
      ...(projectId && allowed.includes('projectId') ? { projectId } : {}),
    };
    switch (selected) {
      case 'task_detail':
        if (taskRef?.trim())
          void read({ intent: 'task_detail', filters: { taskRef: taskRef.trim() } });
        return;
      case 'project_status':
        if (projectId) void read({ intent: 'project_status', filters: { projectId } });
        return;
      case 'work_summary':
      case 'period_report':
        void read({ intent: selected, filters: { ...dimensions, from, to } });
        return;
      case 'historical':
        if (snapshotId?.trim())
          void read({ intent: 'period_report', filters: { snapshotId: snapshotId.trim() } });
        return;
      default:
        void read({
          intent: 'task_list',
          filters: { ...dimensions, mode: selected },
        });
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || routing || clarification || !options.some((option) => option.value === selection))
      return;
    readSelection(selection, {
      departmentId: department,
      projectId: project,
      ownerId: owner,
      taskRef,
      snapshotId,
      from,
      to,
    });
  }

  async function openSource(id: string) {
    sourceJob.current?.abort();
    const controller = new AbortController();
    sourceJob.current = controller;
    setSource({});
    try {
      const result = await runReportQuestion(
        data.company.id,
        { intent: 'task_detail', filters: { taskId: id } },
        controller.signal,
      );
      if (!controller.signal.aborted) setSource({ result });
    } catch (err) {
      if (!controller.signal.aborted) setSource({ error: reportQuestionError(err) });
    }
  }

  if (!options.length) return null;
  const result = view?.result;
  const taskRows = view?.loadedTasks ?? result?.tasks ?? [];
  const print = () => window.print();
  return (
    <div className="page-content report-questions">
      <FieldGroup
        as="form"
        className="panel report-question-controls report-question-stack"
        onSubmit={submit}
      >
        <div className="report-question-wording">
          <Label>
            Type a question
            <Input
              value={wording}
              maxLength={260}
              placeholder="Which tasks are overdue?"
              onChange={(event) => {
                clear();
                setWording(event.target.value);
                setClarification(event.target.value.trim() ? 'question' : null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void useWording();
                }
              }}
            />
          </Label>
          <Button
            variant="default"
            size="workspace"
            className="button button-primary"
            type="button"
            onClick={() => void useWording()}
            disabled={busy || routing || !wording.trim()}
          >
            Ask
          </Button>
        </div>
        {routing && <p role="status">Finding a matching report…</p>}
        <div className="report-question-filters">
          <Label>
            Report
            <WorkspaceSelect
              value={selection}
              onValueChange={(selectedValue) => choose(selectedValue as ReportQuestionSelection)}
            >
              {options.map((option) => (
                <SelectOption key={option.value} value={option.value}>
                  {option.label}
                </SelectOption>
              ))}
            </WorkspaceSelect>
          </Label>
          {selection === 'task_detail' && (
            <Label>
              Task code or name
              <Input
                value={taskRef}
                maxLength={200}
                required
                onChange={(event) => {
                  clear();
                  setTaskRef(event.target.value);
                }}
              />
            </Label>
          )}
          {(selection === 'project_status' || (dims && fields.includes('projectId'))) && (
            <Label>
              Project
              <WorkspaceSelect
                value={project}
                required={selection === 'project_status'}
                onValueChange={(selectedValue) => {
                  clear();
                  setProject(selectedValue);
                }}
              >
                <SelectOption value="">
                  {selection === 'project_status' ? 'Choose a project' : 'All visible projects'}
                </SelectOption>
                {data.projects.map((item) => (
                  <SelectOption key={item.id} value={item.id}>
                    {data.projects.some(
                      (other) =>
                        other.id !== item.id &&
                        other.name.toLowerCase() === item.name.toLowerCase(),
                    )
                      ? `${item.name} · ${data.departments.find((d) => d.id === item.departmentId)?.name ?? 'No department'} · ${item.id.slice(-8)}`
                      : item.name}
                  </SelectOption>
                ))}
              </WorkspaceSelect>
            </Label>
          )}
          {dims && fields.includes('departmentId') && (
            <Label>
              Department
              <WorkspaceSelect
                value={department}
                onValueChange={(selectedValue) => {
                  clear();
                  setDepartment(selectedValue);
                  if (selectedValue && clarification === 'department') setClarification(null);
                }}
              >
                <SelectOption value="">All visible departments</SelectOption>
                {data.departments.map((item) => (
                  <SelectOption key={item.id} value={item.id}>
                    {item.name}
                  </SelectOption>
                ))}
              </WorkspaceSelect>
            </Label>
          )}
          {dims && fields.includes('ownerId') && (
            <Label>
              Owner
              <WorkspaceSelect
                value={owner}
                onValueChange={(selectedValue) => {
                  clear();
                  setOwner(selectedValue);
                }}
              >
                <SelectOption value="">All visible owners</SelectOption>
                {data.people.map((item) => (
                  <SelectOption key={item.id} value={item.id}>
                    {item.name}
                  </SelectOption>
                ))}
              </WorkspaceSelect>
            </Label>
          )}
          {showDates && (
            <>
              <Label>
                From
                <Input
                  type="date"
                  required
                  value={from}
                  onChange={(event) => {
                    clear();
                    setFrom(event.target.value);
                  }}
                />
              </Label>
              <Label>
                Through
                <Input
                  type="date"
                  required
                  min={from}
                  value={to}
                  onChange={(event) => {
                    clear();
                    setTo(event.target.value);
                  }}
                />
              </Label>
            </>
          )}
          {selection === 'historical' && (
            <Label>
              Snapshot ID
              <Input
                required
                maxLength={80}
                value={snapshotId}
                onChange={(event) => {
                  clear();
                  setSnapshotId(event.target.value);
                }}
              />
            </Label>
          )}
        </div>
        <div className="report-question-actions">
          <Button
            variant="secondary"
            size="workspace"
            className="button button-secondary"
            type="submit"
            disabled={busy || routing || !!clarification}
          >
            Run report
          </Button>
          {clarification && (
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              type="button"
              onClick={() => {
                clear();
                setWording('');
                setClarification(null);
              }}
            >
              Clear question
            </Button>
          )}
        </div>
        <ErrorMessage error={error} />
      </FieldGroup>
      {busy && <p role="status">Loading report…</p>}
      {result && view && (
        <Card
          as="section"
          className="panel report-question-results report-question-stack"
          aria-label="Report result"
        >
          <header className="section-header">
            <div>
              <h2>{options.find((option) => option.value === selection)?.label}</h2>
              <p>
                {visibleDate(result.asOf, result.timezone)} · {result.timezone}
                {result.window?.from && result.window.to
                  ? ` · ${result.window.from} to ${result.window.to}`
                  : ''}
              </p>
            </div>
            {!result.choices?.length && (
              <div className="report-question-actions">
                {result.tasks.length > 0 && result.intent !== 'task_detail' && (
                  <Button
                    variant="secondary"
                    size="workspace"
                    className="button button-secondary"
                    type="button"
                    onClick={() => void read(view.query, true)}
                  >
                    Download page CSV
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="workspace"
                  className="button button-secondary"
                  type="button"
                  onClick={print}
                >
                  Print report
                </Button>
              </div>
            )}
          </header>
          {result.choices?.length ? (
            <div>
              <p>Several visible tasks match. Choose a task.</p>
              <ul>
                {result.choices.map((item) => (
                  <li key={item.id}>
                    <Button
                      className="text-button"
                      type="button"
                      onClick={() =>
                        void read({ intent: 'task_detail', filters: { taskId: item.id } })
                      }
                    >
                      {item.code} · {item.title}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <>
              {result.intent !== 'task_detail' && (
                <p role="status">
                  <strong>{result.metrics.total}</strong>{' '}
                  {result.historical ? 'snapshot rows' : 'matching tasks'}
                </p>
              )}
              {result.basis === 'current_due_cohort' && (
                <p>Current due-date cohort and current acceptance counts.</p>
              )}
              {result.historical && (
                <p>Historical snapshot with recorded acceptance and coverage.</p>
              )}
              <ReportQuestionSummary result={result} />
              {result.detail && <TaskReportDetail result={result} onSource={openSource} />}
              {!result.detail && taskRows.length > 0 && (
                <TaskReportTable
                  rows={taskRows}
                  onSource={openSource}
                  serverPaged={view.query.intent === 'task_list'}
                />
              )}
              {!taskRows.length &&
                !result.workload &&
                !result.historical &&
                !result.project && (
                  <EmptyState
                    title="No matching tasks"
                    description="Change the dates or filters to broaden the report."
                  />
                )}
              {result.tasks.length > 0 && (
                <p>
                  {view.loadedTasks ? 'Latest page coverage' : 'Page coverage'}:{' '}
                  {result.coverage.undatedTasks} undated ·{' '}
                  {result.coverage.invalidDeadlines} invalid deadlines ·{' '}
                  {result.coverage.unknownOwners} unknown owners · {result.coverage.inactiveOwners}{' '}
                  inactive owners
                </p>
              )}
              {!!result.window?.unusableDeadlines && (
                <p>Tasks without a usable deadline: {result.window.unusableDeadlines}.</p>
              )}
              {hasNext && (
                <Button
                  ref={reportEnd}
                  className="button button-secondary report-question-actions"
                  type="button"
                  disabled={busy}
                  onClick={nextPage}
                >
                  {busy ? 'Loading more rows…' : error ? 'Try again' : 'Next page'}
                </Button>
              )}
              {result.sources.find((item) => item.kind === 'historical_report') && (
                <Button
                  className="button button-secondary report-question-actions"
                  type="button"
                  onClick={() => {
                    const snapshot = result.sources.find(
                      (item) => item.kind === 'historical_report',
                    );
                    if (snapshot) onHistory(snapshot.id);
                  }}
                >
                  Open historical report
                </Button>
              )}
            </>
          )}
        </Card>
      )}
      <TaskSourceDialog
        source={source}
        onSource={openSource}
        onClose={() => {
          sourceJob.current?.abort();
          setSource(undefined);
        }}
      />
    </div>
  );
}
