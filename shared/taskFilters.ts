export type TaskListFilters = {
  search: string;
  departmentId: string;
  ownerId: string;
  projectId: string;
  status: string;
  priority: string;
  due: string;
};

type FilterableTask = {
  title: string;
  code?: string;
  description?: string;
  tags?: string[];
  departmentId?: string;
  ownerId: string;
  projectId?: string;
  status: string;
  priority?: string;
  dueDate: string;
  deadlineMode?: string;
  dueAt?: string;
};

export const taskSortOptions = [
  { value: "deadline", label: "Deadline" },
  { value: "priority", label: "Priority" },
  { value: "newest", label: "Newest first" },
  { value: "title", label: "Title" },
] as const;
export type TaskSort = (typeof taskSortOptions)[number]["value"];

const priorities = ["critical", "high", "medium", "low"];
export function compareTasks(
  sort: TaskSort,
  a: { title: string; dueDate: string; createdAt?: string; priority?: string },
  b: typeof a,
) {
  if (sort === "deadline") return (a.dueDate || "9999").localeCompare(b.dueDate || "9999");
  if (sort === "newest") return (b.createdAt ?? "").localeCompare(a.createdAt ?? "");
  if (sort === "priority") {
    return priorities.indexOf(a.priority ?? "") - priorities.indexOf(b.priority ?? "");
  }
  return a.title.localeCompare(b.title);
}

export const emptyTaskFilters = {
  search: "",
  departmentId: "",
  ownerId: "",
  projectId: "",
  status: "",
  priority: "",
  due: "",
} as const satisfies TaskListFilters;

/** The deadline of an open task has passed. `date` is today in the time zone of the company. */
export function isTaskLate(
  task: Pick<FilterableTask, "dueDate" | "deadlineMode" | "dueAt">,
  date: string,
  now = Date.now(),
) {
  return task.deadlineMode === "timed"
    ? !!task.dueAt && now > Date.parse(task.dueAt)
    : !!task.dueDate && task.dueDate < date;
}

export function filterTaskList<T extends FilterableTask>(
  tasks: T[],
  filters: TaskListFilters,
  date: string,
  now = Date.now(),
) {
  const query = filters.search.trim().toLowerCase();
  const week = new Date(`${date}T12:00:00Z`);
  week.setUTCDate(week.getUTCDate() + 7);
  const soon = Number.isNaN(week.getTime())
    ? date
    : week.toISOString().slice(0, 10);
  return tasks.filter((task) => {
    const open = task.status !== "done" && task.status !== "cancelled";
    const text = [task.title, task.code, task.description, ...(task.tags ?? [])]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    if (
      (query && !text.includes(query)) ||
      (filters.departmentId && task.departmentId !== filters.departmentId) ||
      (filters.ownerId && task.ownerId !== filters.ownerId) ||
      (filters.projectId && task.projectId !== filters.projectId) ||
      (filters.priority && task.priority !== filters.priority) ||
      (filters.status &&
        (filters.status === "open" ? !open : task.status !== filters.status))
    )
      return false;
    if (filters.due === "none") return !task.dueDate;
    if (filters.due === "today") return open && task.dueDate === date;
    if (filters.due === "soon")
      return (
        open && !!task.dueDate && task.dueDate >= date && task.dueDate <= soon
      );
    if (filters.due === "overdue") return open && isTaskLate(task, date, now);
    return true;
  });
}
