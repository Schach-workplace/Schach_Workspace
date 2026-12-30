import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { Label } from '@/components/ui/label';
import { Card } from '@/components/ui/card';
import ExecutionRecovery from '../components/ExecutionRecovery';
import {
  compareTasks,
  emptyTaskFilters,
  filterTaskList,
  taskSortOptions,
  type TaskSort,
} from '../../../shared/taskFilters';
import CompletedTaskStatusDialog from '../components/CompletedTaskStatusDialog';
import { clearAttemptScope } from '../data/businessAttempts';
import { ApiError } from '../data/api';
import {
  useBusinessAttempt,
  beginAttempt,
  businessKey,
  markAttemptCommitted,
  retireAttempt,
} from '../data/businessAttempts';
import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  CalendarDays,
  Check,
  CheckCheck,
  ChevronDown,
  ClipboardList,
  Filter,
  GripVertical,
  LayoutGrid,
  List,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { useWorkspace } from '../store';
import type { CreateTaskInput, Task, TaskFilters, TaskStatus, WorkspaceData } from '../types';
import { createTaskCSVTemplate, exportTasksCSV, parseTaskCSV } from '../data/imports';
import { todayInTimezone } from '../data/metrics';
import {
  addDays,
  Avatar,
  canEditTask,
  cx,
  dateLabel,
  downloadText,
  EmptyState,
  ErrorMessage,
  isOpen,
  isOverdue,
  Modal,
  personName,
  PriorityBadge,
  ProgressBar,
  statuses,
  statusLabel,
  StatusBadge,
  today,
} from '../components/UI';

export const emptyFilters: TaskFilters = emptyTaskFilters;
export function filterTasks(tasks: Task[], filters: TaskFilters, date: string) {
  return filterTaskList(tasks, filters, date);
}

function assignmentLabel(assignment: Task['assignment']) {
  switch (assignment?.kind) {
    case 'self_created':
      return 'Self-created';
    case 'self_assigned':
      return 'Self-assigned';
    case 'automation':
      return 'Workspace automation';
    case 'person':
      return assignment.byName || 'Name unavailable';
    default:
      return 'Assignment not recorded';
  }
}

function assignmentDateGroups<T extends Pick<Task, 'assignment'>>(tasks: T[], timezone: string) {
  const groups = new Map<string, T[]>();
  for (const task of tasks) {
    const timestamp = Date.parse(task.assignment?.at ?? '');
    const date = Number.isFinite(timestamp) ? todayInTimezone(timezone, new Date(timestamp)) : '';
    const rows = groups.get(date);
    if (rows) rows.push(task);
    else groups.set(date, [task]);
  }
  return [...groups].sort(([a], [b]) => b.localeCompare(a));
}

function assignmentDateLabel(date: string, current: string) {
  if (!date) return 'Assignment date not recorded';
  if (date === current) return `Today · ${dateLabel(date)}`;
  if (date === addDays(current, -1)) return `Yesterday · ${dateLabel(date)}`;
  return dateLabel(date, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function TaskTable({
  tasks,
  data,
  onTask,
  compact = false,
  showAssignment = false,
  groupByAssignmentDate = false,
}: {
  tasks: Pick<
    Task,
    | 'id'
    | 'code'
    | 'title'
    | 'status'
    | 'ownerId'
    | 'assignment'
    | 'projectId'
    | 'departmentId'
    | 'dueDate'
    | 'deadlineMode'
    | 'dueAt'
    | 'priority'
    | 'progress'
  >[];
  data: WorkspaceData;
  onTask: (id: string) => void;
  compact?: boolean;
  showAssignment?: boolean;
  groupByAssignmentDate?: boolean;
}) {
  const date = today(data.company.timezone);
  const groups = groupByAssignmentDate
    ? assignmentDateGroups(tasks, data.company.timezone)
    : [['', tasks] as const];
  return tasks.length === 0 ? (
    <EmptyState
      icon={<CheckCheck size={25} />}
      title="Nothing needs attention here"
      description="Try another filter, or add a task to start moving work forward."
    />
  ) : (
    <div className="table-scroll">
      <Table
        className={cx(
          'task-table',
          compact && 'compact-table',
          showAssignment && 'assignment-table',
        )}
      >
        <TableHeader>
          <TableRow>
            <TableHead>Task</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Owner</TableHead>
            {showAssignment && <TableHead>Assigned by</TableHead>}
            <TableHead>Due date</TableHead>
            {!compact && (
              <>
                <TableHead>Priority</TableHead>
                <TableHead>Progress</TableHead>
              </>
            )}
          </TableRow>
        </TableHeader>
        {groups.map(([groupDate, rows]) => (
          <TableBody key={groupDate}>
            {groupByAssignmentDate && (
              <TableRow className="task-assignment-group">
                <TableHead
                  scope="rowgroup"
                  colSpan={4 + (compact ? 0 : 2) + Number(showAssignment)}
                >
                  {assignmentDateLabel(groupDate, date)}
                </TableHead>
              </TableRow>
            )}
            {rows.map((t) => (
              <TableRow key={t.id}>
                <TableCell className="task-name-cell">
                  <Button className="task-open" onClick={() => onTask(t.id)}>
                    <span className={cx('task-check', t.status === 'done' && 'completed')}>
                      {t.status === 'done' && <Check size={11} />}
                    </span>
                    <span>
                      <strong>{t.title}</strong>
                      <span className="task-meta">
                        <span>{t.code}</span>
                        <span className="dot-separator">·</span>
                        {data.projects.find((p) => p.id === t.projectId)?.name ||
                          data.departments.find((d) => d.id === t.departmentId)?.name ||
                          'Independent task'}
                      </span>
                    </span>
                  </Button>
                </TableCell>
                <TableCell data-label="Status">
                  <StatusBadge status={t.status} />
                </TableCell>
                <TableCell data-label="Owner">
                  <span className="person-cell">
                    <Avatar person={data.people.find((p) => p.id === t.ownerId)} size="xs" />
                    <span>{personName(data, t.ownerId).split(' ')[0]}</span>
                  </span>
                </TableCell>
                {showAssignment && (
                  <TableCell className="task-assignment-cell" data-label="Assigned by">
                    <span className="task-assignment-mobile-label">Assigned by</span>
                    <span>{assignmentLabel(t.assignment)}</span>
                  </TableCell>
                )}
                <TableCell data-label="Due date">
                  <span className={cx('due-date', isOverdue(t, date) && 'overdue')}>
                    <CalendarDays size={13} />
                    {t.dueDate === date ? 'Today' : dateLabel(t.dueDate)}
                  </span>
                </TableCell>
                {!compact && (
                  <>
                    <TableCell data-label="Priority">
                      <PriorityBadge priority={t.priority} />
                    </TableCell>
                    <TableCell data-label="Progress">
                      <div className="table-progress">
                        <ProgressBar
                          value={t.progress}
                          color={t.status === 'done' ? 'green' : 'slate'}
                        />
                        <span>{t.progress}%</span>
                      </div>
                    </TableCell>
                  </>
                )}
              </TableRow>
            ))}
          </TableBody>
        ))}
      </Table>
    </div>
  );
}

import RoleOverview from '../components/RoleOverview';
export default function TasksPage({
  filters,
  setFilters,
  onTask,
  mine = false,
}: {
  filters: TaskFilters;
  setFilters: Dispatch<SetStateAction<TaskFilters>>;
  onTask: (id: string) => void;
  mine?: boolean;
}) {
  const store = useWorkspace();
  const business = useBusinessAttempt<{ rows: CreateTaskInput[] }>('task-import');
  const data = store.data!;
  const [layout, setLayout] = useState('list');
  const [sort, setSort] = useState<TaskSort>('deadline');
  const [groupByAssignmentDate, setGroupByAssignmentDate] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [rows, setRows] = useState<CreateTaskInput[]>(() => business.attempt?.payload.rows ?? []);
  const [importError, setImportError] = useState('');
  const importPending = useRef(false);
  const [importBusy, setImportBusy] = useState(false);
  const [moving, setMoving] = useState('');
  const [moveError, setMoveError] = useState('');
  const [completedMove, setCompletedMove] = useState<{
    task: Task;
    status: TaskStatus;
    scope: string;
  }>();
  const fileRef = useRef<HTMLInputElement>(null);
  const date = today(data.company.timezone);
  const source = mine
    ? data.tasks.filter((t) => t.ownerId === data.me.id || t.reviewerId === data.me.id)
    : data.tasks;
  const scope = JSON.stringify([data.company.id, data.me.id, data.readBasis]);
  const taskToMove =
    completedMove?.scope === scope
      ? source.find((task) => task.id === completedMove.task.id && canEditTask(data, task))
      : undefined;
  const shown = filterTasks(source, filters, date).sort((a, b) => compareTasks(sort, a, b));
  const filterCount = Object.entries(filters).filter(([k, v]) => k !== 'search' && !!v).length;
  const set = (key: keyof TaskFilters, value: string) =>
    setFilters((v) => ({ ...v, [key]: value }));
  async function move(task: Task, status: TaskStatus) {
    if (task.status === status) return;
    if (status === 'blocked') {
      store.notify('Add a blocker reason in the task details, then save.');
      onTask(task.id);
      return;
    }
    if (status === 'done' && task.requiresApproval) {
      store.notify(
        'This task needs an independent review. Use the review controls in its details.',
      );
      onTask(task.id);
      return;
    }
    if (task.status === 'done') {
      setCompletedMove({ task, status, scope });
      return;
    }
    setMoving(task.id);
    setMoveError('');
    try {
      await store.mutate(`/tasks/${task.id}`, { status, version: task.version }, 'PATCH');
    } catch (e) {
      setMoveError(e instanceof Error ? e.message : 'Unable to move task.');
    } finally {
      setMoving('');
    }
  }
  const own = source.filter((t) => t.ownerId === data.me.id);
  return (
    <div className="page-content">
      {mine && data.me.role === 'member' && (
        <RoleOverview key={scope} data={data} onTask={onTask} onNavigate={view=>{window.location.hash=view}}/>
      )}
      {mine && data.me.role !== 'member' && (
        <div className="my-work-summary">
          <div>
            <span className="eyebrow">YOUR FOCUS</span>
            <h2>Small steps. Meaningful progress.</h2>
            <p>
              {own.filter((t) => isOverdue(t, date)).length
                ? `${own.filter((t) => isOverdue(t, date)).length} overdue commitments need your attention.`
                : 'Your next priorities, with the context to move them forward.'}
            </p>
          </div>
          <div className="my-stats">
            <Button
              onClick={() => setFilters({ ...emptyFilters, ownerId: data.me.id, status: 'open' })}
            >
              <b>{own.filter(isOpen).length}</b>
              <span>Open tasks</span>
            </Button>
            <Button
              onClick={() => setFilters({ ...emptyFilters, ownerId: data.me.id, due: 'today' })}
            >
              <b>{own.filter((t) => isOpen(t) && t.dueDate === date).length}</b>
              <span>Due today</span>
            </Button>
            <Button onClick={() => setFilters({ ...emptyFilters, status: 'in_review' })}>
              <b>{source.filter((t) => t.status === 'in_review').length}</b>
              <span>In review</span>
            </Button>
          </div>
        </div>
      )}
      <div className="task-toolbar">
        <div className="segmented" role="group" aria-label="Task view">
          <Button
            aria-pressed={layout === 'list'}
            onClick={() => setLayout('list')}
            className={layout === 'list' ? 'active' : ''}
          >
            <List size={16} />
            List
          </Button>
          <Button
            aria-pressed={layout === 'board'}
            onClick={() => setLayout('board')}
            className={layout === 'board' ? 'active' : ''}
          >
            <LayoutGrid size={15} />
            Board
          </Button>
        </div>
        <div className="toolbar-actions">
          <Button
            variant="secondary"
            size="workspace"
            className="button button-secondary"
            onClick={() => {
              downloadText(`schach-tasks-${date}.csv`, exportTasksCSV(shown, data));
              store.notify(`Exported ${shown.length} tasks.`);
            }}
          >
            <ArrowDownToLine size={15} />
            <span className="hide-small">Export</span>
          </Button>
          {data.me.role !== 'viewer' && (
            <>
              <Button
                variant="secondary"
                size="workspace"
                className="button button-secondary"
                onClick={() => {
                  setImportError('');
                  setRows(business.attempt?.payload.rows ?? []);
                  setImportOpen(true);
                }}
              >
                <ArrowUpFromLine size={15} />
                <span className="hide-small">Import CSV</span>
              </Button>
              <Button
                variant="default"
                size="workspace"
                className="button button-primary"
                onClick={() => onTask('new')}
              >
                <Plus size={15} />
                New task
              </Button>
            </>
          )}
        </div>
      </div>
      <div className="filters-panel">
        <div className="filters-main">
          <div className="search-input">
            <Search size={16} />
            <Input
              aria-label="Search tasks"
              placeholder="Search tasks, tags or ID…"
              value={filters.search}
              onChange={(e) => set('search', e.target.value)}
            />
          </div>
          <WorkspaceSelect
            aria-label="Filter status"
            value={filters.status}
            onValueChange={(selectedValue) => set('status', selectedValue)}
          >
            <SelectOption value="">All statuses</SelectOption>
            <SelectOption value="open">Open tasks</SelectOption>
            {statuses.map((s) => (
              <SelectOption key={s} value={s}>
                {statusLabel[s]}
              </SelectOption>
            ))}
          </WorkspaceSelect>
          <WorkspaceSelect
            aria-label="Filter department"
            value={filters.departmentId}
            onValueChange={(selectedValue) => set('departmentId', selectedValue)}
          >
            <SelectOption value="">All departments</SelectOption>
            {data.departments.map((d) => (
              <SelectOption key={d.id} value={d.id}>
                {d.name}
              </SelectOption>
            ))}
          </WorkspaceSelect>
          <Button
            className={cx('button button-secondary', expanded && 'is-selected')}
            onClick={() => setExpanded(!expanded)}
            aria-expanded={expanded}
          >
            <Filter size={14} />
            Filters{filterCount > 0 && <span className="count-badge">{filterCount}</span>}
            <ChevronDown size={13} />
          </Button>
        </div>
        {expanded && (
          <div className="filters-extra">
            <WorkspaceSelect
              aria-label="Filter owner"
              value={filters.ownerId}
              onValueChange={(selectedValue) => set('ownerId', selectedValue)}
            >
              <SelectOption value="">All owners</SelectOption>
              {data.people.map((p) => (
                <SelectOption key={p.id} value={p.id}>
                  {p.name}
                </SelectOption>
              ))}
            </WorkspaceSelect>
            <WorkspaceSelect
              aria-label="Filter project"
              value={filters.projectId}
              onValueChange={(selectedValue) => set('projectId', selectedValue)}
            >
              <SelectOption value="">All projects</SelectOption>
              {data.projects.map((p) => (
                <SelectOption key={p.id} value={p.id}>
                  {p.name}
                </SelectOption>
              ))}
            </WorkspaceSelect>
            <WorkspaceSelect
              aria-label="Filter priority"
              value={filters.priority}
              onValueChange={(selectedValue) => set('priority', selectedValue)}
            >
              <SelectOption value="">All priorities</SelectOption>
              {['critical', 'high', 'medium', 'low'].map((p) => (
                <SelectOption key={p} value={p}>
                  {p[0].toUpperCase() + p.slice(1)}
                </SelectOption>
              ))}
            </WorkspaceSelect>
            <WorkspaceSelect
              aria-label="Filter deadline"
              value={filters.due}
              onValueChange={(selectedValue) => set('due', selectedValue)}
            >
              <SelectOption value="">All deadlines</SelectOption>
              <SelectOption value="overdue">Overdue</SelectOption>
              <SelectOption value="today">Due today</SelectOption>
              <SelectOption value="soon">Due within 7 days</SelectOption>
              <SelectOption value="none">No deadline</SelectOption>
            </WorkspaceSelect>
          </div>
        )}
        {filterCount > 0 && (
          <div className="active-filters">
            <span>{shown.length} matching tasks</span>
            <Button onClick={() => setFilters(emptyFilters)}>
              <X size={12} />
              Clear filters
            </Button>
          </div>
        )}
      </div>
      <div className={cx('list-heading', mine && layout === 'list' && 'task-list-grouping')}>
        <span>
          <strong>{shown.length}</strong> {mine ? 'personal' : 'total'} tasks
        </span>
        <div className="task-list-order">
          {mine && layout === 'list' && (
            <Label>
              Group by{' '}
              <WorkspaceSelect
                aria-label="Group tasks"
                value={groupByAssignmentDate ? 'assignment-date' : 'none'}
                onValueChange={(value) => setGroupByAssignmentDate(value === 'assignment-date')}
              >
                <SelectOption value="none">None</SelectOption>
                <SelectOption value="assignment-date">Assignment date</SelectOption>
              </WorkspaceSelect>
            </Label>
          )}
          <Label>
            Sort by{' '}
            <WorkspaceSelect
              aria-label="Sort tasks"
              value={sort}
              onValueChange={(value) => {
                const choice = taskSortOptions.find((entry) => entry.value === value);
                if (choice) setSort(choice.value);
              }}
            >
              {taskSortOptions.map(({ value, label }) => (
                <SelectOption key={value} value={value}>
                  {label}
                </SelectOption>
              ))}
            </WorkspaceSelect>
          </Label>
        </div>
      </div>
      <ErrorMessage error={moveError} />
      {layout === 'list' ? (
        <Card className="panel">
          <TaskTable
            tasks={shown}
            data={data}
            onTask={onTask}
            showAssignment={mine}
            groupByAssignmentDate={mine && groupByAssignmentDate}
          />
        </Card>
      ) : (
        <div className="board" aria-label="Task board">
          {statuses
            .filter((s) => s !== 'cancelled' || shown.some((t) => t.status === 'cancelled'))
            .map((status) => {
              const cards = shown.filter((t) => t.status === status);
              return (
                <section
                  className={`board-column board-${status}`}
                  key={status}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const t = data.tasks.find((t) => t.id === e.dataTransfer.getData('text/plain'));
                    if (t && canEditTask(data, t)) move(t, status);
                  }}
                >
                  <div className="board-column-header">
                    <span>
                      <i />
                      {statusLabel[status]}
                      <b>{cards.length}</b>
                    </span>
                  </div>
                  <div className="board-cards">
                    {cards.map((t) => (
                      <Card
                        as="article"
                        className={cx('board-card', moving === t.id && 'is-moving')}
                        key={t.id}
                        draggable={canEditTask(data, t)}
                        onDragStart={(e) => e.dataTransfer.setData('text/plain', t.id)}
                      >
                        <div className="board-card-top">
                          <span>{t.code}</span>
                          <div>
                            <PriorityBadge priority={t.priority} compact />
                            <GripVertical size={13} />
                          </div>
                        </div>
                        <Button className="board-card-title" onClick={() => onTask(t.id)}>
                          {t.title}
                        </Button>
                        <p>
                          {data.projects.find((p) => p.id === t.projectId)?.name ||
                            'Independent task'}
                        </p>
                        {t.blockerReason && t.status === 'blocked' && (
                          <div className="blocker-preview">{t.blockerReason}</div>
                        )}
                        <div className="board-card-bottom">
                          <span className={cx('due-date', isOverdue(t, date) && 'overdue')}>
                            <CalendarDays size={12} />
                            {dateLabel(t.dueDate)}
                          </span>
                          <Avatar size="xs" person={data.people.find((p) => p.id === t.ownerId)} />
                        </div>
                        {canEditTask(data, t) && (
                          <WorkspaceSelect
                            aria-label={`Move ${t.title} to status`}
                            className="board-move"
                            disabled={!!moving || store.saving}
                            value={t.status}
                            onValueChange={(selectedValue) => move(t, selectedValue as TaskStatus)}
                          >
                            {statuses.map((s) => (
                              <SelectOption key={s} value={s}>
                                Move: {statusLabel[s]}
                              </SelectOption>
                            ))}
                          </WorkspaceSelect>
                        )}
                      </Card>
                    ))}
                    {cards.length === 0 && <div className="board-empty">No tasks</div>}
                  </div>
                </section>
              );
            })}
        </div>
      )}
      {completedMove && taskToMove && (
        <CompletedTaskStatusDialog
          task={completedMove.task}
          currentVersion={taskToMove.version}
          status={completedMove.status}
          onClose={() => setCompletedMove(undefined)}
        />
      )}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import tasks from CSV"
        description="Preview and validate your data before adding up to 200 tasks."
      >
        <div className="entity-form">
          <ErrorMessage error={importError} />
          <div className="import-steps">
            <span>1</span>
            <div>
              <h3>Start with the template</h3>
              <p>Use exact department and project names, and existing owner emails.</p>
              <Button
                className="text-button"
                onClick={() =>
                  downloadText('schach-task-template.csv', createTaskCSVTemplate(data))
                }
              >
                <ArrowDownToLine size={14} />
                Download CSV template
              </Button>
            </div>
          </div>
          <div className="import-steps">
            <span>2</span>
            <div>
              <h3>Choose your completed CSV</h3>
              <p>The whole import is validated together. Failed rows are never partially added.</p>
              <Button
                variant="secondary"
                size="workspace"
                className="button button-secondary"
                disabled={!!business.attempt || importBusy}
                onClick={() => fileRef.current?.click()}
              >
                <ArrowUpFromLine size={14} />
                Choose CSV
              </Button>
              <Input
                type="file"
                ref={fileRef}
                hidden
                accept=".csv,text/csv"
                disabled={!!business.attempt || importBusy}
                onChange={async (e) => {
                  if (business.attempt || importPending.current) return;
                  setImportError('');
                  setRows([]);
                  const file = e.target.files?.[0];
                  if (file) {
                    try {
                      if (file.size > 2000000) throw new Error('Choose a CSV smaller than 2 MB.');
                      setRows(parseTaskCSV(await file.text(), data));
                    } catch (err) {
                      setImportError(err instanceof Error ? err.message : 'Invalid CSV.');
                    }
                  }
                  e.target.value = '';
                }}
              />
            </div>
          </div>
          {rows.length > 0 && (
            <div className="import-preview">
              <strong>{rows.length} tasks ready to import</strong>
              <ul>
                {rows.slice(0, 5).map((r, i) => (
                  <li key={i}>{r.title}</li>
                ))}
              </ul>
              {rows.length > 5 && <span>And {rows.length - 5} more</span>}
            </div>
          )}
          {business.attempt && (
            <p role="alert" className="notice notice-warning import-attempt">
              The previous import may already exist. Retry its original frozen rows; choosing
              another CSV will not replace this attempt.
            </p>
          )}
          <ExecutionRecovery
            action={{
              attempt: business.attempt,
              busy: importBusy,
              abandon: () => {
                if (!importPending.current) {
                  clearAttemptScope(business.scope);
                  setImportError('');
                  setRows([]);
                }
              },
            }}
          />
          <div className="form-actions">
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              onClick={() => setImportOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="default"
              size="workspace"
              className="button button-primary"
              disabled={(!rows.length && !business.attempt) || store.saving || importBusy}
              onClick={async () => {
                if (importPending.current) return;
                importPending.current = true;
                setImportBusy(true);
                setImportError('');
                try {
                  const attempt = beginAttempt(
                    business.scope,
                    business.attempt?.payload ?? { rows },
                    businessKey(),
                    { path: '/tasks/import', method: 'POST' },
                  );
                  if (attempt.state !== 'committed')
                    await store.mutate(
                      '/tasks/import',
                      { ...attempt.payload, retryKey: attempt.retryKey },
                      'POST',
                      (result) =>
                        markAttemptCommitted(business.scope, attempt.retryKey, {
                          ids: result.ids ?? [],
                        }),
                    );
                  retireAttempt(business.scope, attempt.retryKey);
                  setImportOpen(false);
                } catch (e) {
                  if (e instanceof ApiError && [401, 403, 404].includes(e.status))
                    clearAttemptScope(business.scope);
                  setImportError(e instanceof Error ? e.message : 'Import failed.');
                } finally {
                  importPending.current = false;
                  setImportBusy(false);
                }
              }}
            >
              <Plus size={15} />
              Import {rows.length || ''} tasks
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
