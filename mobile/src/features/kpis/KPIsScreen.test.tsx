// @vitest-environment happy-dom
// C-KPI-01: a member sees only a text, every bar says its number, and what the page shows without its data.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppMessage } from "../shell/messages";
import { KPIsScreen } from "./KPIsScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  say: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  retrySummary: vi.fn(),
  retryGoals: vi.fn(),
  print: vi.fn(),
  shareFile: vi.fn(),
  deleteFile: vi.fn(),
  asked: [] as string[],
  summary: {} as any,
  goals: {} as any,
  client: { generation: 1 } as any,
}));
vi.mock("expo-router", () => ({ router: { push: env.push }, useIsFocused: () => true }));
vi.mock("expo-print", () => ({ printToFileAsync: env.print }));
vi.mock("expo-sharing", () => ({ isAvailableAsync: async () => true, shareAsync: env.shareFile }));
vi.mock("expo-file-system", () => ({
  File: class {
    exists = true;
    delete = env.deleteFile;
  },
}));
vi.mock("../../client", () => ({ client: env.client, NativeApiError: class extends Error {} }));
vi.mock("../../execution", () => ({
  useExecutionRead: (path: string, enabled = true) => {
    if (!enabled) return { ready: false, loading: false, retry: vi.fn() };
    env.asked.push(path);
    return path === "/goals" ? { retry: env.retryGoals, ...env.goals } : { retry: env.retrySummary, ...env.summary };
  },
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ actions = [], onRefresh, children }: any) =>
    createElement(
      "main",
      {},
      actions.map((one: any) =>
        createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress }),
      ),
      onRefresh ? createElement("button", { "aria-label": "Pull to refresh", onClick: onRefresh }) : null,
      children,
    ),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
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
  id,
  title,
  status: "todo",
  ownerId: "dev",
  reviewerId: "me",
  deadlineMode: "all_day",
  dueDate: "2026-12-30",
  dueAt: "",
  projectId: "p1",
  ...more,
});
const numbers = { accepted: 11, originals: 10, ontime: 8, cohort: 18, done: 10, overdue: 5, blocked: 2 };
const goal = (id: string, name: string, more: Record<string, unknown> = {}) => ({
  id,
  name,
  unit: "%",
  baseline: 8,
  target: 3,
  current: 4.8,
  currentMeasurementId: "m1",
  legacyObservedCurrent: null,
  measurementCoverageFrom: "2026-10-01T00:00:00Z",
  ...more,
});
const ready = (data: unknown) => ({ ready: true, loading: false, data });
const failed = { ready: false, loading: false, error: "Server words" };
const asRole = (role: string) => {
  env.w = { ...env.w, work: { ...env.w.work, me: { id: "me", role } } };
};

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
  vi.clearAllMocks();
  env.client.generation = 1;
  env.asked.length = 0;
  env.summary = ready({ summary: numbers });
  env.goals = ready({ goals: [goal("g1", "Less <rework>"), goal("g2", "New goal", { current: 8, currentMeasurementId: "" })] });
  env.print.mockResolvedValue({ uri: "file:///cache/kpis.pdf" });
  env.w = {
    company: "c",
    foreground: true,
    appActive: true,
    error: "",
    setError: vi.fn(),
    refresh: env.refresh,
    policyEpoch: 1,
    recordEpoch: 1,
    session: { user: { id: "me" } },
    work: {
      readBasis: "one",
      company: { id: "c", timezone: "Asia/Kolkata" },
      me: { id: "me", role: "founder" },
      people: [{ id: "dev", name: "Dev Kulkarni" }],
      projects: [{ id: "p1", name: "Phoenix", status: "active" }],
      tasks: [
        task("1", "Reconcile receivables", { dueDate: "2026-12-10" }),
        task("2", "Answer the client", { status: "blocked", ownerId: "me" }),
        task("3", "Paint the frame", { status: "done" }),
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

const show = () =>
  act(async () => {
    root.render(<KPIsScreen />);
    await vi.advanceTimersByTimeAsync(0);
  });
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label") === label).at(-1);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    // Two taps close together are one double tap
    await vi.advanceTimersByTimeAsync(500);
  });
const said = () => env.say.mock.calls.at(-1)?.[0] as AppMessage;
const TICK = "I checked what is in the file and who will get it";

describe("who sees the page", () => {
  it("tells a member that it is for managers, asks the server nothing, and opens Goals", async () => {
    asRole("member");
    await show();
    expect(host.textContent).toContain("This page is for managers");
    expect(env.asked).toEqual([]);
    expect(find("Late tasks, 1, 1 owner to help")).toBeUndefined();
    expect(find("Share as PDF")).toBeUndefined();
    await press("Open Goals");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/goals", params: { company: "c" } });
  });

  it.each(["founder", "ceo", "admin", "head", "manager", "finance", "viewer"])("shows it to: %s", async (role) => {
    asRole(role);
    await show();
    expect(host.textContent).toContain("80%");
  });

  it("shows no number while the access is checked", async () => {
    await show();
    env.w = { ...env.w, foreground: false };
    await show();
    expect(host.textContent).not.toContain("80%");
    expect(find("Late tasks, 1, 1 owner to help")).toBeUndefined();
  });
});

describe("numbers", () => {
  it("asks for the whole month of the company and says every number", async () => {
    await show();
    expect(env.asked).toContain("/reports/tasks/summary?from=2026-12-01&to=2026-12-31");
    expect(host.textContent).toContain("1 to 23 December 2026");
    expect(host.textContent).toContain("Out of 18 tasks");
    expect(host.textContent).toContain("Only work due in December.");
    expect(host.textContent).toContain("The first deadline counts, also when it was moved.");
    for (const label of [
      "80% finished on time, 8 of 10 accepted tasks",
      "Open tasks, 2, In 1 active project",
      "Late tasks, 1, 1 owner to help",
      "To review, 0, Nothing waits",
      "Blocked, 1, Needs support",
      "Accepted, 10 of 18 tasks",
      "Late, 5 of 18 tasks",
      "Blocked, 2 of 18 tasks",
      "Less <rework>, 4.8%, 64% of the way, Started at 8%, Target 3%",
      "New goal, No result yet, Started at 8%, Target 3%",
    ])
      expect(find(label), label).toBeTruthy();
  });

  it("opens the tasks behind a tile, and nothing behind a zero", async () => {
    await show();
    expect(find("To review, 0, Nothing waits")?.getAttribute("role")).not.toBe("button");
    await press("Late tasks, 1, 1 owner to help");
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain("Late tasks, 1 task");
    expect(host.querySelectorAll('[data-testid="task-row"]')).toHaveLength(1);
    await press("Reconcile receivables, To do, 13 days late, Dev Kulkarni");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/task/[id]", params: { id: "1", company: "c" } });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it("opens a goal and all goals", async () => {
    await show();
    await press("Less <rework>, 4.8%, 64% of the way, Started at 8%, Target 3%");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/goals/[id]", params: { company: "c", id: "g1" } });
    await press("All goals");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/goals", params: { company: "c" } });
  });
});

describe("states", () => {
  it("says No finished work yet, not 0%, in a new company", async () => {
    env.summary = ready({
      summary: { accepted: 0, originals: 0, ontime: 0, cohort: 0, done: 0, overdue: 0, blocked: 0 },
    });
    env.goals = ready({ goals: [] });
    env.w.work.tasks = [];
    await show();
    expect(host.textContent).toContain("No finished work yet");
    expect(host.textContent).toContain("No work is due in December.");
    expect(host.textContent).toContain("No goals yet.");
    expect(host.textContent).not.toMatch(/%|NaN/);
  });

  it("keeps the tiles when the summary fails, and offers Try again", async () => {
    env.summary = failed;
    await show();
    expect(find("Late tasks, 1, 1 owner to help")).toBeTruthy();
    expect(host.textContent).toContain("No number now");
    expect(host.textContent).toContain("This could not be loaded.");
    expect(host.textContent).not.toContain("Server words");
    // A file with half of the numbers would be wrong
    expect(find("Share as PDF")).toBeUndefined();
    await press("Try again. Load the work due this month");
    expect(env.retrySummary).toHaveBeenCalledOnce();
  });

  it("offers Try again for the goals alone", async () => {
    env.goals = failed;
    await show();
    expect(host.textContent).toContain("80%");
    await press("Try again. Load the goals");
    expect(env.retryGoals).toHaveBeenCalledOnce();
    expect(env.retrySummary).not.toHaveBeenCalled();
  });

  it("keeps the numbers while it reads again, but not for other rights", async () => {
    await show();
    env.summary = { ready: false, loading: true };
    await show();
    expect(host.textContent).toContain("80%");
    env.w = { ...env.w, work: { ...env.w.work, readBasis: "two" } };
    await show();
    expect(host.textContent).not.toContain("80%");
    expect(find("Loading the work due this month")).toBeTruthy();
  });

  it("drops the numbers after a refusal", async () => {
    await show();
    env.summary = { ...failed, denied: true };
    await show();
    expect(host.textContent).not.toContain("80%");
    expect(host.textContent).toContain("This is not available any more.");
  });

  it("reads everything again after a pull", async () => {
    await show();
    await press("Pull to refresh");
    expect(env.refresh).toHaveBeenCalledOnce();
    expect(env.retrySummary).toHaveBeenCalledOnce();
    expect(env.retryGoals).toHaveBeenCalledOnce();
  });
});

describe("share as PDF", () => {
  it("makes the file only after the tick, without titles of tasks, and deletes it", async () => {
    await show();
    await press("Share as PDF");
    expect(host.textContent).toContain("Names and results of 2 goals");
    await press("Share");
    expect(said()).toMatchObject({ kind: "missing", title: "Tick the box first" });
    expect(env.print).not.toHaveBeenCalled();
    await press(TICK);
    await press("Share");
    const { html } = env.print.mock.calls[0][0] as { html: string };
    expect(html).toContain("1 to 23 December 2026");
    expect(html).toContain('<td>8 of 10 accepted tasks</td><td class="number">80%</td>');
    expect(html).toContain('<td>Late tasks</td><td class="number">1</td>');
    expect(html).toContain('<td>Late</td><td class="number">5</td>');
    expect(html).toContain("Less &#60;rework&#62;");
    expect(html).not.toContain("Reconcile receivables");
    expect(env.shareFile).toHaveBeenCalledWith(
      "file:///cache/kpis.pdf",
      expect.objectContaining({ mimeType: "application/pdf" }),
    );
    expect(env.deleteFile).toHaveBeenCalledOnce();
    expect(said()).toMatchObject({ kind: "done", title: "File is ready" });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  // Android: the share page is another app. The app gives up its access meanwhile, so the client is a new one afterwards
  it("says that the file is ready, also when the access was given up behind the share page", async () => {
    env.shareFile.mockImplementationOnce(async () => {
      env.client.generation++;
    });
    await show();
    await press("Share as PDF");
    await press(TICK);
    await press("Share");
    expect(said()).toMatchObject({ kind: "done", title: "File is ready" });
  });

  it("wants a new tick when the numbers changed", async () => {
    await show();
    await press("Share as PDF");
    await press(TICK);
    env.summary = ready({ summary: { ...numbers, ontime: 9 } });
    await show();
    expect(find(TICK)?.getAttribute("aria-checked")).toBe("false");
  });

  it("stays open with one sentence when the file fails", async () => {
    env.print.mockRejectedValueOnce(new Error("no printer"));
    await show();
    await press("Share as PDF");
    await press(TICK);
    await press("Share");
    expect(host.textContent).toContain("The file could not be made. Try again.");
    expect(host.textContent).not.toContain("no printer");
  });
});
