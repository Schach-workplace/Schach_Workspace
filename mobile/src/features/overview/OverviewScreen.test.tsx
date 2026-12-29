// @vitest-environment happy-dom
// C-HOME-04: a member gets a clear text, every part has its words also when it is empty, and the rows open their page.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OverviewRoute from "../../app/overview";
import { OverviewScreen } from "./OverviewScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  params: {} as { company?: string },
  push: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("../../execution", () => ({ useExecutionRead: () => ({ ready: false, loading: false }) }));
vi.mock("expo-router", () => ({
  router: { push: env.push },
  useIsFocused: () => true,
  useLocalSearchParams: () => env.params,
  Redirect: ({ href }: { href: string }) => createElement("a", { href }),
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ onRefresh, children }: any) =>
    createElement(
      "main",
      {},
      onRefresh ? createElement("button", { "aria-label": "Pull to refresh", onClick: onRefresh }) : null,
      children,
    ),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => vi.fn(), MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const task = (id: string, title: string, more: Record<string, unknown> = {}) => ({
  id, title, status: "todo", ownerId: "dev", reviewerId: "me", deadlineMode: "all_day", dueDate: "2026-12-30", dueAt: "",
  originalDueDate: "2026-12-30", departmentId: "d1", projectId: "p1", ...more,
});
const LATE = "Reconcile receivables, To do, 13 days late, Dev Kulkarni";

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
  vi.clearAllMocks();
  env.params = { company: "c" };
  env.w = {
    company: "c", restoring: false, foreground: true, appActive: true, error: "", setError: vi.fn(), refresh: env.refresh,
    session: { user: { id: "me" } },
    work: {
      company: { id: "c", timezone: "Asia/Kolkata" },
      me: { id: "me", role: "founder" },
      people: [{ id: "dev", name: "Dev Kulkarni" }],
      departments: [{ id: "d1", name: "Design" }, { id: "d2", name: "Site" }],
      projects: [
        { id: "p1", name: "Phoenix", status: "active" },
        { id: "p2", name: "Tower B", status: "active" },
        { id: "p3", name: "Old hall", status: "completed" },
      ],
      tasks: [
        task("2", "Answer the client", { status: "blocked" }),
        task("1", "Reconcile receivables", { dueDate: "2026-12-10" }),
        task("3", "Paint the frame", { status: "done", completedAt: "2026-12-23T06:00:00Z" }),
        task("4", "Order the glass", { status: "done", completedAt: "2026-12-22T06:00:00Z", originalDueDate: "2026-12-20" }),
      ],
      activities: [
        { id: "a1", taskId: "3", userId: "dev", action: "review_approve", detail: "Accepted the work.", createdAt: "2026-12-23T06:00:00Z" },
        { id: "a2", taskId: "1", userId: "gone", action: "comment_added", detail: "The bank asks for a copy", createdAt: "2026-12-22T11:00:00Z" },
      ],
    },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = (page: ReactNode = <OverviewScreen />) =>
  act(async () => {
    root.render(page);
    await vi.advanceTimersByTimeAsync(0);
  });
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label") === label).at(-1);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(500);
  });

describe("what it says", () => {
  it("has the four numbers and all parts", async () => {
    await show();
    for (const label of [
      "Open tasks, 2, In 2 active projects",
      "Late tasks, 1, 1 owner to help",
      "To review, 0, Nothing waits",
      "Finished on time, 50%, 1 of 2 met the first deadline",
      LATE,
      "Today, 1 task finished",
      "Tue 22 Dec 2026, 1 task finished",
      "Thu 17 Dec 2026, 0 tasks finished",
      "Design, 2 of 4 tasks finished, 2 open, 1 late",
      "Phoenix, 2 tasks at risk, 2 of 4 finished, 50%",
      "Tower B, No tasks yet",
      "Dev Kulkarni accepted the work, 11:30 am", // its detail only repeats the title
      "Company member added a comment, Tue 22 Dec, 4:30 pm, The bank asks for a copy",
    ])
      expect(find(label), label).toBeTruthy();
    expect(host.textContent).not.toContain("Old hall");
  });

  it("shows late tasks first, and opens a task and a project", async () => {
    await show();
    expect(host.querySelector('[data-testid="task-row"]')?.getAttribute("aria-label")).toBe(LATE);
    await press(LATE);
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/task/[id]", params: { id: "1", company: "c" } });
    await press("Tower B, No tasks yet");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/project/[id]", params: { id: "p2", company: "c" } });
  });

  it("shows five tasks, and all of them behind See all", async () => {
    env.w.work.tasks = Array.from({ length: 7 }, (_, i) => task(`t${i}`, `Task ${i}`, { status: "blocked" }));
    await show();
    expect(host.querySelectorAll('[data-testid="task-row"]')).toHaveLength(5);
    await press("See all 7 tasks that need attention");
    const sheet = host.querySelector('[role="dialog"]')!;
    expect(sheet.textContent).toContain("Needs attention, 7 tasks");
    expect(sheet.querySelectorAll('[data-testid="task-row"]')).toHaveLength(7);
    await press("Task 6, Blocked, Wed 30 Dec, Dev Kulkarni");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/task/[id]", params: { id: "t6", company: "c" } });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe("states", () => {
  it("tells a member that it is for managers, and opens My tasks", async () => {
    env.w.work.me.role = "member";
    await show();
    expect(host.textContent).toContain("This page is for managers");
    expect(host.textContent).not.toContain("Phoenix");
    await press("Open My tasks");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/(tabs)/my-work", params: { company: "c" } });
  });

  it("has a text in every empty part, and no wrong percent", async () => {
    Object.assign(env.w.work, { tasks: [], departments: [], projects: undefined, activities: undefined });
    await show();
    for (const words of ["No tasks yet.", "No departments yet.", "No active projects.", "No activity yet."])
      expect(host.textContent).toContain(words);
    expect(find("Finished on time, no number yet, No finished task with a deadline")).toBeTruthy();
    expect(host.textContent).not.toMatch(/%|NaN/);
  });

  it("loads, and offers Try again after a failure", async () => {
    env.w = { ...env.w, work: null };
    await show();
    expect(find("Loading the Overview")).toBeTruthy();
    env.w = { ...env.w, error: "Broken" };
    await show();
    expect(host.textContent).toContain("We could not load the Overview");
    await press("Try again");
    expect(env.refresh).toHaveBeenCalledWith("all");
  });

  it("shows nothing while the access is checked", async () => {
    env.w = { ...env.w, foreground: false };
    await show();
    expect(host.textContent).not.toContain("Phoenix");
  });

  it("says when a refresh did not work, and keeps the numbers", async () => {
    env.refresh.mockRejectedValueOnce(new Error("No answer"));
    await show();
    await press("Pull to refresh");
    expect(env.w.setError).toHaveBeenCalledWith("No answer");
    expect(host.textContent).toContain("Phoenix");
  });
});

describe("the address /overview", () => {
  const target = () => host.querySelector("a")?.getAttribute("href");

  it("still opens the page", async () => {
    await show(<OverviewRoute />);
    expect(target()).toBeUndefined();
    expect(host.textContent).toContain("Phoenix");
  });

  it("does not show this company for a link of another one, and asks for sign-in", async () => {
    env.params = { company: "d" };
    await show(<OverviewRoute />);
    expect(target()).toBe("/(tabs)/chats");
    env.w = { ...env.w, session: null };
    await show(<OverviewRoute />);
    expect(target()).toBe("/login");
  });
});
