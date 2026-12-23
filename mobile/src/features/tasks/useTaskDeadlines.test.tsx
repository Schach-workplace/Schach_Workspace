// @vitest-environment happy-dom
// U-TASK-13: deadlines on the right day in company time, 84 days at most, and never half a list.
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { calendarMonth, type AgendaTask, type AgendaView } from "../../deadlineAgenda";
import { daysInRange, useTaskDeadlines, type TaskDeadlinesOptions } from "./useTaskDeadlines";

const env = vi.hoisted(() => ({
  zone: "Asia/Kolkata",
  read: {} as Record<string, unknown>,
  asked: [] as { path: string; enabled: boolean }[],
  retry: vi.fn(),
}));
vi.mock("../shell/WorkspaceProvider", () => ({
  useWorkspace: () => ({ work: { company: { timezone: env.zone } } }),
}));
vi.mock("../../execution", () => ({
  useExecutionRead: (path: string, enabled = true) => {
    env.asked.push({ path, enabled });
    return { loading: false, ready: false, retry: env.retry, ...(enabled ? env.read : {}) };
  },
}));

const task = (over: Partial<AgendaTask>): AgendaTask => ({
  id: "t",
  title: "Task",
  status: "todo",
  ownerId: "o",
  dueDate: "",
  deadlineMode: "all_day",
  dueAt: "",
  ...over,
});
const answer = (tasks: AgendaTask[], complete = true) => {
  const data: AgendaView = { tasks, complete, timezone: env.zone };
  env.read = { ready: true, data };
};

type Hook = ReturnType<typeof useTaskDeadlines>;
let hook: Hook;
const capture = (value: Hook) => { hook = value; };
function Probe({ options, onHook }: { options: TaskDeadlinesOptions; onHook: (value: Hook) => void }) {
  const value = useTaskDeadlines(options);
  useEffect(() => void onHook(value));
  return null;
}
let root: Root;
const open = (options: TaskDeadlinesOptions) =>
  act(async () => root.render(<Probe options={options} onHook={capture} />));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.zone = "Asia/Kolkata";
  env.read = {};
  env.asked = [];
  env.retry.mockReset();
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

const { from, to } = calendarMonth("2026-10-15");

it("puts a month of deadlines on the day of the company", async () => {
  answer([
    task({ id: "day", title: "Whole day", dueDate: "2026-10-12" }),
    // 20:00 in London is already the next day in India
    task({ id: "late", deadlineMode: "timed", dueAt: "2026-10-11T20:00:00Z", dueDate: "2026-10-12" }),
    task({ id: "first", dueDate: "2026-10-01" }),
  ]);
  await open({ from, to });
  expect(env.asked.at(-1)).toEqual({
    path: "/planning/calendar?from=2026-10-01&to=2026-10-31&departmentId=&ownerId=&openOnly=true",
    enabled: true,
  });
  expect(hook.days.map((day) => day.date)).toEqual(["2026-10-01", "2026-10-12"]);
  expect(hook.byDay.get("2026-10-12")?.map((row) => [row.task.id, row.time])).toEqual([["day", ""], ["late", "01:30"]]);
  expect(hook).toMatchObject({ complete: true, incomplete: false, error: "", loading: false });

  env.zone = "UTC";
  await open({ from, to });
  expect(hook.byDay.get("2026-10-11")?.map((row) => row.time)).toEqual(["20:00"]);
});

it("asks with the chosen filters", async () => {
  await open({ from, to, filters: { departmentId: "d", ownerId: "p", openOnly: false } });
  expect(env.asked.at(-1)?.path).toContain("departmentId=d&ownerId=p&openOnly=false");
});

it("asks for 84 days at most and says so", async () => {
  expect(daysInRange("2026-10-01", "2026-12-23")).toBe(84);
  answer([]);
  await open({ from: "2026-10-01", to: "2026-12-23" });
  expect(env.asked.at(-1)?.enabled).toBe(true);
  expect(hook).toMatchObject({ complete: true, error: "" });
  for (const range of [
    { from: "2026-10-01", to: "2026-12-24" },
    { from: "2026-10-02", to: "2026-10-01" },
  ]) {
    await open(range);
    expect(env.asked.at(-1)?.enabled).toBe(false);
    expect(hook).toMatchObject({ complete: false, loading: false, error: "Choose at most 84 days." });
  }
});

it("shows no deadline of a list that is not complete", async () => {
  answer([task({ dueDate: "2026-10-12" })], false);
  await open({ from, to });
  expect(hook).toMatchObject({ complete: false, incomplete: true, days: [] });
  expect(hook.byDay.size).toBe(0);
  hook.retry();
  expect(env.retry).toHaveBeenCalledOnce();
});

it("passes on that it loads, failed or is not allowed", async () => {
  env.read = { loading: true };
  await open({ from, to });
  expect(hook).toMatchObject({ loading: true, incomplete: false, complete: false });
  env.read = { error: "Cannot reach the server." };
  await open({ from, to });
  expect(hook).toMatchObject({ error: "Cannot reach the server.", denied: false, incomplete: false });
  env.read = { error: "No access", denied: true };
  await open({ from, to });
  expect(hook.denied).toBe(true);
});
