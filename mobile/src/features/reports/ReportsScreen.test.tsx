// @vitest-environment happy-dom
// C-KPI-05: the numbers, the tasks behind them, the filters, the file, and one text with one next step for each
// problem. Holds the cases of src/ReportScreen.test.tsx for the present state of the work.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import type { AppMessage } from "../shell/messages";
import { ReportsScreen } from "./ReportsScreen";

const env = vi.hoisted(() => ({
  explain: true,
  w: {} as any,
  say: vi.fn(),
  push: vi.fn(),
  retry: vi.fn(),
  request: vi.fn(),
  capture: vi.fn(),
  download: vi.fn(),
  print: vi.fn(),
  shareFile: vi.fn(),
  deleteFile: vi.fn(),
  reads: [] as string[],
  summary: {} as any,
  rows: null as any, // instead of the tasks of the tab
  tasks: {} as Record<string, any>,
  ask: {} as any,
  client: { generation: 1 } as any,
}));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("expo-print", () => ({ printToFileAsync: env.print }));
vi.mock("expo-sharing", () => ({ isAvailableAsync: async () => true, shareAsync: env.shareFile }));
vi.mock("expo-file-system", () => ({
  File: class {
    exists = true;
    delete = env.deleteFile;
  },
}));
vi.mock("../../client", () => ({
  client: Object.assign(env.client, { request: env.request }),
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../execution", () => ({
  useExecutionRead: (path: string, enabled = true) => {
    if (path === "/projects") return { ready: true, data: projects };
    if (!enabled) return { ready: false, loading: false };
    env.reads.push(path);
    if (path.startsWith("/reports/tasks/summary?")) return { retry: env.retry, ...env.summary };
    const tab = new URLSearchParams(path.split("?")[1]).get("tab") ?? "";
    return env.rows ?? { ready: true, loading: false, data: env.tasks[tab] };
  },
  useExecutionMutation: () => ({ busy: false, error: "", abandon: vi.fn(), execute: env.capture }),
}));
vi.mock("../goals/useGoal", () => ({ useExplainOffered: () => env.explain }));
vi.mock("../ai/localhelp/LocalHelp", () => ({
  LocalHelp: ({ choices, operation }: any) =>
    createElement("p", {}, `${operation}: ${choices.map((one: any) => `${one.label} ${one.source.id}`).join()}`),
}));
vi.mock("../../useReportQuestionCapabilities", () => ({ useReportQuestionCapabilities: () => env.ask }));
vi.mock("../chat/logic/mediaDownload", () => ({ downloadPath: env.download }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ title, subtitle, actions = [], onRefresh, children }: any) =>
    createElement(
      "main",
      {},
      createElement("p", { "data-testid": "bar" }, `${title}: ${subtitle}`),
      actions.map((one: any) =>
        createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress }),
      ),
      createElement("button", { "aria-label": "Pull to refresh", onClick: onRefresh }),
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

const projects = { projects: [{ id: "p1", name: "Phoenix" }] };
const task = (id: string, title: string, more: Record<string, unknown> = {}) => ({
  id,
  title,
  status: "todo",
  ownerId: "dev",
  reviewerId: "boss",
  deadlineMode: "all_day",
  dueDate: "2026-12-23",
  dueAt: "",
  dueTimezone: "",
  originalDeadlineMode: "all_day",
  originalDueDate: more.dueDate ?? "2026-12-23",
  originalDueAt: "",
  originalDueTimezone: "",
  ...more,
});
const late = task("1", "Reconcile receivables", { dueDate: "2026-12-10" });
const blocked = task("2", "Answer the client", { status: "blocked", ownerId: "me" });
const review = task("3", "Load test report", { status: "in_review" });
const done = task("4", "Paint the frame", { status: "done", dueDate: "2026-12-05" });
const moved = task("5", "Clean the yard", { originalDueDate: "2026-12-15" });
const early = task("6", "Old drawing", { status: "done", dueDate: "2027-01-15" });

const reportOf = (snapshot: string, change: Record<string, unknown> = {}) => ({
  snapshot,
  timezone: "Asia/Kolkata",
  generatedAt: "2026-12-23T12:00:00Z",
  summary: {
    rows: 6,
    cohort: 5,
    done: 1,
    accepted: 2,
    overdue: 1,
    blocked: 1,
    pending: 1,
    changed: 1,
    needsAttention: 3,
    buckets: [
      { start: "2026-12-01", end: "2026-12-12", count: 2 },
      { start: "2026-12-13", end: "2026-12-23", count: 0 },
    ],
    departments: {
      d1: { cohort: 3, done: 1 },
      d2: { cohort: 0, done: 0, accepted: 1 },
      "": { cohort: 2, done: 0 },
    },
    ...change,
  },
});
const ready = (data: unknown) => ({ ready: true, loading: false, data });
const inWeek: Record<string, number> = { "2026-12-01": 1, "2026-12-07": 0, "2026-12-14": 1, "2026-12-21": 0 };

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
  vi.clearAllMocks();
  env.client.generation = 1;
  env.reads.length = 0;
  env.summary = ready(reportOf("r1"));
  env.rows = null;
  env.tasks = {
    commitments: { tasks: [late, blocked, review, done, moved] },
    accepted: { tasks: [done, early] },
    exceptions: { tasks: [late, blocked, review] },
  };
  env.ask = { capabilities: { enabled: true, intents: [{ intent: "work_summary" }] } };
  env.request.mockImplementation(async (path: string) => {
    const query = new URLSearchParams(path.split("?")[1]);
    if (path.includes("/summary?")) return { summary: { accepted: inWeek[query.get("from")!] } };
    return { tasks: [] };
  });
  env.print.mockResolvedValue({ uri: "file:///cache/report.pdf" });
  env.w = {
    company: "c",
    foreground: true,
    policyEpoch: 1,
    recordEpoch: 1,
    session: { user: { id: "me" } },
    work: {
      readBasis: "one",
      company: { id: "c", timezone: "Asia/Kolkata" },
      people: [
        { id: "me", name: "Rohan Mehta" },
        { id: "dev", name: "Dev <Kulkarni>", departmentId: "d1" },
      ],
      departments: [
        { id: "d1", name: "Finance" },
        { id: "d2", name: "Sales" },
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
    root.render(<ReportsScreen />);
    await vi.advanceTimersByTimeAsync(0);
  });
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label") === label);
const find = (label: string) => all(label).at(-1);
const press = (label: string, at = -1) =>
  act(async () => {
    const button = all(label).at(at);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    // Two taps close together are one double tap
    await vi.advanceTimersByTimeAsync(500);
  });
const labels = (id: string) =>
  [...host.querySelectorAll(`[data-testid="${id}"]`)].map((one) => one.getAttribute("aria-label"));
const said = () => env.say.mock.calls.at(-1)?.[0] as AppMessage;
const weekRequests = () => env.request.mock.calls.map(([path]) => String(path)).filter((path) => path.includes("/summary?"));
const lastSummary = () => env.reads.filter((path) => path.includes("/summary?")).at(-1);
const TICK = "I checked what is in the file and who will get it";
const TABLE = "Table, A CSV file with one line for each task";
const PAGE = "Page, A PDF file with the numbers of this report";

describe("numbers", () => {
  it("shows the present month, four numbers and what the server counts besides", async () => {
    await show();
    expect(host.querySelector('[data-testid="bar"]')?.textContent).toBe("Reports: 1 to 23 December 2026");
    expect(lastSummary()).toBe("/reports/tasks/summary?from=2026-12-01&to=2026-12-23");
    expect(host.textContent).toContain("All people, departments and projects");
    for (const label of [
      "Not finished yet, 4 tasks",
      "Accepted, 2 tasks",
      "Late, 1 task",
      "Blocked, 1 task",
      "To review, 1 task",
      "Deadline was moved, 1 task",
      "Finance, 1 of 3 tasks done",
      "No department, 0 of 2 tasks done",
    ])
      expect(find(label), label).toBeTruthy();
    // Nothing was due there in this time
    expect(host.textContent).not.toContain("Sales");
  });

  it("asks the server once for each week and shows its numbers", async () => {
    await show();
    expect(weekRequests()).toEqual([
      "/companies/c/reports/tasks/summary?from=2026-12-01&to=2026-12-06",
      "/companies/c/reports/tasks/summary?from=2026-12-07&to=2026-12-13",
      "/companies/c/reports/tasks/summary?from=2026-12-14&to=2026-12-20",
      "/companies/c/reports/tasks/summary?from=2026-12-21&to=2026-12-23",
    ]);
    expect(labels("reports-week")).toEqual([
      "1 to 6 Dec, 1 task accepted",
      "7 to 13 Dec, 0 tasks accepted",
      "14 to 20 Dec, 1 task accepted",
      "21 to 23 Dec, 0 tasks accepted",
    ]);
  });

  it("does not ask for the weeks again while the accepted work is the same", async () => {
    await show();
    env.summary = ready(reportOf("r2", { overdue: 0 }));
    await show();
    expect(weekRequests()).toHaveLength(4);
  });

  it("draws no bars without accepted work", async () => {
    env.summary = ready(reportOf("r1", { accepted: 0 }));
    await show();
    expect(host.textContent).toContain("No accepted work in this time.");
    expect(labels("reports-week")).toEqual([]);
    expect(weekRequests()).toEqual([]);
    // Nothing stands behind a zero
    expect(find("Accepted, 0 tasks")?.getAttribute("role")).not.toBe("button");
  });

  it("offers Try again when a week fails, and shows no half list", async () => {
    env.request.mockRejectedValueOnce(new Error("No answer"));
    await show();
    expect(host.textContent).toContain("The weeks could not be loaded.");
    expect(labels("reports-week")).toEqual([]);
    await press("Try again. Load the weeks");
    expect(labels("reports-week")).toHaveLength(4);
  });
});

describe("tasks behind a number", () => {
  const rows = () => labels("task-row");

  it.each([
    ["Not finished yet, 4 tasks", "commitments", 4],
    ["Accepted, 2 tasks", "accepted", 2],
    ["Late, 1 task", "exceptions", 1],
    ["Blocked, 1 task", "exceptions", 1],
    ["To review, 1 task", "exceptions", 1],
    ["Deadline was moved, 1 task", "commitments", 1],
  ])("%s: the list has as many tasks as the number", async (label, tab, count) => {
    await show();
    await press(label);
    expect(env.reads.at(-1)).toBe(
      `/reports/tasks/rows?from=2026-12-01&to=2026-12-23&snapshot=r1&tab=${tab}&limit=100`,
    );
    expect(rows()).toHaveLength(count);
  });

  it("closes and opens the task in its company", async () => {
    await show();
    await press("Late, 1 task");
    await press("Reconcile receivables, To do, 13 days late, Dev <Kulkarni>");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/task/[id]", params: { id: "1", company: "c" } });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it("stays with the report it was opened from when newer numbers come", async () => {
    await show();
    await press("Blocked, 1 task");
    env.summary = ready(reportOf("r2", { blocked: 2 }));
    await show();
    expect(env.reads.at(-1)).toContain("snapshot=r1&tab=exceptions");
    expect(find("Blocked, 2 tasks")).toBeTruthy();
  });

  it("takes the newest report after Load again when the list is out of date", async () => {
    await show();
    env.rows = { ready: false, loading: false, error: "Generate a new report summary before continuing." };
    await press("Late, 1 task");
    expect(host.textContent).toContain("The list is out of date.");
    await press("Load again");
    expect(env.retry).toHaveBeenCalledOnce();
    env.rows = null;
    env.summary = ready(reportOf("r2"));
    await show();
    expect(env.reads.at(-1)).toContain("snapshot=r2&tab=exceptions");
    expect(rows()).toHaveLength(1);
  });

  it("drops the numbers too when the server refuses the list", async () => {
    await show();
    env.rows = { ready: false, loading: false, denied: true, error: "Server words" };
    await press("Late, 1 task");
    expect(host.textContent).toContain("This is not available any more");
    expect(host.textContent).not.toContain("Server words");
    expect(find("Late, 1 task")).toBeUndefined();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe("filters", () => {
  it("changes nothing before Show, then shows the filter under the title", async () => {
    await show();
    await press("Change time and filters");
    expect(find("This month")?.getAttribute("aria-checked")).toBe("true");
    await press("Last 30 days");
    await press("Department, All departments");
    await press("Finance");
    await press("Project, All projects");
    await press("Phoenix");
    expect(lastSummary()).toBe("/reports/tasks/summary?from=2026-12-01&to=2026-12-23");
    await press("Show the report");
    expect(lastSummary()).toBe(
      "/reports/tasks/summary?from=2026-11-24&to=2026-12-23&departmentId=d1&projectId=p1",
    );
    expect(host.querySelector('[data-testid="bar"]')?.textContent).toBe("Reports: 24 November to 23 December 2026");
    expect(host.querySelector('[data-testid="reports-filter"]')?.textContent).toBe("Finance, Phoenix");
    // The weeks have the same filter
    expect(weekRequests().at(-1)).toContain("departmentId=d1&projectId=p1");

    await press("Change time and filters");
    await press("Clear all filters");
    expect(lastSummary()).toBe("/reports/tasks/summary?from=2026-12-01&to=2026-12-23");
  });

  it("filters by a person", async () => {
    await show();
    await press("Change time and filters");
    await press("Person, Everyone");
    await press("Dev <Kulkarni>");
    await press("Show the report");
    expect(lastSummary()).toContain("&ownerId=dev");
  });

  it("does not show a time that ends before it starts", async () => {
    await show();
    await press("Change time and filters");
    await press("Pick dates");
    await press("Pick a date, opens a calendar"); // of the last day
    await press("Month before");
    await press("Mon 30 Nov 2026");
    expect(host.textContent).toContain("The last day is before the first day.");
    await press("Show the report");
    expect(said()).toMatchObject({ kind: "missing", title: "Check the dates" });
    expect(lastSummary()).toBe("/reports/tasks/summary?from=2026-12-01&to=2026-12-23");
  });

  it("uses the parts of the server with their real dates for a long time", async () => {
    await show();
    env.request.mockClear();
    await press("Change time and filters");
    await press("Pick dates");
    await press("Pick a date, opens a calendar", 0); // of the first day
    await press("Month before");
    await press("Month before");
    await press("Thu 1 Oct 2026");
    await press("Show the report");
    expect(lastSummary()).toBe("/reports/tasks/summary?from=2026-10-01&to=2026-12-23");
    expect(labels("reports-week")).toEqual(["1 to 12 Dec, 2 tasks accepted", "13 to 23 Dec, 0 tasks accepted"]);
    expect(weekRequests()).toEqual([]);
    expect(host.textContent).not.toContain("by week");
  });
});

describe("states: one text and one next step", () => {
  it("says that the time has no tasks", async () => {
    env.summary = ready(reportOf("r1", { rows: 0, cohort: 0, accepted: 0, departments: {} }));
    await show();
    expect(host.textContent).toContain("No tasks in this time");
    expect(labels("reports-week")).toEqual([]);
    expect(find("Share report")).toBeUndefined();
    await press("Change");
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain("Time and filters");
  });

  it("is loading", async () => {
    env.summary = { ready: false, loading: true };
    await show();
    expect(find("Loading the report")).toBeTruthy();
  });

  it("keeps the numbers while it reads again, and drops them after an error", async () => {
    await show();
    env.summary = { ready: false, loading: true };
    await show();
    expect(find("Late, 1 task")).toBeTruthy();
    env.summary = { ready: false, loading: false, error: "Could not reach Workspace." };
    await show();
    expect(find("Late, 1 task")).toBeUndefined();
    expect(host.textContent).toContain("We could not load the report");
    await press("Try again");
    expect(env.retry).toHaveBeenCalledOnce();
    env.summary = { ready: false, loading: true };
    await show();
    expect(find("Late, 1 task")).toBeUndefined();
  });

  it("does not keep the numbers for other rights", async () => {
    await show();
    env.summary = { ready: false, loading: true };
    env.w = { ...env.w, work: { ...env.w.work, readBasis: "two" } };
    await show();
    expect(find("Late, 1 task")).toBeUndefined();
    expect(find("Loading the report")).toBeTruthy();
  });

  it.each([
    "Report exceeds 10000 rows. Narrow the date range or filters.",
    "Report payload is too large. Narrow its filters.",
  ])("asks for a shorter time: %s", async (error) => {
    env.summary = { ready: false, loading: false, error };
    await show();
    expect(host.textContent).toContain("This report is too big");
    expect(host.textContent).toContain("Choose a shorter time.");
    await press("Change");
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain("Time and filters");
  });

  it("says that it is not open for this person any more", async () => {
    env.summary = { ready: false, loading: false, denied: true, error: "Server words" };
    await show();
    expect(host.textContent).toContain("This is not available any more");
    expect(host.textContent).not.toContain("Server words");
    await press("Load again");
    expect(env.retry).toHaveBeenCalledOnce();
  });

  it("hides the numbers while the access is checked", async () => {
    await show();
    env.w = { ...env.w, foreground: false };
    await show();
    expect(find("Late, 1 task")).toBeUndefined();
  });

  it("reads again after a pull", async () => {
    await show();
    await press("Pull to refresh");
    expect(env.retry).toHaveBeenCalledOnce();
  });
});

describe("share", () => {
  it("shares the table only after the tick, and checks the list right before", async () => {
    await show();
    await press("Share report");
    await press(TABLE);
    expect(env.request).toHaveBeenLastCalledWith(
      "/companies/c/reports/tasks/rows?from=2026-12-01&to=2026-12-23&snapshot=r1&limit=1",
    );
    expect(host.textContent).toContain("6 tasks due or accepted in this time, 1 to 23 December 2026");
    await press("Share");
    expect(said()).toMatchObject({ kind: "missing", title: "Tick the box first" });
    expect(env.download).not.toHaveBeenCalled();
    await press(TICK);
    await press("Share");
    expect(env.download).toHaveBeenCalledWith(
      "/companies/c/reports/tasks/export?from=2026-12-01&to=2026-12-23&snapshot=r1",
      expect.stringMatching(/^workspace-report-\d+\.csv$/),
    );
    expect(said()).toMatchObject({ kind: "done", title: "File is ready" });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it("shares only a part of the tasks, and wants a new tick for it", async () => {
    await show();
    await press("Share report");
    await press(TABLE);
    await press(TICK);
    await press("Needs help");
    expect(host.textContent).toContain("3 tasks late, blocked or waiting for a review");
    expect(find(TICK)?.getAttribute("aria-checked")).toBe("false");
    await press(TICK);
    await press("Share");
    expect(env.download.mock.calls[0][0]).toContain("snapshot=r1&tab=exceptions");
  });

  it("offers Load again when the list is out of date, then goes on", async () => {
    await show();
    env.request.mockRejectedValueOnce(
      new NativeApiError(409, "snapshot_expired", "Generate a new report summary before continuing."),
    );
    await press("Share report");
    await press(TABLE);
    expect(host.textContent).toContain("The list is out of date.");
    await press("Share");
    expect(said()).toMatchObject({ kind: "missing", detail: "Tap Load again first." });
    await press("Load again");
    expect(env.retry).toHaveBeenCalledOnce();
    env.summary = ready(reportOf("r2"));
    await show();
    expect(host.textContent).not.toContain("The list is out of date.");
    await press(TICK);
    await press("Share");
    expect(env.download.mock.calls[0][0]).toContain("snapshot=r2");
  });

  it("closes and loads the page again when the access changed", async () => {
    await show();
    env.request.mockRejectedValueOnce(new NativeApiError(409, "access_changed", "Task access changed."));
    await press("Share report");
    await press(TABLE);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(env.retry).toHaveBeenCalledOnce();
    expect(env.download).not.toHaveBeenCalled();
  });

  it("stays open with one sentence when the file fails", async () => {
    env.download.mockRejectedValueOnce(new Error("UnableToDownload 500"));
    await show();
    await press("Share report");
    await press(TABLE);
    await press(TICK);
    await press("Share");
    expect(host.textContent).toContain("The file could not be made. Check your internet, then try again.");
    expect(host.textContent).not.toContain("UnableToDownload");
    await press("Share");
    expect(env.download).toHaveBeenCalledTimes(2);
  });

  it("makes the page from the numbers of the screen, without titles of tasks, and deletes it", async () => {
    await show();
    await press("Change time and filters");
    await press("Person, Everyone");
    await press("Dev <Kulkarni>");
    await press("Show the report");
    await press("Share report");
    await press(PAGE);
    await press(TICK);
    await press("Share");
    const { html } = env.print.mock.calls[0][0] as { html: string };
    expect(html).toContain("1 to 23 December 2026");
    expect(html).toContain('<td>Late</td><td class="number">1</td>');
    expect(html).toContain('<td>1 to 6 Dec</td><td class="number">1</td>');
    expect(html).toContain('<td>Finance</td><td class="number">1 of 3</td>');
    expect(html).toContain("Dev &#60;Kulkarni&#62;");
    expect(html).not.toContain("Reconcile receivables");
    expect(env.shareFile).toHaveBeenCalledWith(
      "file:///cache/report.pdf",
      expect.objectContaining({ mimeType: "application/pdf" }),
    );
    expect(env.deleteFile).toHaveBeenCalledOnce();
  });
});

describe("other tools", () => {
  it("opens the pages of the other tools, also when the report fails", async () => {
    env.summary = { ready: false, loading: false, error: "Could not reach Workspace." };
    await show();
    await press("Saved reports, Make them again, or send them automatically");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/report/saved", params: { company: "c" } });
    await press("Ask about tasks");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/report/questions", params: { company: "c" } });
  });

  it("keeps a copy of the days that are over, then opens it", async () => {
    env.capture.mockImplementation(async (_path, _payload, _method, onCommitted) => onCommitted({ snapshotId: "hs_1" }));
    await show();
    await press("Keep a copy of this report, The numbers of a copy do not change later");
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain("1 to 22 December 2026");
    await press("Keep a copy");
    expect(env.capture).toHaveBeenCalledWith(
      "/reports/history/snapshots",
      { request: expect.objectContaining({ from: "2026-12-01", to: "2026-12-22", reportZone: "Asia/Kolkata" }) },
      "POST",
      expect.any(Function),
    );
    expect(env.push).toHaveBeenLastCalledWith({
      pathname: "/report/[id]",
      params: { id: "hs_1", company: "c", kind: "snapshot" },
    });
  });

  it("offers questions only when the server has them", async () => {
    env.ask = { capabilities: { enabled: false, intents: [] } };
    await show();
    expect(find("Ask about tasks")).toBeUndefined();
  });

  it("explains the report of the screen", async () => {
    await show();
    await press("Explain this report");
    expect(host.textContent).toContain("report_explanation: Current month report facts r1");
  });

  it("has no AI help when the server does not offer it", async () => {
    env.explain = false;
    await show();
    expect(host.textContent).not.toContain("Explain this report");
    env.explain = true;
  });
});
