// @vitest-environment happy-dom
// Home as a page: who sees which part, whose data it shows, where each press goes, and the saved copy.
// The cases of the old home/TodayScreen.test.tsx are all here again.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HomeScreen } from "./HomeScreen";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  push: vi.fn(),
  request: vi.fn(),
  refresh: vi.fn(async () => {}),
  setError: vi.fn(),
  frame: {} as { title?: string; onRefresh?: () => void; refreshing?: boolean; saved?: string },
  fontScale: 1,
  strip: null as object | null,
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
// The frame has its own tests. As there, the page shows only with checked access or a saved copy
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: object | null) => !!strip,
  PageFrame: ({ children, before, ...props }: { children: ReactNode; before: ReactNode; title: string; saved: string }) => {
    Object.assign(env.frame, props);
    const { foreground, saved } = env.w as { foreground: boolean; saved: object | null };
    return createElement("main", {}, createElement("h1", {}, props.title), before, foreground || saved ? children : null);
  },
}));
vi.mock("../../client", () => ({
  client: { endpoint: "https://fixture.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {},
}));
vi.mock("../shell/lastCompany", () => ({ phoneValues: { get: async () => null, set: async () => {} } }));
vi.mock("../../execution", () => ({ useExecutionRead: () => ({ ready: false, loading: false }) }));
vi.mock("expo-router", () => ({ router: { push: env.push }, useIsFocused: () => true }));
vi.mock("react-native-svg", () => {
  const part = ({ children }: { children?: ReactNode }) => createElement("i", {}, children);
  return {
    default: part, Circle: part, ClipPath: part, Defs: part, G: part,
    LinearGradient: part, Path: part, Rect: part, Stop: part,
  };
});
vi.mock("react-native-reanimated", async () => {
  const { View } = await import("react-native");
  const fade = { duration: () => undefined };
  return { default: { View }, FadeIn: fade, FadeOut: fade, Easing: { bezierFn: () => (part: number) => part } };
});
vi.mock("../../ui/icons", () => ({
  icons: new Proxy({}, { get: (_target, name) => () => createElement("i", { "data-icon": String(name) }) }),
}));
vi.mock("react-native", async () => ({
  ...(await vi.importActual<typeof import("react-native")>("react-native-web")),
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: env.fontScale }),
  AccessibilityInfo: {
    addEventListener: () => ({ remove() {} }),
    isReduceMotionEnabled: async () => true,
    announceForAccessibility: () => {},
  },
}));

const task = (id: string, more: object = {}) => ({
  id, title: `Task ${id}`, status: "todo", ownerId: "u", reviewerId: "", dueDate: "", deadlineMode: "all_day", dueAt: "", ...more,
});
const tasks = [
  task("own"),
  task("finished", { status: "done", dueDate: "2026-12-10" }),
  task("late", { ownerId: "dev", dueDate: "2026-12-20" }),
];
const work = (role: string) => ({
  company: { id: "c", timezone: "Asia/Kolkata" },
  me: { id: "u", name: "Asha Verma", role },
  people: [{ id: "u", name: "Asha Verma" }, { id: "dev", name: "Dev Kapoor" }],
  financeScope: "company",
  expenses: [{ status: "submitted", createdBy: "dev" }],
  tasks,
});
const workspace = (role = "founder", more: object = {}) => ({
  company: "c",
  session: { user: { id: "u", name: "Asha Verma" }, companies: [] as { id: string; name: string }[] },
  foreground: true,
  appActive: true,
  saved: null,
  error: "",
  policyEpoch: 1, attentionEpoch: 1, recordEpoch: 1,
  refresh: env.refresh,
  setError: env.setError,
  work: work(role),
  ...more,
});
const savedCopy = () => ({
  home: { data: { company: { id: "c", timezone: "Asia/Kolkata" }, me: { id: "u", name: "Asha Verma", role: "member" } }, savedAt: 1, cut: false },
  tasks: { data: { rows: tasks }, savedAt: 1, cut: false },
  inbox: null, calendar: null, chats: null,
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-23T04:50:00Z") });
  vi.clearAllMocks();
  env.strip = null;
  env.w = workspace();
  env.fontScale = 1;
  env.refresh.mockResolvedValue(undefined);
  env.request.mockImplementation(async (path: string) =>
    path.includes("/attention")
      ? { items: [{ id: "a", title: "Approve the plan", sourceKind: "goal", sourceId: "g", kind: "decision", state: "open", canDecide: true, ownerName: "Dev Kapoor" }], hasMore: false }
      : path.includes("/planning")
        ? { weeks: [{ people: [{ id: "dev", name: "Dev Kapoor", remainingHours: 10, recordedCapacity: 40, capacityState: "recorded_positive" }] }] }
        : { occurrences: [], timeZone: "UTC", complete: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const show = async () => {
  await act(async () => root.render(<HomeScreen />));
  await settle();
};
const pull = async () => {
  await act(async () => env.frame.onRefresh?.());
  await settle();
};
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const press = async (label: string) => {
  await act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
};
const titles = () => [...host.querySelectorAll('[role="heading"]')].map((title) => title.textContent);
const NUMBER = "1 of 2 tasks finished this month, 1 to 23 December. See all KPIs";

describe("what each role sees", () => {
  it.each([
    ["founder", ["Needs you now", "Your day", "Late work", "Your team this week"], ["New task", "Expense", "Meeting", "Projects"]],
    ["member", ["My priorities", "Needs you now", "Your day", "My tasks"], ["New task", "Expense", "Meeting", "Projects"]],
    ["finance", ["Needs you now", "Your day"], ["Finance, 1 submitted", "Expense", "Meeting", "Projects"]],
    ["viewer", ["Your day", "Late work", "Your team this week"], ["Projects", "Calendar"]],
  ])("%s", async (role, parts, shortcuts) => {
    env.w = workspace(role);
    await show();
    expect(titles()).toEqual(parts);
    const round = [...host.querySelectorAll('[data-testid^="home-shortcut-"]')].map((one) => one.getAttribute("aria-label"));
    expect(round).toEqual(shortcuts);
    expect(host.textContent?.includes("You can read, but not change.")).toBe(role === "viewer");
    // Right under the picture, above every list: on a phone they must be seen without scrolling
    const last = [...host.querySelectorAll('[data-testid^="home-shortcut-"]')].at(-1)!;
    const list = host.querySelector('[role="heading"]')!;
    expect(last.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("the page", () => {
  it("greets by the clock of the company, and shortly with large text", async () => {
    await show(); // 10:20 in India
    expect(env.frame.title).toBe("Good morning, Asha");
    env.fontScale = 2;
    await show();
    expect(env.frame.title).toBe("Hello, Asha");
  });

  it("counts from the tasks that are there and asks nothing more for the number", async () => {
    await show();
    await press(NUMBER);
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/kpis", params: { company: "c" } });
    const asked = env.request.mock.calls.map(([path]) => String(path));
    expect(asked).toHaveLength(3);
    expect(asked.some((path) => path.includes("/reports"))).toBe(false);
  });

  it("opens the goals from the number for a member, who may not see KPIs", async () => {
    env.w = workspace("member");
    await show();
    await press(NUMBER);
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/goals", params: { company: "c" } });
  });

  it.each([
    ["New task", "/task/new"],
    ["Expense", "/expense/new"],
    ["Meeting", "/meeting/new"],
    ["Projects", "/(tabs)/project-list"],
    ["Calendar", "/calendar"],
    ["Workload", "/workload"],
  ])("%s opens its page in this company", async (label, pathname) => {
    await show();
    await press(label);
    expect(env.push).toHaveBeenLastCalledWith({ pathname, params: { company: "c" } });
  });

  it("opens records in this company", async () => {
    await show();
    await press("Decide: Approve the plan");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/goals/[id]", params: { company: "c", id: "g" } });
    await press("Task late, 3 days late, with Dev");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/task/[id]", params: { company: "c", id: "late" } });
    await press("Dev Kapoor, 10 hours left, 40 hours a week");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/people/[id]", params: { company: "c", id: "dev" } });
  });

  it("shows a member the own open tasks and the way to all of them", async () => {
    env.w = workspace("member");
    await show();
    expect(host.textContent).toContain("Task own");
    expect(host.textContent).not.toContain("Task late");
    await press("See my tasks");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/(tabs)/my-work", params: { company: "c" } });
  });
});

describe("whose data it is", () => {
  it("shows nothing while the access is not checked", async () => {
    await show();
    expect(host.textContent).toContain("Task late");
    env.w = workspace("founder", { foreground: false });
    await show();
    expect(host.textContent).not.toContain("Task late");
  });

  it.each([
    ["another company", { company: "d" }],
    ["another person", { session: { user: { id: "other", name: "Ravi" }, companies: [] } }],
  ])("shows nothing of %s", async (_name, more) => {
    env.w = workspace("founder", more);
    await show();
    expect(host.textContent).not.toContain("Task late");
    expect(find("New task")).toBeNull();
    expect(find("Loading your work")).not.toBeNull();
    expect(env.request).not.toHaveBeenCalled();
  });

  it("shows the saved copy, and asks nothing", async () => {
    env.strip = { state: "off" };
    env.w = workspace("member", { foreground: false, work: null, saved: savedCopy() });
    await show();
    expect(env.frame.saved).toBe("home");
    expect(find(NUMBER)).not.toBeNull();
    expect(host.textContent).toContain("Task own");
    expect(host.textContent).toContain("Your meetings show when you have internet.");
    expect(env.request).not.toHaveBeenCalled();
  });

  it("does not speak of missing internet while only the access is checked", async () => {
    env.w = workspace("member", { foreground: false, work: null, saved: savedCopy() });
    await show();
    expect(host.textContent).toContain("Task own");
    expect(host.textContent).not.toContain("internet");
  });
});

describe("reading again", () => {
  it("reads the work and the lists on pull to refresh", async () => {
    await show();
    await pull();
    expect(env.refresh).toHaveBeenCalledTimes(1);
    expect(env.request).toHaveBeenCalledTimes(6);
    expect(env.frame.refreshing).toBe(false);
  });

  it("tells the error of a refresh and keeps the page", async () => {
    env.refresh.mockRejectedValue(new Error("The server is away. Try again."));
    await show();
    await pull();
    expect(env.setError).toHaveBeenCalledWith("The server is away. Try again.");
    expect(host.textContent).toContain("Task late");
  });

  it("offers Try again when nothing could be loaded", async () => {
    env.w = workspace("founder", { work: null, error: "Down" });
    await show();
    expect(host.textContent).toContain("Your work could not be loaded");
    await press("Try again");
    expect(env.refresh).toHaveBeenCalledTimes(1);
  });
});
