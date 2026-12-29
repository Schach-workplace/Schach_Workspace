import '../styles/task-planning.css';
import { Input } from '@/components/ui/input';
import { CalendarDays, Link2, Repeat2, Users, X } from 'lucide-react';
import { effortSplit } from '../../../shared/taskValidation';
import { repeatDates } from '../../../shared/taskRecurrence';
import { taskCollaborators } from '../../../shared/taskCollaborators';
import type { Recurrence, Task, WorkspaceData } from '../types';
import { Avatar, dateLabel, Field, personName, StatusBadge } from './UI';
import { WorkspaceSelect, SelectOption } from './ui/workspace-select';

type Planning = Pick<
  Task,
  | 'ownerId'
  | 'dependencies'
  | 'parentId'
  | 'collaborators'
  | 'recurrence'
  | 'dueDate'
  | 'deadlineMode'
  | 'startDate'
> & { estimatedHours?: number | string; allocations?: Record<string, string> };

type Props = {
  data: WorkspaceData;
  draft: Planning;
  taskId?: string;
  structural: boolean;
  onChange: (patch: Partial<Planning>) => void;
};

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function TaskPlanningFields({ data, draft, taskId, structural, onChange }: Props) {
  const tasks = data.tasks.filter((t) => t.id !== taskId);
  const people = taskCollaborators(data);
  const departments = data.taskAssignments?.departments ?? data.departments;
  const split = effortSplit(draft.estimatedHours ?? '', draft.ownerId, draft.collaborators, draft.allocations);
  const repeating = draft.recurrence !== 'none';
  const timed = draft.deadlineMode === 'timed';
  const dates = repeatDates(draft.dueDate, draft.recurrence);
  const remove = (field: 'dependencies' | 'collaborators', id: string) =>
    onChange({ [field]: draft[field].filter((value) => value !== id) });

  return (
    <div className="task-planning">
      <section aria-label="Related tasks">
        <h3>
          <Link2 size={18} aria-hidden />
          Related tasks
        </h3>
        <Field label="Depends on">
          <WorkspaceSelect
            disabled={!structural}
            value=""
            placeholder="Search by task name or ID"
            searchPlaceholder="Search by task name or ID"
            onValueChange={(id) => onChange({ dependencies: [...draft.dependencies, id] })}
          >
            {tasks
              .filter((t) => !draft.dependencies.includes(t.id))
              .map((t) => (
                <SelectOption key={t.id} value={t.id}>
                  {t.code} · {t.title}
                </SelectOption>
              ))}
          </WorkspaceSelect>
        </Field>
        {draft.dependencies.map((id) => {
          const linked = tasks.find((t) => t.id === id);
          const title = linked ? linked.code + ' ' + linked.title : 'Unavailable task';
          return (
            <div className="task-link-row" key={id}>
              <div>
                <strong>{title}</strong>
                {linked && (
                  <small>
                    {personName(data, linked.ownerId)} ·{' '}
                    {linked.dueDate ? 'Due ' + dateLabel(linked.dueDate) : 'No deadline'}
                  </small>
                )}
              </div>
              {linked && <StatusBadge status={linked.status} />}
              <button
                type="button"
                disabled={!structural}
                aria-label={'Remove dependency ' + title}
                onClick={() => remove('dependencies', id)}
              >
                <X size={17} />
              </button>
            </div>
          );
        })}
        <p>Complete these tasks before this one can be approved.</p>
        <Field label="Parent task">
          <WorkspaceSelect
            disabled={!structural}
            value={draft.parentId}
            onValueChange={(parentId) => onChange({ parentId })}
            searchPlaceholder="Search for a parent task"
          >
            <SelectOption value="">No parent task</SelectOption>
            {tasks.map((t) => (
              <SelectOption key={t.id} value={t.id}>
                {t.code} · {t.title}
              </SelectOption>
            ))}
          </WorkspaceSelect>
        </Field>
        <p>The larger task this work belongs to.</p>
      </section>
      <section aria-label="Collaborators">
        <h3>
          <Users size={18} aria-hidden />
          Collaborators
        </h3>
        <Field label="Who will help the owner?">
          <WorkspaceSelect
            value=""
            placeholder="Search by name or department"
            searchPlaceholder="Search by name or department"
            onValueChange={(id) => onChange({ collaborators: [...draft.collaborators, id] })}
          >
            {people
              .filter((p) => !draft.collaborators.includes(p.id))
              .map((p) => (
                <SelectOption key={p.id} value={p.id}>
                  {p.name} ·{' '}
                  {departments.find((d) => d.id === p.departmentId)?.name ?? 'No department'}
                </SelectOption>
              ))}
          </WorkspaceSelect>
        </Field>
        {!!draft.collaborators.length && (
          <div className="task-helpers">
            {draft.collaborators.map((id) => {
              const person =
                people.find((p) => p.id === id) ?? data.people.find((p) => p.id === id);
              const name = person?.name || 'Unavailable person';
              return (
                <button
                  type="button"
                  key={id}
                  aria-label={'Remove collaborator ' + name}
                  onClick={() => remove('collaborators', id)}
                >
                  <Avatar name={name} size="xs" />
                  <span>{name}</span>
                  <X size={16} />
                </button>
              );
            })}
          </div>
        )}
        {split.ids.length > 0 && (
          <fieldset>
            <legend>Share estimated hours</legend>
            <p>{split.error || (draft.estimatedHours === '' || !Number.isFinite(split.ownerHours) ? 'Enter the total effort first.' : `Owner receives the remaining ${split.ownerHours} h.`)}</p>
            {split.ids.map(id => (
              <Field key={id} label={(people.find(p => p.id === id)?.name || personName(data,id)) + ' (hours)'}>
                <Input inputMode="decimal" placeholder="0" value={draft.allocations?.[id] ?? ''}
                  onChange={e => onChange({allocations: {...draft.allocations, [id]:e.target.value}})} />
              </Field>
            ))}
          </fieldset>
        )}
      </section>
      <section aria-label="Repeat schedule">
        <h3>
          <Repeat2 size={18} aria-hidden />
          Repeat this task
          <button
            type="button"
            className="task-repeat-switch"
            aria-label="Repeat this task"
            role="switch"
            aria-checked={repeating}
            disabled={!structural || (timed && !repeating)}
            onClick={() => onChange({ recurrence: repeating ? 'none' : 'weekly' })}
          >
            <span />
          </button>
        </h3>
        {timed && <p>Choose an all-day deadline to repeat this task.</p>}
        {repeating && (
          <>
            <div className="form-grid">
              <Field label="Repeat">
                <WorkspaceSelect
                  disabled={!structural || timed}
                  value={draft.recurrence}
                  onValueChange={(recurrence) => onChange({ recurrence: recurrence as Recurrence })}
                >
                  <SelectOption value="daily">Every day</SelectOption>
                  <SelectOption value="weekly">Every week</SelectOption>
                  <SelectOption value="monthly">Every month</SelectOption>
                </WorkspaceSelect>
              </Field>
              <Field label="First deadline">
                <input
                  type="date"
                  min={draft.startDate || undefined}
                  required
                  disabled={!structural || timed}
                  value={draft.dueDate}
                  onChange={(e) => onChange({ dueDate: e.target.value })}
                />
              </Field>
            </div>
            {draft.recurrence === 'weekly' && dates.length > 0 && (
              <div className="task-weekdays" aria-label="Repeat on" role="group">
                {weekdays.map((day, index) => {
                  const first = new Date(draft.dueDate + 'T00:00:00Z');
                  const delta = (index + 8 - first.getUTCDay()) % 7;
                  first.setUTCDate(first.getUTCDate() + delta);
                  return (
                    <button
                      type="button"
                      key={day}
                      disabled={!structural || timed}
                      aria-pressed={delta === 0}
                      onClick={() => onChange({ dueDate: first.toISOString().slice(0, 10) })}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            )}
            <p role="status">
              <CalendarDays size={16} aria-hidden />
              {dates.length
                ? 'Next deadlines: ' +
                  dates
                    .map((date) =>
                      dateLabel(date, { day: 'numeric', month: 'short', year: 'numeric' }),
                    )
                    .join(' · ')
                : 'Choose a deadline to preview the schedule.'}
            </p>
            <p>
              After completion, the next task is created automatically. Turn off repeat to stop.
            </p>
          </>
        )}
      </section>
    </div>
  );
}
