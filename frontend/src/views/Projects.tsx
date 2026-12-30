import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { useExecutionRead, type ProjectDetail } from '../data/execution';
import ProjectMilestones from '../components/ProjectMilestones';
import ScheduleReview from '../components/ScheduleReview';
import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  CalendarDays,
  Layers3,
  LoaderCircle,
  Pencil,
  Plus,
  Search,
} from 'lucide-react';
import { useWorkspace } from '../store';
import type { Project } from '../types';
import EntityForm from '../components/EntityForm';
import {
  Avatar,
  canManage,
  dateLabel,
  departmentName,
  EmptyState,
  isOpen,
  isOverdue,
  percent,
  personName,
  ProgressBar,
  today,
} from '../components/UI';
import { TaskTable } from './Tasks';
import '../styles/work.css';

export default function Projects({
  selectedId,
  onSelect,
  onTask,
}: {
  selectedId: string;
  onSelect: (id: string) => void;
  onTask: (id: string, projectId?: string) => void;
}) {
  const { data: workspace } = useWorkspace();
  const data = workspace!;
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('');
  const [status, setStatus] = useState('');
  const [editing, setEditing] = useState<Project | 'new' | null>(null);
  const date = today(data.company.timezone);
  const current = useExecutionRead<ProjectDetail>(`/projects/${selectedId}`, !!selectedId);
  const project = selectedId ? current.data?.project : undefined;
  const projectTeam =
    project?.memberIds?.flatMap((id) => {
      const member = data.people.find((person) => person.id === id && person.active);
      return member ? [member.name] : [];
    }) ?? [];
  const [schedule, setSchedule] = useState(false);
  const shown = data.projects.filter(
    (p) =>
      p.name.toLowerCase().includes(search.toLowerCase()) &&
      (!department || p.departmentId === department) &&
      (!status || p.status === status),
  );
  const tasks = project ? data.tasks.filter((t) => t.projectId === project.id) : [];
  const taskProgress = percent(
    current.data?.summary.accepted ?? 0,
    current.data?.summary.total ?? 0,
  );
  if (selectedId && !project)
    return (
      <div className="page-content">
        <Button className="back-button" onClick={() => onSelect('')}>
          <ArrowLeft size={15} />
          All projects
        </Button>
        <Card as="section" className="panel wk-access-panel">
          <div className="section-header wk-access">
            <p
              role={current.error ? 'alert' : 'status'}
              className={current.error ? 'inline-error' : 'wk-status'}
            >
              {!current.error && <LoaderCircle size={14} className="spin" />}
              {current.error?.message || 'Checking current project access…'}
            </p>
            <Button
              className="button button-secondary button-small"
              onClick={() => void current.retry()}
            >
              Retry project
            </Button>
          </div>
        </Card>
      </div>
    );
  return (
    <div className="page-content">
      {project ? (
        <>
          <Button className="back-button" onClick={() => onSelect('')}>
            <ArrowLeft size={15} />
            All projects
          </Button>
          <section className="project-detail-banner">
            <div className="project-detail-heading">
              <span
                className="project-large-icon"
                style={{ background: `${project.color}15`, color: project.color }}
              >
                <Layers3 size={27} />
              </span>
              <div>
                <span className="eyebrow">{departmentName(data, project.departmentId)}</span>
                <h2>{project.name}</h2>
                <p>{project.description || 'No project description yet.'}</p>
              </div>
              {current.data?.canEdit && (
                <Button
                  variant="secondary"
                  size="workspace"
                  className="button button-secondary"
                  onClick={() => setEditing(project)}
                >
                  <Pencil size={14} />
                  Edit
                </Button>
              )}
            </div>
            <div className="project-detail-meta">
              <span>
                <Avatar person={data.people.find((p) => p.id === project.ownerId)} size="xs" />
                {personName(data, project.ownerId)}
              </span>
              <span>
                <CalendarDays size={14} />
                Target {dateLabel(project.dueDate)}
              </span>
              <Badge
                className={`pill ${project.status === 'active' ? 'pill-green' : 'pill-slate'}`}
              >
                {project.status.replace('_', ' ')}
              </Badge>
            </div>
            {projectTeam.length > 0 && (
              <div className="project-detail-meta">
                <strong>Project team</strong>
                <span>{projectTeam.join(', ')}</span>
              </div>
            )}
            <div className="project-stats">
              <div>
                <b>{current.data?.summary.total}</b>
                <span>Authorized tasks</span>
              </div>
              <div>
                <b>{current.data?.summary.accepted}</b>
                <span>Accepted</span>
              </div>
              <div>
                <b className="text-danger">{tasks.filter((t) => isOverdue(t, date)).length}</b>
                <span>Overdue</span>
              </div>
              <div>
                <b>{tasks.filter((t) => t.status === 'blocked').length}</b>
                <span>Blocked</span>
              </div>
              <div className="project-overall-progress">
                <span>{taskProgress}% of authorized tasks accepted</span>
                <ProgressBar value={taskProgress} color="green" />
              </div>
            </div>
          </section>
          <ProjectMilestones
            project={current.data!.project}
            canEdit={current.data!.canEdit}
            onTask={onTask}
          />
          <div className="section-header wk-work-header">
            <div>
              <h2>Project work</h2>
              <p>Every commitment, owner and next step.</p>
            </div>
            <div className="toolbar-actions">
              <Button
                variant="secondary"
                size="workspace"
                className="button button-secondary"
                aria-expanded={schedule}
                onClick={() => setSchedule(true)}
              >
                <CalendarClock size={15} />
                Review project task schedule
              </Button>
              {data.me.role !== 'viewer' && (
                <Button
                  variant="default"
                  size="workspace"
                  className="button button-primary"
                  onClick={() => onTask('new', project.id)}
                >
                  <Plus size={15} />
                  Add task
                </Button>
              )}
            </div>
          </div>
          {schedule && <ScheduleReview tasks={tasks} onDone={() => setSchedule(false)} />}
          <Card as="section" className="panel">
            <TaskTable data={data} tasks={tasks} onTask={onTask} paginationKey={current.data!.project.id} />
          </Card>
        </>
      ) : (
        <>
          <div className="task-toolbar">
            <div className="search-input">
              <Search size={16} />
              <Input
                aria-label="Search projects"
                placeholder="Find a project…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="toolbar-actions">
              <WorkspaceSelect
                aria-label="Filter projects by department"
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
                aria-label="Filter projects by status"
                value={status}
                onValueChange={(selectedValue) => setStatus(selectedValue)}
              >
                <SelectOption value="">All statuses</SelectOption>
                <SelectOption value="active">Active</SelectOption>
                <SelectOption value="on_hold">On hold</SelectOption>
                <SelectOption value="completed">Completed</SelectOption>
                <SelectOption value="archived">Archived</SelectOption>
              </WorkspaceSelect>
              {canManage(data) && (
                <Button
                  variant="default"
                  size="workspace"
                  className="button button-primary"
                  onClick={() => setEditing('new')}
                >
                  <Plus size={15} />
                  New project
                </Button>
              )}
            </div>
          </div>
          <div className="project-grid">
            {shown.map((p) => {
              const work = data.tasks.filter(
                (t) => t.projectId === p.id && t.status !== 'cancelled',
              );
              const completed = work.filter((t) => t.status === 'done').length;
              const overdue = work.filter((t) => isOverdue(t, date)).length;
              const blocked = work.filter((t) => t.status === 'blocked').length;
              const owners = [...new Set(work.map((t) => t.ownerId))];
              return (
                <Button className="project-card" key={p.id} onClick={() => onSelect(p.id)}>
                  <div className="project-card-top">
                    <span
                      className="project-large-icon"
                      style={{ background: `${p.color}15`, color: p.color }}
                    >
                      <Layers3 size={22} />
                    </span>
                    <Badge
                      className={`pill ${p.status === 'active' ? 'pill-green' : 'pill-slate'}`}
                    >
                      {p.status.replace('_', ' ')}
                    </Badge>
                    <ArrowUpRight size={17} />
                  </div>
                  <span className="eyebrow">{departmentName(data, p.departmentId)}</span>
                  <h2>{p.name}</h2>
                  <p>{p.description || 'A shared space for related work and clear outcomes.'}</p>
                  <div className="project-card-progress">
                    <span>
                      {completed}/{work.length} authorized tasks accepted
                    </span>
                    <strong>{percent(completed, work.length)}%</strong>
                  </div>
                  <ProgressBar
                    value={percent(completed, work.length)}
                    color={overdue || blocked ? 'orange' : 'green'}
                  />
                  <div className="project-card-health">
                    <span className={overdue || blocked ? 'health-at-risk' : 'health-good'}>
                      {overdue || blocked
                        ? `${overdue} overdue · ${blocked} blocked`
                        : 'No overdue or blocked work'}
                    </span>
                  </div>
                  <div className="project-card-footer">
                    <div className="avatar-stack">
                      {owners.slice(0, 3).map((id) => (
                        <Avatar person={data.people.find((v) => v.id === id)} size="xs" key={id} />
                      ))}
                      {owners.length > 3 && (
                        <span className="avatar-extra">+{owners.length - 3}</span>
                      )}
                    </div>
                    <span>
                      <CalendarDays size={13} />
                      {dateLabel(p.dueDate)}
                    </span>
                  </div>
                </Button>
              );
            })}
          </div>
          {shown.length === 0 && (
            <EmptyState
              icon={<Layers3 size={26} />}
              title="No projects to show"
              description={
                search || status || department
                  ? 'No projects match these filters.'
                  : canManage(data)
                    ? 'Create a project and connect the tasks that deliver an outcome.'
                    : 'Projects appear here when they belong to your department or include work you can access.'
              }
              action={
                canManage(data) ? (
                  <Button
                    variant="default"
                    size="workspace"
                    className="button button-primary"
                    onClick={() => setEditing('new')}
                  >
                    <Plus size={15} />
                    Create project
                  </Button>
                ) : undefined
              }
            />
          )}
        </>
      )}
      {editing && (
        <EntityForm
          kind="project"
          item={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
