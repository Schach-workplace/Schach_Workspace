import { Button } from '@/components/ui/button';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import CalendarExportButton from '../components/CalendarExport';
import { useExecutionRead } from '../data/execution';
import type { CalendarTask, CalendarView } from '../data/planning';
import { useExecutionInput } from '../data/executionInput';
import PlanningView from '../components/PlanningView';
import { localDeadline } from '../data/deadlines';
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clock3,
  Filter,
  UsersRound,
} from 'lucide-react';
import { useWorkspace } from '../store';
import { CompanyCallRecordings } from '../communication/CallRecordings';
import { MeetingJoinDialog } from '../communication/MeetingJoinDialog';
import { timeZoneLabel } from '../communication/meetingForm';
import type { MeetingOccurrence } from '../../../shared/communication/meetings';
import type { Task } from '../types';
import {
  addDays,
  Avatar,
  cx,
  dateLabel,
  departmentName,
  EmptyState,
  isOpen,
  isOverdue,
  Modal,
  personName,
  ProgressBar,
  StatusBadge,
  today,
} from '../components/UI';
import { TaskTable } from './Tasks';
import {
  MeetingAgenda,
  ScheduleMeetingDialog,
  meetingsByDay,
  useMeetingCalendar,
  viewerTimeZone,
} from '../communication/MeetingScheduler';
import '../styles/calendar.css';

function weekStart(date: string) {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return addDays(date, -(day === 0 ? 6 : day - 1));
}
function scheduled(task: Task, from: string, to: string) {
  if (!isOpen(task)) return false;
  const start = task.startDate || task.dueDate;
  const end = task.dueDate || task.startDate;
  return !!start && start <= to && end >= from;
}
function calendarTaskDate(t: CalendarTask, zone: string) {
  if (t.deadlineMode === 'timed') {
    if (!t.dueAt || !Number.isFinite(Date.parse(t.dueAt))) return '';
    return localDeadline(t.dueAt, zone).slice(0, 10);
  }
  return t.dueDate;
}
export function CalendarPage({ onTask }: { onTask: (id: string) => void }) {
  const { data: workspace, mode, companyId, session } = useWorkspace();
  const data = workspace!;
  const date = today(data.company.timezone);
  const [anchor, setAnchor] = useExecutionInput('$calendar', 'anchor', date);
  const [selected, setSelected] = useExecutionInput('$calendar', 'selected', date);
  const [view, setView] = useExecutionInput('$calendar', 'view', 'month');
  const [department, setDepartment] = useState('');
  const [owner, setOwner] = useState('');
  const [openOnly, setOpenOnly] = useState(true);
  const agendaHeading = useRef<HTMLHeadingElement>(null);
  const firstMonth = anchor.slice(0, 7) + '-01';
  const first = view === 'week' ? weekStart(anchor) : weekStart(firstMonth);
  const days = Array.from({ length: view === 'week' ? 7 : 42 }, (_, i) => addDays(first, i));
  const calendarQuery = new URLSearchParams({
    from: first,
    to: days[days.length - 1],
    departmentId: department,
    ownerId: owner,
    openOnly: String(openOnly),
  });
  const agenda = useExecutionRead<CalendarView>(
    '/planning/calendar?' + calendarQuery,
    mode !== 'demo',
    undefined,
    { keepVisibleDuringRefresh: true },
  );
  const demo = mode === 'demo';
  // T036: meetings in the viewer's own zone (an attendee abroad sees local times).
  const meetingZone = viewerTimeZone(data.company.timezone);
  const userId = session?.user.id ?? '';
  const meetings = useMeetingCalendar(companyId ?? '', first, days[days.length - 1], meetingZone, !demo && !!companyId, userId);
  const meetingDays = meetingsByDay(meetings.calendar, meetingZone);
  const [scheduling, setScheduling] = useState(false);
  const [instantMeeting, setInstantMeeting] = useState<MeetingOccurrence | null>(null);
  const complete = demo || (agenda.ready && agenda.data?.complete === true);
  const tasks: CalendarTask[] = demo
    ? data.tasks.filter(
        (t) =>
          (!openOnly || isOpen(t)) &&
          (!department || t.departmentId === department) &&
          (!owner || t.ownerId === owner),
      )
    : complete
      ? agenda.data!.tasks
      : [];
  const calendarZone = !demo && complete ? agenda.data!.timezone : data.company.timezone;
  const taskDate = (task: CalendarTask) =>
    demo ? calendarTaskDate(task, calendarZone) : task.dueDate;
  const selectedTasks = tasks.filter((t) => taskDate(t) === selected);
  const selectedMeetings = meetingDays.get(selected) ?? [];
  const visibleTaskCount = view === 'week' ? 8 : 2;
  const visibleMeetingCount = view === 'week' ? 8 : 4;
  function showAgenda(day: string) {
    flushSync(() => setSelected(day));
    agendaHeading.current?.focus({ preventScroll: true });
    agendaHeading.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }
  function change(direction: number) {
    if (view === 'week') {
      const next = addDays(anchor, 7 * direction);
      setAnchor(next);
      setSelected(next);
    } else {
      const d = new Date(`${firstMonth}T12:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() + direction);
      const next = d.toISOString().slice(0, 10);
      setAnchor(next);
      setSelected(next);
    }
  }
  return (
    <div className="page-content calendar-page">
      <div className="calendar-toolbar">
        <div className="calendar-month">
          <Button
            className="icon-button bordered"
            aria-label="Previous period"
            onClick={() => change(-1)}
          >
            <ChevronLeft size={17} />
          </Button>
          <h2>
            {view === 'week'
              ? `${dateLabel(days[0])} – ${dateLabel(days[6])}`
              : dateLabel(anchor, { month: 'long', year: 'numeric' })}
          </h2>
          <Button
            className="icon-button bordered"
            aria-label="Next period"
            onClick={() => change(1)}
          >
            <ChevronRight size={17} />
          </Button>
          <Button
            variant="secondary"
            size="workspace"
            className="button button-secondary"
            onClick={() => {
              setAnchor(date);
              setSelected(date);
            }}
          >
            Today
          </Button>
        </div>
        <div className="segmented" role="group" aria-label="Calendar view">
          <Button
            aria-pressed={view === 'month'}
            className={view === 'month' ? 'active' : ''}
            onClick={() => {
              setView('month');
              setSelected(anchor);
            }}
          >
            Month
          </Button>
          <Button
            aria-pressed={view === 'week'}
            className={view === 'week' ? 'active' : ''}
            onClick={() => {
              setView('week');
              setSelected(anchor);
            }}
          >
            Week
          </Button>
        </div>
      </div>
      <div className="calendar-filters">
        <WorkspaceSelect
          aria-label="Calendar department"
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
          aria-label="Calendar owner"
          value={owner}
          onValueChange={(selectedValue) => setOwner(selectedValue)}
        >
          <SelectOption value="">All owners</SelectOption>
          {data.people.map((p) => (
            <SelectOption key={p.id} value={p.id}>
              {p.name}
            </SelectOption>
          ))}
        </WorkspaceSelect>
        <Label className="check-field">
          <Input
            type="checkbox"
            checked={openOnly}
            onChange={(e) => setOpenOnly(e.target.checked)}
          />
          Open work only
        </Label>
        <span className="timezone-note">Deadlines in {timeZoneLabel(calendarZone)}</span>
        {!demo && (
          <>
            <span className="timezone-note">Meetings in {timeZoneLabel(meetingZone)}</span>
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              onClick={() => setScheduling(true)}
            >
              New meeting
            </Button>
          </>
        )}
        <CalendarExportButton
          path={'/planning/calendar?' + calendarQuery}
          from={first}
          to={days[days.length - 1]}
        />
      </div>
      {demo && (
        <p className="notice calendar-note">
          Demo calendar shows the finite local sample; it is not a complete server calendar.
        </p>
      )}
      {!complete && (
        <p className="notice calendar-note" role="status">
          {agenda.error?.message ?? 'Checking the complete currently authorized calendar range…'}
        </p>
      )}
      <div className={cx('calendar-grid', view === 'week' && 'calendar-week')}>
        <div className="calendar-weekdays">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => (
            <span key={day}>{day}</span>
          ))}
        </div>
        <div className="calendar-days">
          {days.map((day) => {
            const work = tasks.filter((t) => taskDate(t) === day);
            const appointments = meetingDays.get(day) ?? [];
            const moreMeetings = Math.max(0, appointments.length - visibleMeetingCount);
            const moreTasks = Math.max(0, work.length - visibleTaskCount);
            const itemCount = appointments.length + work.length;
            const dayLabel = [
              dateLabel(day, { weekday: 'long', day: 'numeric', month: 'long' }),
              complete ? `${work.length} tasks` : 'checking current calendar',
              appointments.length > 0 && `${appointments.length} ${appointments.length === 1 ? 'meeting' : 'meetings'}`,
            ].filter(Boolean).join(', ');
            return (
              <div
                className={cx(
                  'calendar-day',
                  day.slice(0, 7) !== anchor.slice(0, 7) && view === 'month' && 'outside',
                  day === selected && 'selected',
                  day === date && 'is-today',
                )}
                key={day}
              >
                <Button
                  className="calendar-day-number"
                  aria-label={dayLabel}
                  aria-controls="calendar-day-agenda"
                  onClick={() => showAgenda(day)}
                >
                  {Number(day.slice(-2))}
                  {itemCount > 0 && <span className="mobile-task-count" aria-hidden="true">{itemCount}</span>}
                </Button>
                <div className="calendar-day-tasks">
                  {appointments.slice(0, visibleMeetingCount).map((o) => (
                    <Button
                      className={cx('calendar-task', 'calendar-meeting', o.state === 'cancelled' && 'cancelled')}
                      key={o.id}
                      aria-controls="calendar-day-agenda"
                      onClick={() => showAgenda(day)}
                      title={o.title}
                    >
                      <span />
                      {(o.viewerLocalStart ?? '').slice(11)} {o.title}
                    </Button>
                  ))}
                  {work.slice(0, visibleTaskCount).map((t) => (
                    <Button
                      className={cx(
                        'calendar-task',
                        isOverdue(t, date) && 'late',
                        t.status === 'done' && 'accepted',
                      )}
                      key={t.id}
                      onClick={() => onTask(t.id)}
                      title={t.title}
                    >
                      <span />
                      {t.title}
                    </Button>
                  ))}
                  {moreTasks + moreMeetings > 0 && (
                    <Button
                      className="calendar-more"
                      aria-controls="calendar-day-agenda"
                      onClick={() => showAgenda(day)}
                    >
                      +{moreTasks + moreMeetings} more{!moreTasks && ` ${moreMeetings === 1 ? 'meeting' : 'meetings'}`}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="section-header calendar-agenda-heading">
        <div>
          <h2 id="calendar-day-agenda" ref={agendaHeading} tabIndex={-1}>
            {dateLabel(selected, { weekday: 'long', day: 'numeric', month: 'long' })}
          </h2>
          <p>
            {selectedMeetings.length > 0 &&
              `${selectedMeetings.length} ${selectedMeetings.length === 1 ? 'meeting' : 'meetings'} · `}
            {complete
              ? `${selectedTasks.length} deadlines on this day`
              : 'Current day count unavailable while the complete range is checked.'}
          </p>
        </div>
        <CalendarDays size={18} />
      </div>
      {!demo && (
        <Card as="section" className="panel calendar-meetings" aria-labelledby="calendar-meetings-heading">
          <h3 id="calendar-meetings-heading" className="calendar-meetings-heading">Meetings</h3>
          {meetings.error && (
            <div className="notice" role="status">
              {meetings.error}
              <Button className="button button-secondary" onClick={() => void meetings.reload()}>Retry meetings</Button>
            </div>
          )}
          {meetings.calendar && (
            <MeetingAgenda
              company={companyId ?? ''}
              zone={meetingZone}
              occurrences={selectedMeetings}
              names={(id) => personName(data, id)}
              onChanged={() => void meetings.reload()}
              userId={userId}
              people={data.people}
            />
          )}
        </Card>
      )}
      {!demo && !!companyId && ['founder', 'ceo', 'admin'].includes(workspace?.me?.role ?? '') && (
        <CompanyCallRecordings company={companyId} people={data.people} />
      )}
      {!demo && scheduling && (
        <ScheduleMeetingDialog
          company={companyId ?? ''}
          userId={userId}
          people={data.people}
          zone={meetingZone}
          date={selected}
          capacity={meetings.calendar?.capacity}
          onClose={() => setScheduling(false)}
          onScheduled={(meeting) => {
            void meetings.reload();
            if (meeting.kind === 'instant' && meeting.occurrences[0]) {
              setInstantMeeting({ ...meeting.occurrences[0], title: meeting.title });
            }
          }}
        />
      )}
      {!demo && instantMeeting && (
        <MeetingJoinDialog company={companyId ?? ''} userId={userId} meetingId={instantMeeting.meetingId}
          occurrenceId={instantMeeting.id} conversationId={instantMeeting.conversationId}
          roomKind={instantMeeting.callKind} title={instantMeeting.title ?? 'Meeting'} onClose={() => setInstantMeeting(null)} />
      )}
      <Card className="panel">
        {complete && (
          <TaskTable
            tasks={selectedTasks}
            data={data}
            onTask={onTask}
            compact
            paginationKey={JSON.stringify([companyId, userId, data.readBasis, selected, department, owner, openOnly])}
          />
        )}
        {!complete && agenda.error && (
          <Button
            className="button button-secondary calendar-retry"
            onClick={() => void agenda.retry()}
          >
            Retry current calendar range
          </Button>
        )}
      </Card>
      <PlanningView key={first} from={first} to={days[days.length - 1]} onTask={onTask} compact />
    </div>
  );
}

export function WorkloadPage({ onTask }: { onTask: (id: string) => void }) {
  return <PlanningView onTask={onTask} />;
}
