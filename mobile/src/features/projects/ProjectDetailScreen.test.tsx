// @vitest-environment happy-dom
// The project page: numbers, dates, rights and states. C-PROJ-05: no sparkles icon when AI is off.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectDetailScreen } from "./ProjectDetailScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  project: {} as any,
  milestones: {} as any,
  ai: { capabilities: undefined as any },
  strip: null as null | { state: string },
  say: vi.fn(),
  push: vi.fn(),
  setParams: vi.fn(),
  client: { generation: 1 },
}));
vi.mock("expo-router", () => ({ router: { push: env.push, setParams: env.setParams }, useIsFocused: () => true }));
vi.mock("../../client", () => ({
  client: env.client,
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../execution", () => ({
  useExecutionRead: (path: string) => (path.endsWith("/milestones") ? env.milestones : env.project),
}));
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../../useReportQuestionCapabilities", () => ({ useReportQuestionCapabilities: () => env.ai }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({
  useConnection: () => ({ strip: env.strip, retry: async () => {} }),
  openNetworkSettings: async () => {},
}));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: unknown) => !!strip,
  PageFrame: ({ actions = [], title, subtitle, floating, onRefresh, children }: any) =>
    createElement(
      "main",
      {},
      createElement("h1", {}, title),
      createElement("p", { id: "subtitle" }, subtitle),
      createElement("button", { "aria-label": "Pull to refresh", onClick: onRefresh }),
      actions.map((one: any) =>
        createElement("button", { key: one.testID, "aria-label": one.label, onClick: one.onPress }),
      ),
      children,
      floating,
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
    Keyboard: { isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const answer = (data?: unknown, more: Record<string, unknown> = {}) => ({
  data, ready: !!data, loading: false, denied: false, error: undefined, retry: vi.fn(), ...more,
});
const detail = (more: Record<string, unknown> = {}, canEdit = true, summary = { total: 3, accepted: 1 }) => ({
  project: {
    id: "p1", version: 7, name: " Phoenix Tower ", description: "", ownerId: "arjun", departmentId: "eng",
    memberIds: ["arjun", "meera"], status: "active", startDate: "2026-11-02", dueDate: "2027-01-30", ...more,
  },
  canEdit,
  summary: { label: "authorized tasks", ...summary },
});
const milestone = (id: string, title: string, state: string, dueDate: string) => ({
  id, title, state, dueDate, deadlineMode: "all_day", dueAt: "", dueTimezone: "",
});
const task = (id: string, status: string, dueDate: string) => ({
  id, title: `Task ${id}`, projectId: "p1", status, dueDate, ownerId: "meera", reviewerId: "", deadlineMode: "all_day",
});
const person = (id: string, name: string, role = "member") => ({ id, name, role, active: true, departmentId: "eng", managerId: "" });
const workspace = (role = "founder") => ({
  company: "c",
  foreground: true,
  policyEpoch: 1,
  session: { user: { id: "me" } },
  refresh: vi.fn(async () => {}),
  work: {
    readBasis: "one",
    me: person("me", "Me", role),
    company: { id: "c", timezone: "Asia/Kolkata" },
    people: [person("me", "Me", role), person("arjun", "Arjun Shah"), person("meera", "Meera Iyer")],
    departments: [{ id: "eng", name: "Engineering" }],
    tasks: [
      task("done", "done", "2026-12-01"),
      task("late", "todo", "2026-12-20"),
      task("stuck", "blocked", "2026-12-29"),
      { ...task("other", "todo", "2026-12-20"), projectId: "p2" },
    ],
  },
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.strip = null;
  env.ai = { capabilities: { enabled: true, projectChat: true } };
  env.w = workspace();
  env.project = answer(detail());
  env.milestones = answer({ milestones: [] });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = (opened?: string) =>
  act(async () => root.render(<ProjectDetailScreen id="p1" milestone={opened} />));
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
const labels = (testId: string) =>
  [...host.querySelectorAll(`[data-testid="${testId}"]`)].map((row) => row.getAttribute("aria-label"));
const milestonePage = (id: string) => ({ pathname: "/milestone/[id]", params: { company: "c", id } });

describe("what the page says", () => {
  it("shows how far the project is, its dates and its facts", async () => {
    await show();
    expect(host.querySelector("h1")?.textContent).toBe("Phoenix Tower");
    expect(host.querySelector("#subtitle")?.textContent).toBe("Project, 33% done");
    expect(host.textContent).toContain("Started 2 November");
    expect(host.textContent).toContain("Ends 30 January 2027");
    for (const fact of [
      "Tasks accepted, 1 of 3", "Status, Active", "Late tasks, 1", "Blocked tasks, 1", "Owner, Arjun Shah",
      "Department, Engineering", "Team, Arjun Shah, Meera Iyer",
    ])
      expect(find(fact), fact).toBeTruthy();
  });

  it("works without a start date, an end date and tasks", async () => {
    env.project = answer(detail({ startDate: undefined, dueDate: "" }, true, { total: 0, accepted: 0 }));
    env.w.work.tasks = [];
    await show();
    expect(host.querySelector("#subtitle")?.textContent).toBe("Project");
    expect(host.textContent).toContain("No tasks yet");
    expect(host.textContent).toContain("No end date");
    expect(host.textContent).not.toContain("Started");
    expect(host.querySelector('[role="progressbar"]')).toBeNull();
  });

  it("says when the end date is over", async () => {
    env.project = answer(detail({ dueDate: "2026-12-10" }));
    await show();
    expect(host.textContent).toContain("Past its end date, 10 December");
  });

  it("does not count late tasks when some tasks are not on the phone", async () => {
    env.project = answer(detail({}, true, { total: 9, accepted: 1 }));
    await show();
    expect(host.textContent).not.toContain("Late tasks");
  });

  it("lists only the tasks of this project, the next open one first, and opens one", async () => {
    await show();
    expect(labels("task-row").map((label) => label?.split(",")[0])).toEqual(["Task late", "Task stuck", "Task done"]);
    await press(labels("task-row")[0]!);
    expect(env.push).toHaveBeenCalledWith({ pathname: "/task/[id]", params: { id: "late", company: "c" } });
  });

  it("names the state of each milestone in words, and opens it", async () => {
    env.milestones = answer({ milestones: [
      milestone("m1", "Foundation", "accepted", "2026-12-01"),
      milestone("m2", "Slab pour", "in_review", "2026-12-28"),
      milestone("m3", "Roof", "draft", "2026-12-18"),
    ] });
    await show();
    expect(labels("project-milestone")).toEqual([
      "Foundation, Accepted, 1 December", "Slab pour, In review, Monday 28 December", "Roof, Open, Late, 18 December",
    ]);
    await press("Slab pour, In review, Monday 28 December");
    expect(env.push.mock.calls).toEqual([[milestonePage("m2")]]);
  });

  it("has no part for milestones without milestones, and says when they fail", async () => {
    await show();
    expect(host.textContent).not.toContain("Milestones");
    env.milestones = answer(undefined, { error: "Failed" });
    await show();
    expect(labels("task-row")).toHaveLength(3);
    await press("Load the milestones again");
    expect(env.milestones.retry).toHaveBeenCalledOnce();
  });
});

describe("what a person may do", () => {
  it("opens the pages for the project, its dates and a new milestone", async () => {
    await show();
    await press("Edit project");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/project-form", params: { company: "c", id: "p1" } });
    await press("More");
    await press("Move dates, See what changes before you save");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/move-dates", params: { company: "c", project: "p1" } });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    await press("More");
    await press("New milestone");
    expect(env.push).toHaveBeenLastCalledWith({
      pathname: "/milestone/[id]", params: { company: "c", id: "new", project: "p1" },
    });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(env.push).toHaveBeenCalledTimes(3);
  });

  it("offers Move dates without the right to change the project, but not Edit or New milestone", async () => {
    env.project = answer(detail({}, false));
    await show();
    expect(find("Edit project")).toBeUndefined();
    await press("More");
    expect(find("Move dates, See what changes before you save")).toBeTruthy();
    expect(find("New milestone")).toBeUndefined();
  });

  it("starts a new task in this project", async () => {
    await show();
    await press("New task");
    expect(env.push).toHaveBeenCalledWith({ pathname: "/task/new", params: { company: "c", project: "p1" } });
  });

  it("offers a viewer nothing that changes something", async () => {
    env.w = workspace("viewer");
    env.project = answer(detail({}, false));
    await show();
    for (const label of ["New task", "Edit project", "More"]) expect(find(label), label).toBeUndefined();
    expect(labels("task-row")).toHaveLength(3);
  });

  it("has Ask AI for this project, and no sparkles icon when AI is off", async () => {
    await show();
    await press("Ask AI about this project");
    expect(env.push).toHaveBeenCalledWith({ pathname: "/ai-chat", params: { company: "c", project: "p1" } });
    env.ai = { capabilities: { enabled: false, projectChat: true } };
    await show();
    expect(find("Ask AI about this project")).toBeUndefined();
  });

  it("has no chat, meeting or call button while the server links none", async () => {
    await show();
    for (const label of ["Open chat", "Meeting", "Call group"]) expect(host.textContent).not.toContain(label);
  });
});

describe("states", () => {
  it("keeps the page and the open menu while the project is read again, and drops both when it is refused", async () => {
    await show();
    await press("More");
    env.project = answer(undefined, { loading: true });
    await show();
    expect(host.querySelector("h1")?.textContent).toBe("Phoenix Tower");
    expect(find("New milestone")).toBeTruthy();
    env.project = answer(undefined, { denied: true, error: "Gone" });
    await show();
    expect(host.textContent).not.toContain("Phoenix");
    expect(host.textContent).toContain("This project is not available to you");
    expect(find("New milestone")).toBeUndefined();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(find("New task")).toBeUndefined();
  });

  it("is loading, then failed, then without internet", async () => {
    env.project = answer(undefined, { loading: true });
    await show();
    expect(find("Loading the project")).toBeTruthy();
    env.project = answer(undefined, { error: "Failed" });
    await show();
    expect(host.textContent).toContain("We could not load the project");
    await press("Try again");
    expect(env.project.retry).toHaveBeenCalledOnce();
    env.strip = { state: "off" };
    await show();
    expect(host.textContent).toContain("This project needs internet");
  });

  it("opens the milestone of a link once, and only the project when it is not there any more", async () => {
    await show("m9");
    expect(env.push).not.toHaveBeenCalled();
    env.milestones = answer({ milestones: [milestone("m9", "Roof", "draft", "2027-01-18")] });
    await show("m9");
    expect(env.push.mock.calls).toEqual([[milestonePage("m9")]]);
    // The address forgets it: coming back from the milestone shows the project
    expect(env.setParams.mock.calls).toEqual([[{ milestone: "" }]]);
    await show();
    expect(env.push).toHaveBeenCalledOnce();
  });

  it("tells it when pulling down fails", async () => {
    env.w.refresh.mockRejectedValueOnce(new Error("Failed"));
    await show();
    await press("Pull to refresh");
    expect(env.w.refresh).toHaveBeenCalledWith("tasks");
    expect(env.say.mock.calls.at(-1)?.[0]).toMatchObject({ kind: "failed", action: { label: "Try again" } });
  });
});
