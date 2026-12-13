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

export const emptyTaskFilters = {
  search: "",
  departmentId: "",
  ownerId: "",
  projectId: "",
  status: "",
  priority: "",
  due: "",
} as const satisfies TaskListFilters;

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
    if (filters.due === "overdue")
      return (
        open &&
        (task.deadlineMode === "timed"
          ? !!task.dueAt && now > Date.parse(task.dueAt)
          : !!task.dueDate && task.dueDate < date)
      );
    return true;
  });
}
