// M4-T08.3: the tasks that are linked to one task, in groups. The server gives what must be finished before and what
// waits (GET /tasks/{id}/impact). The parent and the smaller tasks are already on the phone. Each task stands
// once, in the first group that fits. The sheet "Linked tasks" waits for its drawing (TaskLinks).
import type { TaskImpactView } from "../../../../shared/business/types";

export type LinkGroupId = "parent" | "before" | "after" | "inside";

/** The deadline of a linked task. first: only when it was moved. */
export interface LinkDeadline {
  deadlineMode?: string;
  dueDate: string;
  dueAt?: string;
  dueTimezone?: string;
}
export interface LinkedTask {
  id: string;
  code?: string;
  title: string;
  status: string;
  ownerId: string;
  deadline: LinkDeadline;
  first?: LinkDeadline;
}
export interface LinkGroup {
  id: LinkGroupId;
  title: string;
  tasks: LinkedTask[];
}

export const LINKS_NOTE = "Only tasks you may open are shown.";

const TITLES: Record<LinkGroupId, string> = {
  parent: "Belongs to",
  before: "Must be finished first",
  after: "Waits for this task",
  inside: "Smaller tasks inside this one",
};

/** What the app needs of a task that is already on the phone. */
export interface LocalTask extends LinkDeadline {
  id: string;
  code?: string;
  title: string;
  status: string;
  ownerId: string;
  parentId?: string;
  originalDeadlineMode?: string;
  originalDueDate?: string;
  originalDueAt?: string;
  originalDueTimezone?: string;
}

const deadlineOf = ({ deadlineMode, dueDate, dueAt, dueTimezone }: LinkDeadline): LinkDeadline => ({
  deadlineMode,
  dueDate,
  dueAt,
  dueTimezone,
});
const moved = (first: LinkDeadline, now: LinkDeadline) =>
  !!first.dueDate && (first.dueDate !== now.dueDate || (first.dueAt ?? "") !== (now.dueAt ?? ""));

function linked(
  task: { id: string; code?: string; title: string; status: string; ownerId: string },
  now: LinkDeadline,
  first: LinkDeadline,
): LinkedTask {
  const { id, code, title, status, ownerId } = task;
  return {
    id,
    code,
    title,
    status,
    ownerId,
    deadline: deadlineOf(now),
    ...(moved(first, now) ? { first: deadlineOf(first) } : {}),
  };
}
const fromPhone = (task: LocalTask) =>
  linked(task, task, {
    deadlineMode: task.originalDeadlineMode,
    dueDate: task.originalDueDate ?? "",
    dueAt: task.originalDueAt,
    dueTimezone: task.originalDueTimezone,
  });

/** Every task that can be reached in one direction, the nearest first. */
function reach(start: string, next: ReadonlyMap<string, readonly string[]>): string[] {
  const seen = new Set([start]);
  const waiting = [start];
  for (let at = 0; at < waiting.length; at++)
    for (const id of next.get(waiting[at]) ?? [])
      if (!seen.has(id)) {
        seen.add(id);
        waiting.push(id);
      }
  return waiting.slice(1);
}

export function groupTaskLinks(
  task: { id: string; parentId?: string },
  impact: Pick<TaskImpactView, "nodes" | "edges">,
  tasks: readonly LocalTask[],
): LinkGroup[] {
  const nodes = new Map(impact.nodes.map((node) => [node.id, node]));
  // An edge goes from the task that comes first to the task that waits
  const before = new Map<string, string[]>();
  const after = new Map<string, string[]>();
  for (const { from, to } of impact.edges) {
    before.set(to, [...(before.get(to) ?? []), from]);
    after.set(from, [...(after.get(from) ?? []), to]);
  }
  const used = new Set([task.id]);
  const take = (found: LinkedTask[]) =>
    found.filter(({ id }) => {
      if (used.has(id)) return false;
      used.add(id);
      return true;
    });
  const ofServer = (ids: string[]) =>
    ids.flatMap((id) => {
      const node = nodes.get(id);
      return node ? [linked(node, node.currentCommitment, node.originalCommitment)] : [];
    });
  // What blocks this task is the most important thing, so it is sorted in first
  const first = take(ofServer(reach(task.id, before)));
  const waits = take(ofServer(reach(task.id, after)));
  const parent = take(tasks.filter(({ id }) => !!task.parentId && id === task.parentId).map(fromPhone));
  const inside = take(tasks.filter(({ parentId }) => parentId === task.id).map(fromPhone));
  const groups: [LinkGroupId, LinkedTask[]][] = [
    ["parent", parent],
    ["before", first],
    ["after", waits],
    ["inside", inside],
  ];
  return groups.filter(([, found]) => found.length).map(([id, found]) => ({ id, title: TITLES[id], tasks: found }));
}

/** Reads all pages of the answer. */
export async function readTaskImpact(
  read: <T>(path: string) => Promise<T>,
  company: string,
  taskId: string,
): Promise<Pick<TaskImpactView, "nodes" | "edges">> {
  const nodes: TaskImpactView["nodes"] = [];
  const edges: TaskImpactView["edges"] = [];
  const seen = new Set<string>();
  let cursor = "";
  do {
    const query = new URLSearchParams({ limit: "100", ...(cursor ? { cursor } : {}) });
    const page = await read<TaskImpactView>(
      `/companies/${encodeURIComponent(company)}/tasks/${encodeURIComponent(taskId)}/impact?${query}`,
    );
    nodes.push(...page.nodes);
    edges.push(...page.edges);
    cursor = page.nextCursor;
    if (cursor && seen.has(cursor)) throw Error("The linked tasks could not be read. Try again.");
    seen.add(cursor);
  } while (cursor);
  return { nodes, edges };
}
