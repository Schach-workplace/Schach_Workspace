// M4-T04.1: the data and the choices of the task list. Fresh data of the server, or the saved copy of
// this phone while the access is not checked yet.
import { useEffect, useMemo, useState } from "react";
import type { TaskSort } from "../../../../shared/taskFilters";
import { useWorkspace } from "../shell/WorkspaceProvider";
import {
  buildTaskList,
  listTask,
  noFilters,
  teamOf,
  type ListFilters,
  type ListTask,
  type TaskGroup,
  type TaskView,
} from "./taskGroups";

const NOBODY: ReadonlySet<string> = new Set();
const NOTHING: readonly ListTask[] = [];

/** One line of the one long list. The keys stay the same when tasks move between groups. */
export type TaskListEntry =
  | { key: string; group: TaskGroup["id"] | "finished"; title: string }
  | { key: string; task: ListTask; first: boolean };

export interface TaskListPerson {
  id: string;
  name: string;
  active?: boolean;
  departmentId?: string;
}

export function useTaskList(start: TaskView, startFilters: ListFilters = noFilters) {
  const { foreground, work, saved } = useWorkspace();
  const [view, setView] = useState<TaskView>(start);
  const [chosen, setFilters] = useState<ListFilters>(startFilters);
  const [sort, setSort] = useState<TaskSort>("deadline");
  const [groupByAssignmentDate, setGroupByAssignmentDate] = useState(true);
  const [finishedShown, setFinishedShown] = useState(false);
  const now = useNow(foreground);

  const live = foreground ? work : null;
  const source = useMemo(() => {
    if (live)
      return {
        tasks: live.tasks as readonly ListTask[],
        me: { id: live.me.id, role: live.me.role },
        zone: live.company.timezone,
        people: live.people as readonly TaskListPerson[],
        departments: live.departments as readonly { id: string; name: string }[],
        projects: (live.projects ?? []) as readonly { id: string; name: string }[],
        team: teamOf(live) as ReadonlySet<string>,
        cut: false,
      };
    if (!saved?.tasks) return null;
    const home = saved.home.data;
    return {
      tasks: saved.tasks.data.rows.map(listTask) as readonly ListTask[],
      me: { id: home.me.id, role: home.me.role ?? "" },
      zone: home.company.timezone,
      people: (home.people ?? []) as readonly TaskListPerson[],
      departments: home.departments ?? [],
      projects: home.projects ?? [],
      // Who reports to whom is not saved
      team: NOBODY,
      cut: saved.tasks.cut,
    };
  }, [live, saved]);

  const team = source?.team ?? NOBODY;
  const zone = source?.zone || "Asia/Kolkata";
  // Without a known team the filter would hide everything and could not be switched off
  const filters = useMemo(() => (team.size ? chosen : { ...chosen, team: false }), [chosen, team]);
  const list = useMemo(
    () =>
      buildTaskList({
        tasks: source?.tasks ?? NOTHING,
        me: source?.me ?? { id: "", role: "" },
        view,
        filters,
        team,
        sort,
        groupByAssignmentDate,
        zone,
        now,
      }),
    [source, view, filters, team, sort, groupByAssignmentDate, zone, now],
  );

  const { groups, finished } = list;
  // With nothing else to see, the finished tasks are not hidden behind a tap
  const canFold = groups.length > 0;
  const finishedOpen = !canFold || finishedShown;
  const { entries, shown } = useMemo(() => {
    const entries: TaskListEntry[] = [];
    const shown: ListTask[] = [];
    const add = (group: TaskGroup["id"] | "finished", title: string, tasks: readonly ListTask[]) => {
      entries.push({ key: `group:${group}`, group, title });
      tasks.forEach((task, index) => {
        entries.push({ key: task.id, task, first: index === 0 });
        shown.push(task);
      });
    };
    for (const group of groups) add(group.id, group.title, group.tasks);
    if (finished.length) add("finished", "Finished", finishedOpen ? finished : NOTHING);
    return { entries, shown };
  }, [groups, finished, finishedOpen]);

  const names = useMemo(() => new Map(source?.people.map(({ id, name }) => [id, name])), [source]);

  return {
    /** null: nothing to show yet, neither fresh nor saved. */
    source,
    zone,
    now,
    view,
    setView,
    filters,
    setFilters,
    /** How many filters are set, for the chip. */
    filterCount: Object.values(filters).filter(Boolean).length,
    sort,
    setSort,
    groupByAssignmentDate,
    setGroupByAssignmentDate,
    /** null: not everything is on this phone, so a number would be wrong. */
    counts: source && !source.cut ? list.counts : null,
    entries,
    /** The tasks that stand in the list now, in this order. A closed group does not count. */
    shown,
    finished: { count: finished.length, open: finishedOpen, canFold, setOpen: setFinishedShown },
    /** "You" or the name. Undefined: a person this one may not see. */
    ownerName: (id: string) => (id && id === source?.me.id ? "You" : names.get(id)),
  };
}
export type TaskListState = ReturnType<typeof useTaskList>;

/** The time, new every minute, so that "late" and "Today" are true while the list stays open. */
function useNow(running: boolean): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!running) return;
    let active = true;
    // The phone may have slept
    void Promise.resolve().then(() => {
      if (active) setNow(new Date());
    });
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [running]);
  return now;
}
