import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import IntelligenceLauncher from './IntelligenceLauncher';
import { capacityBands, capacityIndex, capacityOptions, PEOPLE_PER_PAGE, type CapacityBand } from '../../../shared/planning/workloadPeople';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  CircleHelp,
  Gauge,
  Layers,
  ScanSearch,
  TriangleAlert,
} from 'lucide-react';
import { useWorkspace } from '../store';
import {
  usePlanningRead,
  type PlanningView as View,
  type PlanningDrill,
  type PlanningPerson,
  type PlanningTask,
  type PlanningWarning,
  type PlanningWeek,
} from '../data/planning';
import { useExecutionInput } from '../data/executionInput';
import type { ScheduleContext } from '../../../shared/business/types';
import type { Task } from '../types';
import ScheduleReview from './ScheduleReview';
import { addDays, today, cx, dateLabel, Modal } from './UI';
import '../styles/planning.css';

/** Presentation thresholds for utilization bars. They never change the server projection. */
const NEAR_CAPACITY = 85;
function level(u: number | null) {
  if (u === null) return 'na';
  if (u > 100) return 'over';
  if (u >= NEAR_CAPACITY) return 'near';
  return 'ok';
}
const hours = (n: number) => `${n} h`;
function weekLabel(from: string, to: string) {
  return `${dateLabel(from, { day: 'numeric', month: 'short' })} – ${dateLabel(to, { day: 'numeric', month: 'short' })}`;
}
const CATEGORY_LABEL: Record<PlanningDrill['category'], string> = {
  scheduled: 'Scheduled work',
  undated: 'Undated work',
  invalid: 'Work with invalid planning inputs',
  missing_estimate: 'Tasks without an estimate',
  zero_estimate: 'Work with a zero estimate recorded',
};

export default function PlanningView({
  onTask,
  from: initialFrom,
  to: initialTo,
  compact = false,
}: {
  onTask: (id: string) => void;
  from?: string;
  to?: string;
  /** Calendar placement: summary first, detail behind a disclosure, link to Workload. */
  compact?: boolean;
}) {
  const w = useWorkspace();
  const data = w.data!;
  const date = today(data.company.timezone);
  const start = initialFrom ?? addDays(date, -(new Date(date + 'T12:00Z').getUTCDay() + 6) % 7);
  const [period, setPeriod] = useExecutionInput('$planning', 'period', () => ({
    from: start,
    to: initialTo ?? addDays(start, 6),
    ownerId: '',
    departmentId: '',
  }));
  const [drill, setDrill] = useExecutionInput<PlanningDrill | undefined>(
    '$planning',
    'drill',
    undefined,
  );
  const [selected, setSelected] = useExecutionInput<string[]>('$planning', 'selected', []);
  const [review, setReview] = useExecutionInput('$planning', 'review', false);
  const [moreOpen, setMoreOpen] = useState(!compact);
  const coverageRef = useRef<HTMLElement>(null);
  const qs = new URLSearchParams(period).toString();
  const summary = usePlanningRead<View>('/planning/summary?' + qs, true, undefined, {
    keepVisibleDuringRefresh: true,
  });
  const view = summary.ready ? summary.data : undefined;
  const basis = view?.projectionBasis ?? '';
  const warnings = usePlanningRead<{ warnings: PlanningWarning[] }>(
    `/planning/warnings?${qs}&projectionBasis=${basis}`,
    !!view,
  );
  const tasks = usePlanningRead<{ tasks: PlanningTask[] }>(
    `/planning/tasks?${qs}&projectionBasis=${basis}&${new URLSearchParams(drill ?? {}).toString()}`,
    !!view && !!drill,
  );
  const seed = usePlanningRead<{ tasks: Task[]; context: ScheduleContext }>(
    `/planning/schedule-seed?${qs}&projectionBasis=${basis}&taskIds=${selected.join(',')}`,
    review && !!view && !!selected.length,
  );
  const change = (k: string, v: string) => {
    setPeriod((p) => ({ ...p, [k]: v }));
    setDrill(undefined);
    setSelected([]);
    setReview(false);
  };
  const inspect = (next: PlanningDrill) => {
    setDrill(next);
    setReview(false);
  };
  const closeDrill = () => {
    setDrill(undefined);
    setReview(false);
  };
  // A schedule preview/confirmation in flight keeps the modal (and its focus
  // trap) open: dismissing it would hide the outcome of that submission.
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const dismissDrill = () => {
    if (!scheduleBusy) closeDrill();
  };
  const warningList = warnings.ready ? (warnings.data?.warnings ?? []) : [];
  const cov = view?.coverage;
  const gaps = cov
    ? cov.undated +
      cov.invalidInterval +
      (cov.missingEstimate ?? 0) +
      cov.missingOwner +
      cov.invalidNumeric
    : 0;
  const peak = view ? peakOf(view.weeks) : undefined;
  const drillTitle = drill ? describeDrill(drill, data.people) : '';
  const detail = view && cov && (
    <>
      <CapacityMatrix key={qs} directory={data.people} departments={data.departments} weeks={view.weeks} onInspect={inspect} />
      <div className="planning-lower">
        <Card as="section" className="panel planning-coverage" ref={coverageRef}>
          <div className="section-header">
            <div>
              <h3>Coverage gaps</h3>
              <p>Visible work with incomplete planning inputs.</p>
            </div>
          </div>
          <CoverageRow label="Undated" count={cov.undated} drill="undated" onInspect={inspect} />
          <CoverageRow
            label="Invalid intervals"
            count={cov.invalidInterval}
            drill="invalid"
            onInspect={inspect}
          />
          <CoverageRow label="Invalid effort inputs" count={cov.invalidNumeric} />
          <CoverageRow
            label="Missing estimates" hint="Add hours to plan this work" count={cov.missingEstimate ?? 0} drill="missing_estimate" onInspect={inspect} />
          <CoverageRow label="Zero estimates recorded"
            hint="Explicitly set to zero"
            count={cov.recordedZeroEstimate}
            drill="zero_estimate"
            onInspect={inspect}
          />
          <CoverageRow label="Missing owners" count={cov.missingOwner} />
        </Card>
        <Advisories
          ready={warnings.ready}
          error={warnings.error?.message}
          warnings={warningList}
          onInspect={inspect}
        />
      </div>
    </>
  );
  return (
    <section className={cx('page-content planning-view', compact && 'planning-compact')}>
      <header className="planning-head">
        <div>
          <h2>Planning authorized work</h2>
          <p>
            Remaining estimates of authorized work against recorded weekly capacity. Capacity is not
            attendance or free time.
          </p>
        </div>
        <div className="planning-head-actions">
          {compact && (
            <a className="button button-secondary" href="#workload">
              Open Workload <ArrowUpRight size={14} aria-hidden />
            </a>
          )}
          <IntelligenceLauncher
            label="Explain selected planning facts"
            operation="report_explanation"
            choices={
              view
                ? [
                    {
                      label: 'Current capacity projection',
                      source: {
                        kind: 'planning_projection',
                        id: view.projectionBasis,
                        selectedFieldSet: 'capacity',
                        filters: { ...period, projectId: '' },
                      },
                    },
                  ]
                : []
            }
          />
        </div>
      </header>
      {w.mode === 'demo' ? (
        <p className="notice planning-notice">
          Current planning projections and schedule suggestions require a connected company server.
        </p>
      ) : (
        <>
          <Card
            as="section"
            className="report-controls panel planning-controls"
            aria-label="Planning filters"
          >
            <div className="report-dates">
              <Label>
                From
                <Input
                  type="date"
                  aria-label="Planning from"
                  value={period.from}
                  onChange={(e) => change('from', e.target.value)}
                />
              </Label>
              <span aria-hidden>—</span>
              <Label>
                Through
                <Input
                  type="date"
                  aria-label="Planning to"
                  value={period.to}
                  onChange={(e) => change('to', e.target.value)}
                />
              </Label>
            </div>
            <div className="report-filter-row">
              <WorkspaceSelect
                aria-label="Planning owner"
                value={period.ownerId}
                onValueChange={(selectedValue) => change('ownerId', selectedValue)}
              >
                <SelectOption value="">All people</SelectOption>
                {data.people
                  .filter((p) => p.active)
                  .map((p) => (
                    <SelectOption key={p.id} value={p.id}>
                      {p.name}
                    </SelectOption>
                  ))}
              </WorkspaceSelect>
              <WorkspaceSelect
                aria-label="Planning department"
                value={period.departmentId}
                onValueChange={(selectedValue) => change('departmentId', selectedValue)}
              >
                <SelectOption value="">All departments</SelectOption>
                {data.departments.map((d) => (
                  <SelectOption key={d.id} value={d.id}>
                    {d.name}
                  </SelectOption>
                ))}
              </WorkspaceSelect>
            </div>
          </Card>
          {!view || !cov ? (
            <p className="panel planning-status" role="status">
              {summary.error?.message ?? 'Checking current planning sources…'}
            </p>
          ) : (
            <>
              <div className="metric-grid planning-metrics">
                <Metric
                  label="Unique selected effort"
                  value={hours(cov.uniqueSelectedRemainingHours)}
                  note="Each visible task counted once"
                  icon={<Layers size={16} />}
                />
                <Metric
                  label="Planned in range"
                  value={hours(cov.weeklyExposureHours)}
                  note="Hours allocated to the selected dates"
                  icon={<Gauge size={16} />}
                />
                <Metric
                  label="Peak utilization"
                  value={peak ? `${peak.person.utilization}%` : '—'}
                  note={
                    peak
                      ? `${peak.person.name} · ${weekLabel(peak.week.from, peak.week.to)}`
                      : 'No positive recorded capacity'
                  }
                  danger={!!peak && level(peak.person.utilization) === 'over'}
                  icon={<TriangleAlert size={16} />}
                />
                <Button
                  type="button"
                  className={cx('metric-card planning-metric-button', gaps > 0 && 'metric-danger')}
                  onClick={() => {
                    setMoreOpen(true);
                    requestAnimationFrame(() =>
                      coverageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
                    );
                  }}
                >
                  <span className="metric-card-label">
                    Coverage gaps <ScanSearch size={16} aria-hidden />
                  </span>
                  <span className="metric-value">{gaps}</span>
                  <p>Undated, invalid, unestimated or unowned</p>
                </Button>
              </div>
              {compact ? (
                <Collapsible className="planning-more" open={moreOpen} onOpenChange={setMoreOpen}>
                  <CollapsibleTrigger>
                    <span>
                      Capacity by person, coverage gaps and advisories
                      {warningList.length > 0 && (
                        <span className="count-badge planning-count">{warningList.length}</span>
                      )}
                    </span>
                    <ChevronDown size={16} aria-hidden className="planning-chevron" />
                  </CollapsibleTrigger>
                  <CollapsibleContent forceMount>
                    <div className="planning-more-body">{detail}</div>
                  </CollapsibleContent>
                </Collapsible>
              ) : (
                detail
              )}
              <Collapsible className="planning-method">
                <CollapsibleTrigger>
                  <CircleHelp size={15} aria-hidden /> How this is calculated
                </CollapsibleTrigger>
                <CollapsibleContent forceMount>
                  <div>
                    <p>{view.methodDescription}</p>
                    <ul>
                      <li>
                        Remaining effort is the estimate reduced by task progress. Logged time is tracked separately.
                        Workload spreads each person's share across remaining weekdays. The owner gets
                        any unassigned hours. Weekend-only work counts on its deadline.
                      </li>
                      <li>
                        Partial selected weeks are measured against the whole recorded weekly
                        capacity.
                      </li>
                      <li>
                        Bars mark {NEAR_CAPACITY}% and above as near capacity and above 100% as over
                        capacity. A zero recorded capacity leaves utilization unavailable.
                      </li>
                      <li>Capacity is not attendance or free time.</li>
                      <li>
                        Overlap advisories do not prove simultaneous bookings or daily availability.
                      </li>
                    </ul>
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </>
          )}
          {view && drill && (
            <Modal
              open
              wide
              title="Inspect planning work"
              description={drillTitle}
              onClose={dismissDrill}
            >
              <section className="planning-drill" aria-label="Current planning drill">
                <h3 className="sr-only">Authorized task drill</h3>
                {tasks.ready ? (
                  (tasks.data?.tasks.length ?? 0) === 0 ? (
                    <p className="planning-empty">No authorized work matches this selection.</p>
                  ) : (
                    <div className="table-scroll">
                      <Table className="planning-drill-table">
                        <TableHeader>
                          <TableRow>
                            <TableHead scope="col">
                              <span className="sr-only">Select for explicit schedule review</span>
                              Review
                            </TableHead>
                            <TableHead scope="col">Task</TableHead>
                            <TableHead scope="col" className="num">
                              Remaining
                            </TableHead>
                            <TableHead scope="col">Due</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {tasks.data!.tasks.map((task) => (
                            <TableRow key={task.id}>
                              <TableCell>
                                <Label className="planning-select">
                                  <Input
                                    type="checkbox"
                                    checked={selected.includes(task.id)}
                                    onChange={(e) => {
                                      setSelected((ids) =>
                                        e.target.checked
                                          ? [...ids, task.id]
                                          : ids.filter((id) => id !== task.id),
                                      );
                                      setReview(false);
                                    }}
                                  />
                                  <span className="sr-only">
                                    Select {task.title} for explicit schedule review
                                  </span>
                                </Label>
                              </TableCell>
                              <TableCell>
                                <Button
                                  className="planning-task-link"
                                  onClick={() => {
                                    closeDrill();
                                    onTask(task.id);
                                  }}
                                >
                                  {task.title}
                                </Button>
                              </TableCell>
                              <TableCell className="num">{hours(task.remainingHours)}</TableCell>
                              <TableCell>
                                {task.dueDate ? (
                                  dateLabel(task.dueDate)
                                ) : (
                                  <Badge className="pill pill-slate">
                                    {task.state.replace(/_/g, ' ')}
                                  </Badge>
                                )}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )
                ) : (
                  <p className="planning-empty" role="status">
                    {tasks.error?.message ?? 'Checking currently included tasks…'}
                  </p>
                )}
                <div className="planning-drill-footer">
                  <span>
                    {selected.length
                      ? `${selected.length} selected for explicit schedule review`
                      : 'Select work to review its schedule explicitly.'}
                  </span>
                  <Button
                    variant="default"
                    size="workspace"
                    className="button button-primary"
                    disabled={!tasks.ready || !selected.length}
                    onClick={() => setReview(true)}
                  >
                    Review selected schedule
                  </Button>
                </div>
                {review && (
                  <section className="planning-review">
                    <StableSchedule
                      seed={seed.ready ? seed.data : undefined}
                      selected={selected}
                      ready={!!view && seed.ready}
                      onBusyChange={setScheduleBusy}
                      onDone={() => {
                        setReview(false);
                        setSelected([]);
                        void summary.retry?.();
                      }}
                    />
                  </section>
                )}
              </section>
            </Modal>
          )}
        </>
      )}
    </section>
  );
}

function peakOf(weeks: PlanningWeek[]) {
  let best: { week: PlanningWeek; person: PlanningPerson } | undefined;
  for (const week of weeks)
    for (const person of week.people)
      if (
        person.utilization !== null &&
        (!best || person.utilization > (best.person.utilization ?? -1))
      )
        best = { week, person };
  return best;
}

function describeDrill(drill: PlanningDrill, people: { id: string; name: string }[]) {
  const parts = [CATEGORY_LABEL[drill.category] ?? 'Planning work'];
  if (drill.personId)
    parts.push(people.find((p) => p.id === drill.personId)?.name ?? 'Selected person');
  if (drill.week) parts.push(`week of ${dateLabel(drill.week)}`);
  return parts.join(' · ');
}

function Metric({
  label,
  value,
  note,
  icon,
  danger,
}: {
  label: string;
  value: string;
  note: string;
  icon: ReactNode;
  danger?: boolean;
}) {
  return (
    <div className={cx('metric-card planning-metric', danger && 'metric-danger')}>
      <span className="metric-card-label">
        {label} <span aria-hidden>{icon}</span>
      </span>
      <span className="metric-value">{value}</span>
      <p title={note}>{note}</p>
    </div>
  );
}

function CoverageRow({
  label,
  count,
  hint,
  drill,
  onInspect,
}: {
  label: string;
  count: number;
  hint?: string;
  drill?: PlanningDrill['category'];
  onInspect?: (d: PlanningDrill) => void;
}) {
  return (
    <div className={cx('planning-coverage-row', count > 0 && 'has-gap')}>
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <strong>{count}</strong>
      {drill && onInspect ? (
        <Button
          className="text-button"
          aria-label={`Inspect ${drill.replace('_', ' ')}`}
          onClick={() => onInspect({ category: drill })}
        >
          Inspect
        </Button>
      ) : (
        <span aria-hidden />
      )}
    </div>
  );
}

function CapacityMatrix({
  weeks,
  directory,
  departments,
  onInspect,
}: {
  weeks: PlanningWeek[];
  directory: Parameters<typeof capacityIndex>[1];
  departments: Parameters<typeof capacityIndex>[2];
  onInspect: (d: PlanningDrill) => void;
}) {
  const [search, setSearch] = useState('');
  const [band, setBand] = useState<CapacityBand>('all');
  const [limit, setLimit] = useState(PEOPLE_PER_PAGE);
  const scroll = useRef<HTMLDivElement>(null);
  const index = useMemo(() => capacityIndex(weeks, directory, departments), [weeks, directory, departments]);
  const matches = index.matches(search, band);
  const people = matches.slice(0, limit);
  const more = people.length < matches.length;
  const showMore = () => setLimit(n => n + PEOPLE_PER_PAGE);
  function resetRows() {
    setLimit(PEOPLE_PER_PAGE);
    if (scroll.current) scroll.current.scrollTop = 0;
  }
  useEffect(() => {
    const box = scroll.current;
    if (!more || !box || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        observer.disconnect();
        setLimit(n => n + PEOPLE_PER_PAGE);
      }
    }, { root: box, rootMargin: '0px 0px 200px 0px' });
    const last = box.querySelector('tbody tr:last-child');
    if (last) observer.observe(last);
    return () => observer.disconnect();
  }, [more, limit, search, band]);
  const anyPartial = weeks.some((w) => w.partial);
  return (
    <Card as="section" className="panel planning-capacity">
      <div className="section-header">
        <div>
          <h3>Weekly capacity by person</h3>
          <p>
            Visible remaining effort against recorded weekly capacity. Select a cell to inspect.
          </p>
        </div>
        <ul className="planning-legend" aria-label="Utilization thresholds">
          <li>
            <i className="lvl-ok" /> Under {NEAR_CAPACITY}%
          </li>
          <li>
            <i className="lvl-near" /> {NEAR_CAPACITY}–100%
          </li>
          <li>
            <i className="lvl-over" /> Over 100%
          </li>
        </ul>
      </div>
      {index.total > 0 && (
        <div className="capacity-tools">
          <Input type="search" aria-label="Search workload" placeholder="Search name, employee ID or department"
            value={search} onChange={e => { setSearch(e.target.value); resetRows(); }} />
          <WorkspaceSelect aria-label="Weekly utilization" value={band}
            onValueChange={value => { setBand(value as CapacityBand); resetRows(); }}>
            {capacityOptions.map(option => (
              <SelectOption key={option} value={option}>{capacityBands[option]}</SelectOption>
            ))}
          </WorkspaceSelect>
          <span role="status">{matches.length === 1 ? '1 person' : `Showing ${people.length} of ${matches.length} people`}</span>
          {(search || band !== 'all') && (
            <Button type="button" onClick={() => { setSearch(''); setBand('all'); resetRows(); }}>Clear list filters</Button>
          )}
        </div>
      )}
      {weeks.length === 0 ? (
        <p className="planning-empty">No weeks in the selected range.</p>
      ) : (
        <div ref={scroll} className="table-scroll planning-matrix-scroll">
          <Table className="planning-matrix" pageSize={false}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="planning-person-col">
                  Person
                </TableHead>
                {weeks.map((week) => {
                  const label = weekLabel(week.from, week.to);
                  return (
                    <TableHead scope="col" key={week.from}>
                      <div className="planning-week-head">
                        <span>
                          {label}
                          {week.partial && (
                            <Badge
                              className="pill pill-slate planning-partial"
                              title="Partial selected week uses whole recorded weekly capacity."
                            >
                              Partial
                            </Badge>
                          )}
                        </span>
                        <Button
                          className="icon-button"
                          aria-label={`Inspect week ${label}`}
                          title="Inspect week"
                          onClick={() => onInspect(week.drill)}
                        >
                          <ScanSearch size={14} />
                        </Button>
                      </div>
                      <small>{hours(week.remainingHours)} visible remaining</small>
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {people.length === 0 && (
                <TableRow>
                  <TableCell colSpan={weeks.length + 1} className="planning-empty">
                    {index.total ? 'No people match these filters.' : 'No scheduled authorized work in this range.'}
                  </TableCell>
                </TableRow>
              )}
              {people.map((person) => (
                <TableRow key={person.id}>
                  <TableHead scope="row" className="planning-person-col">
                    {person.name}
                  </TableHead>
                  {weeks.map((week, column) => {
                    const p = index.cells[column].get(person.id);
                    return (
                      <TableCell key={week.from}>
                        {p ? (
                          <CapacityCell
                            person={p}
                            week={weekLabel(week.from, week.to)}
                            onInspect={() => onInspect(p.drill)}
                          />
                        ) : (
                          <span className="planning-cell-empty">
                            <span aria-hidden>—</span>
                            <span className="sr-only">Not listed this week</span>
                          </span>
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {more && (
        <div className="capacity-more">
          <Button type="button" onClick={showMore}>Show {Math.min(PEOPLE_PER_PAGE, matches.length - people.length)} more</Button>
        </div>
      )}
      {anyPartial && (
        <p className="planning-footnote">
          Partial selected weeks use the whole recorded weekly capacity.
        </p>
      )}
    </Card>
  );
}

function CapacityCell({
  person: p,
  week,
  onInspect,
}: {
  person: PlanningPerson;
  week: string;
  onInspect: () => void;
}) {
  const lvl = level(p.utilization);
  const unavailable = p.capacityState === 'recorded_zero' ? 'Recorded zero' : 'Invalid capacity';
  const valueText =
    p.utilization === null
      ? `${unavailable}, utilization unavailable`
      : `${p.utilization}% utilization`;
  return (
    <Button
      className={cx('planning-cell', `lvl-${lvl}`)}
      onClick={onInspect}
      aria-label={`Inspect work for ${p.name}, week ${week}: ${hours(p.remainingHours)} visible remaining of ${hours(p.recordedCapacity)} recorded capacity, ${valueText}`}
    >
      <span className="planning-cell-top">
        {p.utilization === null ? (
          <span className="planning-cell-na">
            <span>{unavailable}</span>
            <small>utilization unavailable</small>
          </span>
        ) : (
          <strong>
            {lvl === 'over' && <TriangleAlert size={12} aria-hidden />}
            {p.utilization}%
          </strong>
        )}
        <small>
          {p.remainingHours} / {hours(p.recordedCapacity)}
        </small>
      </span>
      <span className="planning-bar" aria-hidden>
        <span style={{ width: `${Math.min(100, Math.max(0, p.utilization ?? 0))}%` }} />
      </span>
    </Button>
  );
}

function Advisories({
  ready,
  error,
  warnings,
  onInspect,
}: {
  ready: boolean;
  error?: string;
  warnings: PlanningWarning[];
  onInspect: (d: PlanningDrill) => void;
}) {
  const groups: { description: string; items: PlanningWarning[] }[] = [];
  for (const warning of warnings) {
    const g = groups.find((x) => x.description === warning.description);
    if (g) g.items.push(warning);
    else groups.push({ description: warning.description, items: [warning] });
  }
  return (
    <Card as="section" className="panel planning-advisories">
      <div className="section-header">
        <div>
          <h3>Planning advisories</h3>
          <p>
            {ready
              ? `${warnings.length} advisor${warnings.length === 1 ? 'y' : 'ies'} in ${groups.length} group${groups.length === 1 ? '' : 's'}. Advisory only.`
              : 'Advisory only.'}
          </p>
        </div>
      </div>
      {!ready ? (
        <p className="planning-empty" role="status">
          {error ?? 'Checking current planning advisories…'}
        </p>
      ) : groups.length === 0 ? (
        <p className="planning-empty">No advisories for this selection.</p>
      ) : (
        groups.map((group) => (
          <Collapsible className="planning-advisory" key={group.description}>
            <CollapsibleTrigger>
              <TriangleAlert size={15} aria-hidden />
              <span className="planning-advisory-text">{group.description}</span>
              <span
                className="count-badge planning-count"
                aria-label={`${group.items.length} affected`}
              >
                {group.items.length}
              </span>
              <ChevronDown size={15} aria-hidden className="planning-chevron" />
            </CollapsibleTrigger>
            <CollapsibleContent forceMount>
              <ul>
                {group.items.map((warning, i) => {
                  const label =
                    [warning.title, warning.week ? `week of ${dateLabel(warning.week)}` : '']
                      .filter(Boolean)
                      .join(' · ') || `Affected work ${i + 1}`;
                  return (
                    <li key={i}>
                      <span>{label}</span>
                      <Button
                        className="text-button"
                        aria-label={`Inspect warning work: ${label}`}
                        onClick={() => onInspect(warning.drill)}
                      >
                        Inspect
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </CollapsibleContent>
          </Collapsible>
        ))
      )}
    </Card>
  );
}

function StableSchedule({
  seed,
  selected,
  ready,
  onDone,
  onBusyChange,
}: {
  seed?: { tasks: Task[]; context: ScheduleContext };
  selected: string[];
  ready: boolean;
  onDone: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [base, setBase] = useState(seed);
  if (seed && !base) setBase(seed);
  return base ? (
    <ScheduleReview
      tasks={ready && seed ? seed.tasks : base.tasks.map((t) => ({ ...t, title: '' }))}
      context={base.context}
      ready={ready}
      onDone={onDone}
      onBusyChange={onBusyChange}
    />
  ) : (
    <p role="status">Checking current selected task and prerequisite versions…</p>
  );
}
