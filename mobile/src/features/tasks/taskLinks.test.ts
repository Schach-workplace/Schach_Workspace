// U-TASK-10: every linked task stands in the right group, once.
import { expect, it, vi } from "vitest";
import { groupTaskLinks, readTaskImpact, type LocalTask } from "./taskLinks";

type Impact = Parameters<typeof groupTaskLinks>[1];
const day = (dueDate: string) => ({ deadlineMode: "all_day", dueDate, dueAt: "", dueTimezone: "" });
const node = (id: string, now = "2026-12-20", first = now) =>
  ({
    id, title: `Task ${id}`, status: "todo", ownerId: "o",
    currentCommitment: day(now), originalCommitment: day(first),
  }) as unknown as Impact["nodes"][number];
const edge = (from: string, to: string) => ({ from, to }) as unknown as Impact["edges"][number];
const local = (id: string, more: Partial<LocalTask> = {}): LocalTask => ({
  id, title: `Task ${id}`, status: "todo", ownerId: "o", dueDate: "", ...more,
});
const shape = (groups: ReturnType<typeof groupTaskLinks>) =>
  Object.fromEntries(groups.map(({ id, tasks }) => [id, tasks.map((one) => one.id)]));

it("puts what comes first before, what waits after, and the family around it", () => {
  const groups = groupTaskLinks(
    { id: "me", parentId: "mum" },
    {
      nodes: ["me", "a", "b", "c"].map((id) => node(id)),
      edges: [edge("a", "me"), edge("b", "a"), edge("me", "c")],
    },
    [local("mum"), local("kid", { parentId: "me" }), local("stranger", { parentId: "x" })],
  );
  expect(shape(groups)).toEqual({ parent: ["mum"], before: ["a", "b"], after: ["c"], inside: ["kid"] });
  expect(groups.map(({ title }) => title)).toEqual([
    "Belongs to", "Must be finished first", "Waits for this task", "Smaller tasks inside this one",
  ]);
});

it("shows a task once, also in a circle, and never the task itself", () => {
  const groups = groupTaskLinks(
    { id: "me", parentId: "a" },
    { nodes: [node("me"), node("a")], edges: [edge("a", "me"), edge("me", "a")] },
    [local("a", { parentId: "me" })],
  );
  expect(shape(groups)).toEqual({ before: ["a"] });
});

it("leaves out a task that the server does not show, and empty groups", () => {
  expect(groupTaskLinks({ id: "me" }, { nodes: [node("me")], edges: [edge("hidden", "me")] }, [])).toEqual([]);
});

it("gives the first deadline only when it was moved", () => {
  const [group] = groupTaskLinks(
    { id: "me" },
    { nodes: [node("a"), node("b", "2026-12-24", "2026-12-20")], edges: [edge("a", "me"), edge("b", "me")] },
    [],
  );
  expect(group.tasks[0].first).toBeUndefined();
  expect(group.tasks[1].first?.dueDate).toBe("2026-12-20");
  expect(group.tasks[1].deadline.dueDate).toBe("2026-12-24");
});

it("reads all pages, and stops when the server repeats one", async () => {
  const pages = [
    { nodes: [node("a")], edges: [], nextCursor: "two" },
    { nodes: [node("b")], edges: [edge("a", "b")], nextCursor: "" },
  ];
  const read = vi.fn(async (_path: string) => pages.shift());
  const impact = await readTaskImpact(read as never, "c 1", "t/1");
  expect(impact.nodes.map(({ id }) => id)).toEqual(["a", "b"]);
  expect(impact.edges).toHaveLength(1);
  expect(read.mock.calls.map(([path]) => path)).toEqual([
    "/companies/c%201/tasks/t%2F1/impact?limit=100",
    "/companies/c%201/tasks/t%2F1/impact?limit=100&cursor=two",
  ]);
  const same = vi.fn(async () => ({ nodes: [], edges: [], nextCursor: "again" }));
  await expect(readTaskImpact(same as never, "c", "t")).rejects.toThrow("could not be read");
});
