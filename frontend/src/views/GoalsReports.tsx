import { workspaceRouteHash, subscribeWorkspaceLocation } from '../navigation/location';
import { useNavigateWorkspaceHash } from '../components/DialogHistory';
import AcceptedWorkChart from '../components/AcceptedWorkChart';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@/components/ui/table';
import KnowledgeHub from '../components/KnowledgeHub';
import GrowthHub from '../components/GrowthHub';
import IntelligenceLauncher from '../components/IntelligenceLauncher';
import MeasuredGoals from '../components/MeasuredGoals';
import { useEffect, useState } from 'react';
import HistoricalReports from '../components/HistoricalReports';
import SavedReports from '../components/SavedReports';
import ReportQuestions from '../components/ReportQuestions';
import ProjectChat from '../components/ProjectChat';
import '../styles/goals-reports.css';
import {
  ArrowDownToLine,
  Bookmark,
  Gauge,
  History,
  ArrowRight,
  CalendarDays,
  CheckCheck,
  CircleHelp,
  MessageCircle,
  Flag,
  Pencil,
  Plus,
  Target,
  TrendingUp,
} from 'lucide-react';
import { useWorkspace } from '../store';
import type { Goal } from '../types';
import { buildTaskReport, reportDeadlineMet } from '../data/reports';
import { useTaskReport } from '../data/useTaskReport';
import { useScrollPagination } from '../data/scrollPagination';
import { reportQuestionScope, useReportQuestionCapabilities } from '../data/reportQuestions';
import { exportTasksCSV } from '../data/imports';
import EntityForm from '../components/EntityForm';
import {
  addDays,
  Avatar,
  canManage,
  dateLabel,
  departmentName,
  downloadText,
  EmptyState,
  goalPercent,
  isOpen,
  Modal,
  percent,
  personName,
  ProgressBar,
  today,
} from '../components/UI';
import { TaskTable } from './Tasks';

export function GoalsPage({ onTask }: { onTask: (id: string) => void }) {
  const [tab, setTab] = useState('outcomes');
  return (
    <div>
      <div className="segmented" role="group" aria-label="Goals and development">
        <Button
          className={tab === 'outcomes' ? 'active' : ''}
          aria-pressed={tab === 'outcomes'}
          onClick={() => setTab('outcomes')}
        >
          Measured outcomes
        </Button>
        <Button
          className={tab === 'growth' ? 'active' : ''}
          aria-pressed={tab === 'growth'}
          onClick={() => setTab('growth')}
        >
          Development plans
        </Button>
        <Button
          className={tab === 'knowledge' ? 'active' : ''}
          aria-pressed={tab === 'knowledge'}
          onClick={() => setTab('knowledge')}
        >
          Knowledge
        </Button>
      </div>
      {tab === 'outcomes' ? (
        <MeasuredGoals onTask={onTask} />
      ) : tab === 'growth' ? (
        <GrowthHub />
      ) : (
        <KnowledgeHub />
      )}
    </div>
  );
}

function CurrentReportsPage({ onTask }: { onTask: (id: string) => void }) {
  const { data: workspace, notify, mode } = useWorkspace();
  const data = workspace!;
  const date = today(data.company.timezone);
  const [from, setFrom] = useState(date.slice(0, 7) + '-01');
  const [to, setTo] = useState(date);
  const [department, setDepartment] = useState('');
  const [owner, setOwner] = useState('');
  const [tab, setTab] = useState('commitments');
  const [project, setProject] = useState('');
  const filters = { from, to, departmentId: department, ownerId: owner, projectId: project };
  const input = useTaskReport(data, mode, filters, tab);
  const reportEnd = useScrollPagination<HTMLButtonElement>(
    !!input.hasMore && !input.loadingMore && !input.error,
    `${input.snapshot}:${tab}:${input.tasks.length}`,
    input.loadMore,
  );
  const report = buildTaskReport(
    input.tasks,
    filters,
    data.company.timezone,
    input.generatedAt ? new Date(input.generatedAt) : new Date(),
  );
  const {
    valid,
    cohort,
    accepted,
    originals,
    ontime,
    currents,
    currentOnTime,
    done,
    changed,
    overdue,
    blocked,
    pending,
  } = report;
  const counts = input.summary ?? {
    cohort: cohort.length,
    accepted: accepted.length,
    originals: originals.length,
    ontime: ontime.length,
    currents: currents.length,
    currentOnTime: currentOnTime.length,
    done: done.length,
    overdue: overdue.length,
    blocked: blocked.length,
    pending: pending.length,
    changed: changed.length,
    needsAttention: 0,
  };
  const buckets = input.summary?.buckets ?? report.buckets;
  const overdueIDs = new Set(overdue.map((t) => t.id));
  const needsAttention = cohort.filter(
    (t) => overdueIDs.has(t.id) || t.status === 'blocked' || t.status === 'in_review',
  );
  const tableTasks =
    mode === 'api'
      ? input.tasks
      : tab === 'accepted'
        ? accepted
        : tab === 'exceptions'
          ? needsAttention
          : cohort;
  const attentionCount = input.summary?.needsAttention ?? needsAttention.length;
  return (
    <div className="page-content">
      <div className="report-toolbar">
        <p className="field-help">
          Current-state report · {data.company.timezone} · later task changes can change these
          figures.
        </p>
        <span className="report-assist">
          <IntelligenceLauncher
            operation="report_explanation"
            sourceRead={{
              ready: input.available && !!input.snapshot && !input.checking,
              denied: input.denied,
            }}
            choices={
              input.available && input.snapshot && !input.checking
                ? [
                    {
                      label: 'Selected current report facts',
                      source: {
                        kind: 'report_current',
                        id: input.snapshot,
                        selectedFieldSet: 'metrics',
                      },
                    },
                  ]
                : []
            }
          />
        </span>
      </div>
      {input.loading && <p role="status">Loading authorized report…</p>}
      {input.error && (
        <div className="inline-error" role="alert">
          {input.error}{' '}
          <Button
            variant="secondary"
            size="workspace"
            className="button button-secondary"
            onClick={input.retry}
          >
            Retry report
          </Button>
        </div>
      )}
      <Card as="section" className="report-controls panel" aria-busy={input.loading}>
        <div className="report-dates">
          <Label>
            From
            <Input
              type="date"
              aria-label="Report start date"
              value={from}
              max={to}
              onChange={(e) => setFrom(e.target.value)}
            />
          </Label>
          <span>—</span>
          <Label>
            Through
            <Input
              type="date"
              aria-label="Report end date"
              value={to}
              min={from}
              onChange={(e) => setTo(e.target.value)}
            />
          </Label>
          <div className="report-presets" role="group" aria-label="Report date presets">
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              onClick={() => {
                setFrom(date.slice(0, 7) + '-01');
                setTo(date);
              }}
            >
              This month
            </Button>
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              onClick={() => {
                setFrom(addDays(date, -6));
                setTo(date);
              }}
            >
              Last 7 days
            </Button>
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              onClick={() => {
                setFrom(addDays(date, -29));
                setTo(date);
              }}
            >
              Last 30 days
            </Button>
          </div>
        </div>
        <div className="report-filter-row">
          <WorkspaceSelect
            aria-label="Report department"
            value={department}
            onValueChange={(selectedValue) => setDepartment(selectedValue)}
          >
            <SelectOption value="">All departments</SelectOption>
            {data.departments.map((d) => (
              <SelectOption key={d.id} value={d.id}>
                {d.name}
              </SelectOption>
            ))}
          </WorkspaceSelect>
          <WorkspaceSelect
            aria-label="Report person"
            value={owner}
            onValueChange={(selectedValue) => setOwner(selectedValue)}
          >
            <SelectOption value="">All people</SelectOption>
            {data.people.map((p) => (
              <SelectOption key={p.id} value={p.id}>
                {p.name}
              </SelectOption>
            ))}
          </WorkspaceSelect>
          <WorkspaceSelect
            aria-label="Report project"
            value={project}
            onValueChange={(selectedValue) => setProject(selectedValue)}
          >
            <SelectOption value="">All projects</SelectOption>
            {data.projects.map((p) => (
              <SelectOption key={p.id} value={p.id}>
                {p.name}
              </SelectOption>
            ))}
          </WorkspaceSelect>
          <Button
            className="button button-dark"
            disabled={!valid || !input.available}
            onClick={() => {
              if (mode === 'demo') {
                downloadText(
                  `schach-report-${from}-to-${to}.csv`,
                  exportTasksCSV(tableTasks, data),
                );
                notify(`Exported ${tableTasks.length} tasks from the selected report tab.`);
                return;
              }
              void input
                .exportCSV()
                .then((blob) => {
                  const url = URL.createObjectURL(blob);
                  const link = document.createElement('a');
                  link.href = url;
                  link.download = `schach-report-${from}-to-${to}.csv`;
                  link.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                  notify('Report exported.');
                })
                .catch((error) => notify(error.message));
            }}
          >
            <ArrowDownToLine size={15} />
            Export report
          </Button>
        </div>
        {!valid && (
          <div className="inline-error" role="alert">
            Choose a valid start and end date.
          </div>
        )}
      </Card>
      <div className="report-metrics">
        <Card className="panel">
          <span>Tasks accepted in period</span>
          <strong>{counts.accepted}</strong>
          <p>Completion date within range</p>
        </Card>
        <Card className="panel">
          <span>Original commitment met</span>
          <strong>{counts.originals ? `${percent(counts.ontime, counts.originals)}%` : '—'}</strong>
          <p>
            {counts.ontime} of {counts.originals} with an original deadline
          </p>
        </Card>
        <Card className="panel">
          <span>Current deadline met</span>
          <strong>
            {counts.currents ? `${percent(counts.currentOnTime, counts.currents)}%` : '—'}
          </strong>
          <p>
            {counts.currentOnTime} of {counts.currents} with a current deadline
          </p>
        </Card>
        <Card className="panel">
          <span>Commitment completion</span>
          <strong>{counts.cohort ? `${percent(counts.done, counts.cohort)}%` : '—'}</strong>
          <p>
            {counts.done} accepted / {counts.cohort} tasks due in range
          </p>
        </Card>
      </div>
      <div className="report-chart-grid">
        <Card as="section" className="panel">
          <div className="section-header">
            <div>
              <h2>Accepted work over time</h2>
              <p>Actual completion dates · {data.company.timezone}</p>
            </div>
            <TrendingUp size={19} />
          </div>
          {valid && counts.accepted === 0 && (
            <p className="chart-empty-note">No work was accepted in this period.</p>
          )}
          {buckets.length > 0 ? (
            <AcceptedWorkChart
              data={buckets.map(({ start, count }) => ({ date: start, count }))}
              label={`${counts.accepted} tasks accepted from ${from} through ${to}`}
              className="report-chart"
            />
          ) : (
            <EmptyState
              title="Select a reporting period"
              description="The chart will show accepted work in that period."
            />
          )}
        </Card>
        <Card as="section" className="panel report-exceptions">
          <div className="section-header">
            <div>
              <h2>Commitments at a glance</h2>
              <p>Current state of tasks due in the period</p>
            </div>
          </div>
          {[
            { label: 'Currently overdue', count: counts.overdue, color: 'red' },
            { label: 'Blocked', count: counts.blocked, color: 'orange' },
            { label: 'Awaiting review', count: counts.pending, color: 'purple' },
            { label: 'Deadline changed', count: counts.changed, color: 'slate' },
          ].map((r) => (
            <div key={r.label}>
              <span>
                <i className={`legend-dot ${r.color}`} />
                {r.label}
              </span>
              <strong>{r.count}</strong>
            </div>
          ))}
          <p className="field-help">
            Categories can overlap. Deadline changes retain the original commitment and recorded
            reason.
          </p>
        </Card>
      </div>
      <Card as="section" className="panel report-departments">
        <div className="section-header">
          <div>
            <h2>Department delivery</h2>
            <p>
              Use the counts as a starting point for a conversation, with context from the work.
            </p>
          </div>
        </div>
        <div className="table-scroll">
          <Table className="data-table">
            <TableHeader>
              <TableRow>
                <TableHead>Department</TableHead>
                <TableHead>Due in period</TableHead>
                <TableHead>Accepted in period</TableHead>
                <TableHead>Original deadline met</TableHead>
                <TableHead>Overdue now</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.departments
                .filter((d) => !department || d.id === department)
                .map((d) => {
                  const due = cohort.filter((t) => t.departmentId === d.id);
                  const done = accepted.filter((t) => t.departmentId === d.id);
                  const dated = done.filter(
                    (t) => reportDeadlineMet(t, data.company.timezone, true) !== null,
                  );
                  const onTime = dated.filter((t) =>
                    reportDeadlineMet(t, data.company.timezone, true),
                  );
                  const summary = input.summary?.departments[d.id];
                  const totals = summary ?? {
                    cohort: due.length,
                    accepted: done.length,
                    originals: dated.length,
                    ontime: onTime.length,
                    overdue: due.filter((t) => overdueIDs.has(t.id)).length,
                  };
                  return (
                    <TableRow key={d.id}>
                      <TableCell>
                        <strong>{d.name}</strong>
                      </TableCell>
                      <TableCell>{totals.cohort}</TableCell>
                      <TableCell>{totals.accepted}</TableCell>
                      <TableCell>
                        {totals.originals
                          ? `${percent(totals.ontime, totals.originals)}% (${totals.ontime}/${totals.originals})`
                          : 'No data'}
                      </TableCell>
                      <TableCell>{totals.overdue}</TableCell>
                    </TableRow>
                  );
                })}
            </TableBody>
          </Table>
        </div>
      </Card>
      <Card as="section" className="panel">
        <div className="attention-tabs" role="group" aria-label="Report task cohort">
          {[
            { id: 'commitments', name: 'Due in period', count: counts.cohort },
            { id: 'accepted', name: 'Accepted in period', count: counts.accepted },
            {
              id: 'exceptions',
              name: 'Needs attention',
              count: attentionCount,
            },
          ].map((t) => (
            <Button
              key={t.id}
              aria-pressed={tab === t.id}
              className={tab === t.id ? 'active' : ''}
              onClick={() => setTab(t.id)}
            >
              {t.name}
              <span>{t.count}</span>
            </Button>
          ))}
        </div>
        {input.rowsLoading && <p role="status">Loading report rows…</p>}
        <TaskTable
          tasks={tableTasks}
          data={data}
          onTask={onTask}
          compact
          pageSize={mode === 'api' ? false : undefined}
        />
        {input.hasMore && (
          <Button
            ref={reportEnd}
            variant="secondary"
            size="workspace"
            className="button button-secondary"
            disabled={input.loadingMore}
            onClick={input.loadMore}
          >
            {input.loadingMore ? 'Loading more report rows…' : 'Load more report rows'}
          </Button>
        )}
      </Card>
      <div className="method-note">
        <CircleHelp size={18} />
        <div>
          <h3>Read the denominators</h3>
          <p>
            Acceptance metrics use completion dates in the selected period. On-time rates include
            only accepted tasks with the relevant deadline. Commitment completion uses non-cancelled
            tasks whose current deadline falls in the period. Timed deadlines compare exact
            instants; all-day deadlines use company calendar dates. Overdue is evaluated at report
            refresh. This is current state, not a historical snapshot. No data is shown as a dash;
            an empty group never becomes 100%.
          </p>
        </div>
      </div>
    </div>
  );
}

export function ReportsPage({ onTask }: { onTask: (id: string) => void }) {
  const store = useWorkspace();
  const navigateHash = useNavigateWorkspaceHash();
  const capabilities = useReportQuestionCapabilities(store);
  const questionsAvailable = !!capabilities?.enabled && store.data?.company.id === store.companyId;
  const chatAvailable = questionsAvailable && capabilities?.projectChat;
  const [hash, setHash] = useState(workspaceRouteHash());
  useEffect(() => {
    const update = () => setHash(workspaceRouteHash());
    return subscribeWorkspaceLocation(update);
  }, []);
  const direct = /^#\/?report\?/.test(hash);
  const params = new URLSearchParams(hash.split('?')[1] ?? '');
  const [basis, setBasis] = useState(direct ? 'history' : 'current');
  const visibleBasis =
    (basis === 'questions' && !questionsAvailable) || (basis === 'chat' && !chatAvailable)
      ? 'current'
      : basis;
  useEffect(() => {
    if (direct) setBasis('history');
  }, [direct, hash]);
  if (direct && params.get('company') !== store.companyId)
    return (
      <Card className="panel">
        <EmptyState
          title="Different company"
          description="Switch to the report company before opening this report."
        />
      </Card>
    );
  return (
    <div className="reports-page">
      <div
        className={`segmented report-basis${chatAvailable ? ' report-basis-with-chat' : ''}`}
        role="group"
        aria-label="Report basis"
      >
        {[
          { id: 'current', name: 'Current state', icon: <Gauge size={14} aria-hidden="true" /> },
          {
            id: 'history',
            name: 'Historical reports',
            icon: <History size={14} aria-hidden="true" />,
          },
          { id: 'saved', name: 'Saved reports', icon: <Bookmark size={14} aria-hidden="true" /> },
          ...(questionsAvailable
            ? [
                {
                  id: 'questions',
                  name: 'Ask about tasks',
                  icon: <CircleHelp size={14} aria-hidden="true" />,
                },
              ]
            : []),
          ...(chatAvailable
            ? [
                {
                  id: 'chat',
                  name: 'Project chat',
                  icon: <MessageCircle size={14} aria-hidden="true" />,
                },
              ]
            : []),
        ].map((t) => (
          <Button
            key={t.id}
            className={visibleBasis === t.id ? 'active' : ''}
            aria-pressed={visibleBasis === t.id}
            onClick={() => setBasis(t.id)}
          >
            {t.icon}
            {t.name}
          </Button>
        ))}
      </div>
      {visibleBasis === 'questions' && capabilities && store.data ? (
        <ReportQuestions
          key={reportQuestionScope(store)}
          data={store.data}
          capabilities={capabilities}
          onHistory={(id) => {
            navigateHash(`#report?company=${encodeURIComponent(store.companyId)}&snapshot=${encodeURIComponent(id)}`);
            setBasis('history');
          }}
        />
      ) : visibleBasis === 'chat' && store.data ? (
        <ProjectChat key={reportQuestionScope(store)} data={store.data} />
      ) : visibleBasis === 'current' ? (
        <CurrentReportsPage onTask={onTask} />
      ) : visibleBasis === 'history' ? (
        <HistoricalReports
          key={direct ? hash : 'manual'}
          onTask={onTask}
          initialJob={direct ? (params.get('job') ?? '') : ''}
          initialSnapshot={direct ? (params.get('snapshot') ?? '') : ''}
        />
      ) : (
        <SavedReports
          onOpen={(id) => {
            navigateHash(`#report?company=${encodeURIComponent(store.companyId)}&snapshot=${encodeURIComponent(id)}`);
            setBasis('history');
          }}
        />
      )}
    </div>
  );
}
