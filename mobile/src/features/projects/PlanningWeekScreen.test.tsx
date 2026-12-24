// @vitest-environment happy-dom
// C-PROJ-07: the week with one failed source and with very large text.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PlanningWeekScreen } from "./PlanningWeekScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  read: {} as any,
  calendar: {} as any,
  strip: null as null | { state: string },
  fontScale: 1,
  say: vi.fn(),
  push: vi.fn(),
  client: { generation: 1 },
}));
vi.mock("expo-router", () => ({ router: { push: env.push }, useIsFocused: () => true }));
vi.mock("../../client", () => ({
  client: env.client,
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../execution", () => ({ useExecutionRead: () => env.read }));
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../meetings/useMeetingCalendar", () => ({ useMeetingCalendar: () => env.calendar }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({
  useConnection: () => ({ strip: env.strip, retry: async () => {} }),
  openNetworkSettings: async () => {},
}));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: unknown) => !!strip,
  PageFrame: ({ actions = [], subtitle, children }: any) =>
    createElement(
      "main",
      {},
      createElement("p", { id: "subtitle" }, subtitle),
      actions.map((one: any) =>
        createElement("button", { key: one.testID, "aria-label": one.label, onClick: one.onPress }),
      ),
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
    useWindowDimensions: () => ({ width: 360, height: 800, scale: 2, fontScale: env.fontScale }),
    RefreshControl: ({ onRefresh, children }: { onRefresh: () => void; children?: ReactNode }) =>
      createElement("div", {}, createElement("button", { "aria-label": "Pull to refresh", onClick: onRefresh }), children),
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const LONG = "Check the reinforcement drawings of the second basement with the structural consultant";
const task = (id: string, title: string, status = "todo") => ({
  id, title, status, ownerId: "dev", dueDate: "2026-12-25", deadlineMode: "all_day", dueAt: "",
});
const meeting = (id: string, title: string, day: string, recurring = false) => ({
  id, meetingId: `m-${id}`, title, startAt: `${day}T11:00:00Z`, endAt: `${day}T11:30:00Z`, state: "scheduled", recurring,
});
const agenda = (more: Record<string, unknown> = {}) => ({
  data: {
    complete: true,
    timezone: "Asia/Kolkata",
    tasks: [task("t1", LONG), task("t2", "Order steel", "blocked")],
    milestones: [{
      id: "s", projectId: "p", projectName: "Phoenix Tower", title: "Slab pour", state: "draft", dueDate: "2026-12-28",
      deadlineMode: "all_day", dueAt: "",
    }],
  },
  ready: true, loading: false, denied: false, error: undefined, retry: vi.fn(),
  ...more,
});
const calendar = (more: Record<string, unknown> = {}) => ({
  calendar: {
    occurrences: [meeting("o1", "Site review", "2026-12-24"), meeting("o2", "Weekly call", "2026-12-26", true)],
    complete: true,
    timeZone: "Asia/Kolkata",
  },
  error: "", loading: false, retry: vi.fn(async () => {}), load: vi.fn(async () => {}),
  ...more,
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T09:00:00Z") });
  vi.clearAllMocks();
  env.strip = null;
  env.fontScale = 1;
  env.read = agenda();
  env.calendar = calendar();
  env.w = {
    company: "c", foreground: true, policyEpoch: 1, session: { user: { id: "me" } }, refresh: vi.fn(async () => {}),
    work: { readBasis: "one", company: { id: "c", timezone: "Asia/Kolkata" }, people: [{ id: "dev", name: "Dev Kulkarni" }] },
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

const show = () => act(async () => root.render(<PlanningWeekScreen />));
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].find((one) => one.getAttribute("aria-label") === label);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    // Two taps close together are one double tap
    await vi.advanceTimersByTimeAsync(500);
  });
const rows = () =>
  [...host.querySelectorAll('[data-testid^="planning-"][aria-label]')]
    .filter((row) => row.getAttribute("data-testid") !== "planning-week")
    .map((row) => row.getAttribute("aria-label"));

const TASKS = [`Order steel, Blocked, Dev Kulkarni`, `${LONG}, Dev Kulkarni`];

it("lists seven days with meetings, tasks and milestones, and says which days are empty", async () => {
  await show();
  expect(host.querySelector("#subtitle")?.textContent).toBe("The next seven days");
  for (const title of ["Today, Thursday 24", "Friday 25", "Saturday 26", "Sunday 27", "Monday 28", "Tuesday 29", "Wednesday 30"])
    expect(host.textContent).toContain(title);
  expect(rows()).toHaveLength(5);
  expect(rows()).toEqual(expect.arrayContaining([
    "Site review, 4:30 to 5:00 pm", ...TASKS, "Weekly call, 4:30 to 5:00 pm", "Slab pour, Phoenix Tower, All day",
  ]));
  expect(host.textContent?.split("Nothing planned")).toHaveLength(4); // 27, 29 and 30
  for (const icon of ["meetings", "repeat", "blocked", "emojiSite"])
    expect(host.querySelector(`[data-icon="${icon}"]`), icon).toBeTruthy();
});

it("opens the meeting, the task, the milestone and Check the plan", async () => {
  await show();
  await press("Site review, 4:30 to 5:00 pm");
  await press(TASKS[0]);
  await press("Slab pour, Phoenix Tower, All day");
  await press("Check the plan");
  expect(env.push.mock.calls.map(([to]) => to)).toEqual([
    { pathname: "/meeting/[id]", params: { company: "c", id: "m-o1", occurrence: "o1" } },
    { pathname: "/task/[id]", params: { company: "c", id: "t2" } },
    { pathname: "/milestone/[id]", params: { company: "c", id: "s", project: "p" } },
    { pathname: "/planning", params: { company: "c", check: "1" } },
  ]);
});

it("keeps the tasks when the meetings fail, names the missing part and cuts nothing at 200% text", async () => {
  env.fontScale = 2;
  env.calendar = calendar({ calendar: null, error: "Failed" });
  await show();
  expect(rows()).toEqual(expect.arrayContaining(TASKS));
  expect(host.textContent).toContain("The meetings could not be loaded. You see only the tasks.");
  // A day can have a meeting that is not here
  expect(host.textContent).not.toContain("Nothing planned");
  const title = [...host.querySelectorAll<HTMLElement>("*")].find((one) => !one.children.length && one.textContent === LONG)!;
  expect(title).toBeTruthy();
  expect(title.style.webkitLineClamp || "").toBe("");
  expect(getComputedStyle(title).textOverflow || "").not.toBe("ellipsis");
  await press("Load the meetings again");
  expect(env.calendar.retry).toHaveBeenCalledOnce();
});

it("keeps the meetings when the tasks fail", async () => {
  env.read = agenda({ data: undefined, ready: false, error: "Failed" });
  await show();
  expect(rows()).toHaveLength(2);
  expect(host.textContent).toContain("The tasks could not be loaded. You see only the meetings.");
  await press("Load the tasks again");
  expect(env.read.retry).toHaveBeenCalledOnce();
});

it("works with a server without milestones", async () => {
  delete (env.read.data as { milestones?: unknown }).milestones;
  await show();
  expect(rows()).toHaveLength(4);
});

it("is loading, empty, failed, and without internet", async () => {
  env.read = agenda({ data: undefined, ready: false, loading: true });
  await show();
  expect(find("Loading the next seven days")).toBeTruthy();
  env.read = agenda({ data: { complete: true, timezone: "Asia/Kolkata", tasks: [] } });
  env.calendar = calendar({ calendar: { occurrences: [], complete: true, timeZone: "Asia/Kolkata" } });
  await show();
  expect(host.textContent).toContain("Tasks and meetings of the next seven days stand here.");
  expect(host.textContent).not.toContain("Friday 25");

  await act(async () => root.unmount());
  root = createRoot(host);
  env.read = agenda({ data: undefined, ready: false, error: "Failed" });
  env.calendar = calendar({ calendar: null, error: "Failed" });
  await show();
  expect(host.textContent).toContain("We could not load the planning");
  await press("Try again");
  expect(env.read.retry).toHaveBeenCalledOnce();
  expect(env.calendar.retry).toHaveBeenCalledOnce();
  env.strip = { state: "off" };
  await show();
  expect(host.textContent).toContain("Planning needs internet");
});

it("reads tasks and meetings again when pulled down, and tells a failure", async () => {
  env.w.refresh.mockRejectedValueOnce(new Error("Failed"));
  await show();
  await press("Pull to refresh");
  expect(env.w.refresh).toHaveBeenCalledWith("tasks");
  expect(env.calendar.load).toHaveBeenCalledWith(true);
  expect(env.say.mock.calls.at(-1)?.[0]).toMatchObject({ kind: "failed", action: { label: "Try again" } });
});
