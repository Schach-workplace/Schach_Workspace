import RoleOverview from '../components/RoleOverview';
import { supportedRole } from '../../../shared/planning/overview';
import { originalDeadlineMet } from '../data/deadlines';
import AcceptedWorkChart from '../components/AcceptedWorkChart';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@/components/ui/table';
import AttentionInbox from '../components/AttentionInbox';
import { describeActivity } from '../../../shared/taskActivity';
import { useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  CheckCheck,
  Wallet,
  Check,
  Plus,
  CircleAlert,
  Clock3,
  Layers3,
  ShieldCheck,
  Target,
  TriangleAlert,
} from 'lucide-react';
import { useWorkspace } from '../store';
import type { TaskFilters, View } from '../types';
import {
  addDays,
  Avatar,
  canAdmin,
  dateLabel,
  departmentName,
  EmptyState,
  isOpen,
  isOverdue,
  LinkButton,
  percent,
  personName,
  ProgressBar,
  relativeTime,
  SectionHeader,
  today,
} from '../components/UI';
import { TaskTable } from './Tasks';
import { financeSummary, fiscalYearStart, fiscalYearRange, formatMoney } from '../data/finance';

// Company-level activity (no task) is routed to the view that owns its record.
// Actions without a meaningful destination render as plain, non-interactive rows.
const activityTargets: Array<[RegExp, View]> = [
  [/^project_/, 'projects'],
  [/^goal_/, 'goals'],
  [/^tasks_imported$/, 'tasks'],
  [/^(expense|budget|finance)_/, 'finance'],
  [/^notifications_/, 'inbox'],
  [/^(company_updated|automations_run|password_changed)$/, 'settings'],
  [
    /^(person_|department_|people_|onboarding_|access_review_|company_departure_|membership_)/,
    'people',
  ],
];
export function activityTarget(action: string): View | null {
  return activityTargets.find(([pattern]) => pattern.test(action))?.[1] ?? null;
}

export default function Overview({
  onTask,
  onExpense,
  onNavigate,
  onProject,
}: {
  onTask: (id: string) => void;
  onExpense?: (id: string) => void;
  onNavigate: (view: View, filters?: Partial<TaskFilters>) => void;
  onProject: (id: string) => void;
}) {
  const { data: workspace } = useWorkspace();
  const data = workspace!;
  const date = today(data.company.timezone);
  const rolePanel = supportedRole(data.me.role) && data.me.role !== 'member';
  const scoped = data.me.role === 'head' ? data.tasks.filter(t=>t.departmentId===data.me.departmentId) : data.tasks;
  const overdue = scoped.filter((t) => isOverdue(t, date));
  const blocked = scoped.filter((t) => t.status === 'blocked');
  const review = scoped.filter((t) => t.status === 'in_review');
  const soon = scoped.filter(
    (t) => isOpen(t) && !isOverdue(t,date) && !!t.dueDate && t.dueDate >= date && t.dueDate <= addDays(date, 6),
  );
  const completed = scoped.filter(
    (t) => t.status === 'done' && t.completedAt && t.originalDueDate && Number.isFinite(Date.parse(t.completedAt)) &&
      todayOf(t.completedAt,data.company.timezone)>=addDays(date,-29) && todayOf(t.completedAt,data.company.timezone)<=date,
  );
  const ontime = completed.filter(t=>originalDeadlineMet(t,data.company.timezone));
  const [focus, setFocus] = useState('overdue');
  const focusRows =
    focus === 'overdue'
      ? overdue
      : focus === 'blocked'
        ? blocked
        : focus === 'review'
          ? review
          : soon;
  const days = Array.from({ length: 7 }, (_, i) => addDays(date, i - 6));
  const completedDays = days.map(
    (day) =>
      scoped.filter(
        (t) =>
          t.status === 'done' &&
          t.completedAt &&
          todayOf(t.completedAt, data.company.timezone) === day,
      ).length,
  );
  const totalAccepted = completedDays.reduce((a, b) => a + b, 0);
  const attentionCount = scoped.filter(
    (t) => isOverdue(t, date) || ['blocked', 'in_review'].includes(t.status),
  ).length;
  const activeProjects = data.projects.filter(p=>data.me.role!=='head'||p.departmentId===data.me.departmentId).filter((p) => p.status === 'active');
  const cards = [
    {
      title: 'Open commitments',
      value: scoped.filter(isOpen).length,
      icon: Layers3,
      className: 'neutral',
      detail: `Across ${activeProjects.length} active projects`,
      action: () => onNavigate('tasks', { status: 'open' }),
    },
    {
      title: 'Overdue tasks',
      value: overdue.length,
      icon: TriangleAlert,
      className: 'danger',
      detail: overdue.length
        ? `${new Set(overdue.map((t) => t.ownerId)).size} owners need your attention`
        : 'All current deadlines are clear',
      action: () => onNavigate('tasks', { due: 'overdue' }),
    },
    {
      title: 'Awaiting review',
      value: review.length,
      icon: ShieldCheck,
      className: 'purple',
      detail: review.length ? 'Across visible review queues' : 'No pending decisions',
      action: () => onNavigate('tasks', { status: 'in_review' }),
    },
    {
      title: 'On-time acceptance',
      value: completed.length ? `${percent(ontime.length, completed.length)}%` : '—',
      icon: CheckCheck,
      className: 'green',
      detail: `${ontime.length} of ${completed.length} accepted · last 30 days`,
      action: () => onNavigate('reports'),
    },
  ];
  const financialYear = fiscalYearRange(
    fiscalYearStart(date, data.company.fiscalYearStartMonth),
    data.company.fiscalYearStartMonth,
  );
  const finance = financeSummary(data, financialYear.startDate, financialYear.endDate);
  const setup = [
    { label: 'Create departments', done: data.departments.length > 0, view: 'people' as View },
    {
      label: 'Add people and reporting lines',
      done: data.people.filter((p) => p.active).length > 1,
      view: 'people' as View,
    },
    { label: 'Assign the first task', done: data.tasks.length > 0, view: 'tasks' as View },
    {
      label: 'Set department budgets',
      done: data.budgets.some((b) => b.status === 'active'),
      view: 'finance' as View,
    },
  ];
  return (
    <div className="page-content overview-page">
      <div className="overview-context">
        <div className="live-label">
          <span />
          {['founder', 'ceo', 'admin', 'viewer'].includes(data.me.role)
            ? 'Company overview'
            : data.me.role === 'head'
              ? 'Department overview'
              : 'Your work overview'}
        </div>
        <span>
          {dateLabel(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        </span>
      </div>
      {canAdmin(data) && setup.some((item) => !item.done) && (
        <Card as="section" className="panel workspace-setup" aria-label="Company setup">
          <div>
            <span className="eyebrow">YOUR COMPANY ENVIRONMENT</span>
            <h2>Put the foundations in place.</h2>
            <p>
              {setup.filter((item) => item.done).length} of {setup.length} setup steps complete.
              Start with your departments and people.
            </p>
          </div>
          <div className="setup-actions">
            {setup.map((item) => (
              <Button
                key={item.label}
                className={item.done ? 'setup-step completed' : 'setup-step'}
                onClick={() => onNavigate(item.view)}
              >
                {item.done ? <Check size={17} /> : <Plus size={17} />}
                <span>{item.label}</span>
                <ArrowRight size={15} />
              </Button>
            ))}
          </div>
        </Card>
      )}
      {rolePanel && <RoleOverview key={JSON.stringify([data.company.id,data.me.id,data.me.role,data.readBasis])} data={data} onTask={onTask} onNavigate={onNavigate}/>}
      <div className={rolePanel?'sig-legacy':'metric-grid'}>
        {cards.map((c) => (
          <Button className={`metric-card metric-${c.className}`} key={c.title} onClick={c.action}>
            <div className="metric-card-label">
              <span>{c.title}</span>
              <c.icon size={17} />
            </div>
            <div className="metric-value">
              {c.value}
              <ArrowUpRight size={20} />
            </div>
            <p>{c.detail}</p>
          </Button>
        ))}
      </div>
      {['company', 'department'].includes(data.financeScope) && (
        <Card as="section" className="panel finance-overview-strip" aria-label="Financial overview">
          <div className="finance-overview-title">
            <Wallet size={20} />
            <div>
              <strong>Financial overview</strong>
              <span>
                {dateLabel(financialYear.startDate)} – {dateLabel(financialYear.endDate)}
              </span>
            </div>
          </div>
          <div>
            <span>Budget allocated</span>
            <strong>{formatMoney(finance.allocatedMinor, data.company.currency)}</strong>
          </div>
          <div>
            <span>Used · approved + paid</span>
            <strong>{formatMoney(finance.usedMinor, data.company.currency)}</strong>
          </div>
          <div>
            <span>Awaiting approval</span>
            <strong>{formatMoney(finance.pendingMinor, data.company.currency)}</strong>
          </div>
          <Button className="text-button" onClick={() => onNavigate('finance')}>
            Open finance <ArrowRight size={15} />
          </Button>
        </Card>
      )}
      <AttentionInbox
        key={data.company.id + ':' + data.me.id}
        decisionsOnly
        onTask={onTask}
        onExpense={onExpense ?? (() => onNavigate('finance'))}
      />
      <div className="overview-main-grid">
        <Card as="section" className="panel attention-panel">
          <SectionHeader
            title="Needs your attention"
            subtitle={`${attentionCount} distinct tasks need a decision, support or a new plan.`}
            action={
              <LinkButton
                onClick={() =>
                  onNavigate(
                    'tasks',
                    focus === 'overdue'
                      ? { due: 'overdue' }
                      : focus === 'soon'
                        ? { due: 'soon' }
                        : { status: focus === 'review' ? 'in_review' : 'blocked' },
                  )
                }
              >
                View all
              </LinkButton>
            }
          />
          <div className="attention-tabs" role="group" aria-label="Attention categories">
            {[
              { id: 'overdue', name: 'Overdue', count: overdue.length },
              { id: 'blocked', name: 'Blocked', count: blocked.length },
              { id: 'review', name: 'To review', count: review.length },
              { id: 'soon', name: 'Due soon', count: soon.length },
            ].map((t) => (
              <Button
                key={t.id}
                aria-pressed={focus === t.id}
                className={focus === t.id ? 'active' : ''}
                onClick={() => setFocus(t.id)}
              >
                {t.name}
                <span>{t.count}</span>
              </Button>
            ))}
          </div>
          <TaskTable compact tasks={focusRows.slice(0, 5)} data={data} onTask={onTask} />
          {focusRows.length > 5 && (
            <Button
              className="panel-footer-link"
              onClick={() =>
                onNavigate(
                  'tasks',
                  focus === 'overdue'
                    ? { due: 'overdue' }
                    : focus === 'soon'
                      ? { due: 'soon' }
                      : { status: focus === 'review' ? 'in_review' : 'blocked' },
                )
              }
            >
              See {focusRows.length - 5} more tasks
              <ArrowRight size={14} />
            </Button>
          )}
        </Card>
        <Card as="section" className="panel delivery-panel">
          <SectionHeader title="Delivery pulse" subtitle="Accepted work · last 7 days" />
          <div className="pulse-total">
            <strong>{totalAccepted}</strong>
            <div>
              tasks accepted
              <span>
                {dateLabel(days[0])} – {dateLabel(date)}
              </span>
            </div>
          </div>
          {totalAccepted === 0 && (
            <p className="chart-empty-note">No work was accepted in the last seven days.</p>
          )}
          <AcceptedWorkChart
            data={days.map((date, index) => ({ date, count: completedDays[index] }))}
            label={`Accepted tasks in the last seven days: ${totalAccepted} total`}
            className="bar-chart"
          />
          <div className="pulse-footer">
            <span>
              <i className="legend-dot orange" />
              Accepted tasks
            </span>
            <Button className="text-button" onClick={() => onNavigate('reports')}>
              Open reports
              <ArrowUpRight size={14} />
            </Button>
          </div>
        </Card>
      </div>
      <div className="overview-lower-grid">
        <Card as="section" className="panel departments-panel">
          <SectionHeader
            title="Across departments"
            subtitle="A shared picture of delivery, without individual scores."
            action={<LinkButton onClick={() => onNavigate('people')}>People</LinkButton>}
          />
          <div className="table-scroll">
            <Table className="department-table">
              <TableHeader>
                <TableRow>
                  <TableHead>Department</TableHead>
                  <TableHead>Open</TableHead>
                  <TableHead>Overdue</TableHead>
                  <TableHead>Completion</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.departments.filter(d=>data.me.role!=='head'||d.id===data.me.departmentId).map((d) => {
                  const tasks = scoped.filter(
                    (t) => t.departmentId === d.id && t.status !== 'cancelled',
                  );
                  const done = tasks.filter((t) => t.status === 'done').length;
                  const late = tasks.filter((t) => isOverdue(t, date)).length;
                  return (
                    <TableRow key={d.id}>
                      <TableCell>
                        <Button
                          className="department-link"
                          onClick={() => onNavigate('tasks', { departmentId: d.id })}
                        >
                          <span
                            className="department-icon"
                            style={{ color: d.color, background: `${d.color}15` }}
                          >
                            {d.name.slice(0, 1)}
                          </span>
                          <div>
                            <strong>{d.name}</strong>
                            <span>
                              {
                                data.people.filter((p) => p.active && p.departmentId === d.id)
                                  .length
                              }{' '}
                              people
                            </span>
                          </div>
                        </Button>
                      </TableCell>
                      <TableCell>{tasks.filter(isOpen).length}</TableCell>
                      <TableCell>
                        <Button
                          className={late ? 'number-alert' : 'number-muted'}
                          onClick={() =>
                            onNavigate('tasks', { departmentId: d.id, due: 'overdue' })
                          }
                        >
                          {late}
                        </Button>
                      </TableCell>
                      <TableCell>
                        <div className="department-progress">
                          <ProgressBar value={percent(done, tasks.length)} color="slate" />
                          <span>
                            {done}/{tasks.length}
                          </span>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          {data.departments.length === 0 && (
            <EmptyState
              title="Build your organisation"
              description="Add departments in People to group work and ownership."
            />
          )}
        </Card>
        <Card as="section" className="panel project-health-panel">
          <SectionHeader
            title="Project health"
            subtitle={`${activeProjects.length} active initiatives`}
            action={<LinkButton onClick={() => onNavigate('projects')}>All projects</LinkButton>}
          />
          <div className="project-health-list">
            {activeProjects.slice(0, 4).map((p) => {
              const tasks = scoped.filter(
                (t) => t.projectId === p.id && t.status !== 'cancelled',
              );
              const risk = tasks.filter((t) => t.status === 'blocked' || isOverdue(t, date)).length;
              const done = tasks.filter((t) => t.status === 'done').length;
              return (
                <Button className="health-project" key={p.id} onClick={() => onProject(p.id)}>
                  <div className="health-title">
                    <span
                      className="project-square"
                      style={{ background: `${p.color}18`, color: p.color }}
                    >
                      <Layers3 size={16} />
                    </span>
                    <strong>{p.name}</strong>
                    <ArrowUpRight size={15} />
                  </div>
                  <div className="health-project-meta">
                    <span>{departmentName(data, p.departmentId)}</span>
                    <span className={risk ? 'health-at-risk' : 'health-good'}>
                      {risk ? `${risk} need attention` : 'No overdue work'}
                    </span>
                  </div>
                  <ProgressBar
                    value={percent(done, tasks.length)}
                    color={risk ? 'orange' : 'green'}
                  />
                  <div className="health-project-bottom">
                    <span>
                      {done}/{tasks.length} tasks accepted
                    </span>
                    <Avatar person={data.people.find((v) => v.id === p.ownerId)} size="xs" />
                  </div>
                </Button>
              );
            })}
            {activeProjects.length === 0 && (
              <EmptyState
                title="No active projects"
                description="Create a project to connect related work."
              />
            )}
          </div>
        </Card>
      </div>
      <div className="overview-bottom-grid">
        <Card as="section" className="panel activity-panel">
          <SectionHeader title="Latest activity" subtitle="A record of the work moving forward." />
          <div className="activity-preview">
            {data.activities
              .slice()
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
              .slice(0, 4)
              .map((a) => {
                const entry = describeActivity(a.action, a.detail);
                const content = (
                  <>
                    <Avatar person={data.people.find((p) => p.id === a.userId)} size="sm" />
                    <div>
                      <p>
                        <strong>{personName(data, a.userId)}</strong> {entry.label}
                      </p>
                      {entry.detail && <span>{entry.detail}</span>}
                    </div>
                    <time>{relativeTime(a.createdAt)}</time>
                  </>
                );
                const target = a.taskId ? null : activityTarget(a.action);
                if (!a.taskId && !target)
                  return (
                    <div key={a.id} className="activity-preview-row">
                      {content}
                    </div>
                  );
                return (
                  <Button
                    key={a.id}
                    className="activity-preview-row"
                    onClick={() => (a.taskId ? onTask(a.taskId) : onNavigate(target!))}
                  >
                    {content}
                  </Button>
                );
              })}
            {data.activities.length === 0 && (
              <p className="panel-empty-note">Your team's updates will appear here.</p>
            )}
          </div>
        </Card>
        <section className="plan-callout">
          <div className="callout-icon">
            <Target size={22} />
          </div>
          <span className="eyebrow">FROM ACTIVITY TO OUTCOMES</span>
          <h2>Keep the goal in sight.</h2>
          <p>
            {data.goals.length} company goals connect day-to-day work with the results that matter.
          </p>
          <Button className="button button-dark" onClick={() => onNavigate('goals')}>
            Explore goals
            <ArrowRight size={15} />
          </Button>
        </section>
      </div>
    </div>
  );
}
function todayOf(timestamp: string, timezone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(timestamp));
}
