// @vitest-environment happy-dom
// C-TASK-06: rows, groups and states of the task list. C-TASK-07: the filter sheet. C-TASK-18: sharing the list.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import type { AppMessage } from "../shell/messages";
import { TaskListScreen } from "./TaskListScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  say: vi.fn(),
  push: vi.fn(),
  share: vi.fn(),
  client: { generation: 1 },
}));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("../../client", () => ({
  client: env.client,
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ actions = [], floating, children }: any) =>
    createElement(
      "main",
      {},
      actions.map((one: any) =>
        createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress }),
      ),
      children,
      floating,
    ),
}));
vi.mock("./useTaskFile", () => ({ useShareTasks: () => ({ busy: false, share: env.share }) }));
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
    RefreshControl: ({ refreshing, onRefresh, children }: any) =>
      createElement(
        "div",
        {},
        createElement("button", { "aria-label": "Pull to refresh", "data-refreshing": String(refreshing), onClick: onRefresh }),
        children,
      ),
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
  reviewerId: "boss",
  dueDate: "2026-12-26",
  code: `T-${id}`,
  ...more,
});
const person = (id: string, name: string, more = {}) => ({
  id, name, role: "member", departmentId: "d1", managerId: "", active: true, ...more,
});
const workspace = (role = "manager", tasks: unknown[] = everyKind) => {
  const me = person("me", "Rohan Mehta", { role });
  return {
    company: "c",
    foreground: true,
    saved: null,
    error: "",
    policyEpoch: 1,
    session: { user: { id: "me" } },
    refresh: vi.fn(async () => {}),
    retryCompanyAccess: vi.fn(async () => {}),
    work: {
      readBasis: "one",
      me,
      company: { id: "c", timezone: "Asia/Kolkata" },
      people: [me, person("dev", "Dev Kulkarni", { managerId: "me" }), person("boss", "Aditi Rao")],
      departments: [{ id: "d1", name: "Finance" }],
      projects: [{ id: "p1", name: "Phoenix" }],
      tasks,
    },
  };
};
const everyKind = [
  task("1", "Reconcile receivables", { status: "in_progress", dueDate: "2026-12-21" }),
  task("2", "Answer the client", { status: "blocked" }),
  task("3", "Load test report", { status: "in_review", reviewerId: "me", dueDate: "2026-12-30" }),
  task("4", "Plan the store", { status: "backlog", dueDate: "2027-02-01" }),
  task("5", "Clean the yard", { ownerId: "me", dueDate: "", projectId: "p1" }),
  task("6", "Old drawing", { status: "cancelled" }),
  task("7", "Paint the frame", { status: "done" }),
];

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.client.generation = 1;
  env.w = workspace();
  env.share.mockImplementation(async (_tasks: unknown, beforePage?: () => void) => {
    beforePage?.();
    return { shared: true };
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = (start?: "mine" | "all" | "review") => act(async () => root.render(<TaskListScreen start={start} />));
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
const rows = () =>
  [...host.querySelectorAll('[data-testid="task-row"]')].map((row) => row.getAttribute("aria-label"));
const headers = () => [...host.querySelectorAll('[role="heading"], h1, h2')].map((one) => one.textContent);
const said = () => env.say.mock.calls.at(-1)?.[0] as AppMessage;

describe("rows", () => {
  it("speaks each task as one sentence: title, status, date, person", async () => {
    await show();
    expect(rows()).toEqual([
      "Reconcile receivables, In progress, 3 days late, Dev Kulkarni",
      "Answer the client, Blocked, Sat 26 Dec, Dev Kulkarni",
      "Load test report, In review, Wed 30 Dec, Dev Kulkarni",
      "Plan the store, Backlog, Mon 1 Feb 2027, Dev Kulkarni",
      "Clean the yard, To do, No date, You",
    ]);
    expect(headers()).toEqual(["Late", "Next 7 days", "Later", "No date", "Finished"]);
  });

  it("gives every status its own shape and a word that is seen", async () => {
    await show();
    await press("Show 2 finished tasks");
    const looks = [...host.querySelectorAll('[data-testid="task-row"]')].map((row) => row.querySelector("i")?.getAttribute("data-icon"));
    expect(looks).toHaveLength(7);
    expect(new Set(looks).size).toBe(7);
    for (const word of ["In progress", "Blocked", "In review", "Backlog", "To do", "Cancelled", "Done"])
      expect(host.textContent).toContain(word);
  });

  it("opens a task and a new task", async () => {
    await show();
    await press("Answer the client, Blocked, Sat 26 Dec, Dev Kulkarni");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/task/[id]", params: { id: "2", company: "c" } });
    await press("New task");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/task/new", params: { company: "c" } });
  });
});

describe("views", () => {
  it("has the same number on the switch as rows in the list", async () => {
    await show();
    expect(rows()).toHaveLength(5);
    expect(find("All 5")?.getAttribute("aria-checked")).toBe("true");
    await press("To review 1");
    expect(rows()).toEqual(["Load test report, In review, Wed 30 Dec, Dev Kulkarni"]);
  });

  it("opens with My tasks from its own address", async () => {
    await show("mine");
    expect(find("My tasks")?.getAttribute("aria-checked")).toBe("true");
    expect(rows()).toHaveLength(2);
  });

  it("shows the assigner and groups My tasks by company date without losing the due date or finished work", async () => {
    env.w = workspace("member", [
      task("mine", "Prepare site report", {
        ownerId: "me",
        assignment: { kind: "self_created", at: "2026-12-23T18:31:00Z" },
      }),
      task("handoff", "Confirm delivery date", {
        ownerId: "me",
        status: "blocked",
        assignment: { kind: "person", byName: "Aditi Rao", at: "2026-12-23T18:29:00Z" },
      }),
      task("repeat", "Update the register", {
        ownerId: "me",
        status: "done",
        assignment: { kind: "automation", at: "2026-12-22T07:00:00Z" },
      }),
      task("old", "Older imported task", { ownerId: "me" }),
    ]);
    await show("mine");
    expect(rows()).toContain("Prepare site report, To do, Sat 26 Dec, You, Self-created");
    expect(rows()).toContain("Confirm delivery date, Blocked, Sat 26 Dec, You, Assigned by Aditi Rao");
    expect(rows()).toContain("Older imported task, To do, Sat 26 Dec, You, Assignment not recorded");
    expect(headers()).toEqual(["Today", "Yesterday", "22 Dec 2026", "Assignment date not recorded"]);
    expect(rows()).toContain("Update the register, Done, Sat 26 Dec, You, Workspace automation");
    await press("Filters");
    await press("Standard view");
    await press("Show tasks");
    expect(headers()).toContain("Finished");
    await press("Filters");
    await press("Assignment date");
    await press("Show tasks");
    expect(headers()).toEqual(["Today", "Yesterday", "22 Dec 2026", "Assignment date not recorded"]);
    expect(rows()).toContain("Update the register, Done, Sat 26 Dec, You, Workspace automation");
    await press("Filters");
    await press("Blocked");
    await press("Show tasks");
    expect(headers()).toEqual(["Yesterday"]);
    expect(rows()).toHaveLength(1);
    await press("All 1");
    expect(headers()).toEqual(["Next 7 days"]);
    expect(rows()).toEqual(["Confirm delivery date, Blocked, Sat 26 Dec, You"]);
  });

  it("keeps the filters while the data is away for a moment, and forgets them with a new right", async () => {
    await show();
    await press("Late only");
    env.w = { ...env.w, foreground: false };
    await show();
    env.w = { ...env.w, foreground: true };
    await show();
    expect(find("Late only")?.getAttribute("aria-checked")).toBe("true");
    env.w = { ...env.w, work: { ...env.w.work, readBasis: "two" } };
    await show();
    expect(find("Late only")?.getAttribute("aria-checked")).toBe("false");
  });
});

describe("filters", () => {
  it("shows only late tasks and all of them again", async () => {
    await show();
    await press("Late only");
    expect(rows()).toHaveLength(1);
    expect(find("Filters, 1 set")).toBeTruthy();
    await press("Late only");
    expect(rows()).toHaveLength(5);
  });

  it("sets the three switches, shows the number on the chip, and clears them", async () => {
    await show();
    await press("Filters");
    await press("Blocked");
    await press("This week");
    await press("My team");
    await press("Show tasks");
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(host.textContent).toContain("Filters 3");
    expect(rows()).toEqual(["Answer the client, Blocked, Sat 26 Dec, Dev Kulkarni"]);
    await press("Filters, 3 set");
    await press("Clear all filters");
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(rows()).toHaveLength(5);
  });

  it("does not offer My team to a member", async () => {
    env.w = workspace("member");
    await show();
    await press("Filters");
    expect(find("Me")).toBeTruthy();
    expect(find("My team")).toBeUndefined();
  });

  it("finds a cancelled task with the exact status", async () => {
    await show();
    await press("Filters");
    await press("More filters");
    await press("Exact status, Any status");
    await press("Cancelled");
    await press("Show tasks");
    expect(rows()).toEqual(["Old drawing, Cancelled, Sat 26 Dec, Dev Kulkarni"]);
    expect(find("Show 1 finished tasks")).toBeUndefined();
  });

  it("sorts by title without the groups of dates", async () => {
    await show();
    await press("Filters");
    await press("Sort by, Deadline");
    await press("Title");
    await press("Show tasks");
    expect(headers()).toEqual(["By title", "Finished"]);
    expect(rows()[0]).toMatch(/^Answer the client/);
    expect(find("Filters")).toBeTruthy();
  });
});

describe("states", () => {
  it("offers a new task in an empty company, and only words to a viewer", async () => {
    env.w = workspace("manager", []);
    await show();
    expect(headers()).toEqual(["No tasks yet"]);
    env.w = workspace("viewer", []);
    await show();
    expect(headers()).toEqual(["No tasks yet"]);
    expect(find("New task")).toBeUndefined();
  });

  it("says that nothing waits for a review", async () => {
    env.w = workspace("manager", [task("1", "A")]);
    await show("review");
    expect(headers()).toEqual(["Nothing to review"]);
  });

  it("offers Clear when no task matches", async () => {
    env.w = workspace("manager", [task("1", "A")]);
    await show();
    await press("Late only");
    expect(headers()).toEqual(["No task matches these filters"]);
    await press("Clear");
    expect(rows()).toHaveLength(1);
  });

  it("is loading, then failed with Try again", async () => {
    env.w = { ...workspace(), work: null };
    await show();
    expect(find("Loading your tasks")).toBeTruthy();
    env.w = { ...env.w, error: "The server has a problem." };
    await show();
    expect(headers()).toEqual(["We could not load your tasks"]);
    await press("Try again");
    expect(env.w.refresh).toHaveBeenCalledWith("tasks");
  });

  it("shows saved tasks without the buttons that need the server", async () => {
    env.w = {
      ...workspace(),
      foreground: false,
      work: null,
      saved: {
        home: { data: { company: { id: "c", timezone: "UTC" }, me: { id: "me", name: "Rohan", role: "manager" } } },
        tasks: { data: { rows: [{ id: "s", title: "Saved task", status: "todo", dueDate: "2026-12-24" }] }, cut: false },
      },
    };
    await show();
    expect(rows()).toEqual(["Saved task, To do, Today"]);
    expect(find("New task")).toBeUndefined();
    expect(find("More for tasks")).toBeUndefined();
    await press("Pull to refresh");
    expect(env.w.retryCompanyAccess).toHaveBeenCalledOnce();
  });
});

describe("pull to refresh", () => {
  it("reads the tasks again", async () => {
    await show();
    await press("Pull to refresh");
    expect(env.w.refresh).toHaveBeenCalledWith("tasks");
    expect(find("Pull to refresh")?.dataset.refreshing).toBe("false");
    expect(env.say).not.toHaveBeenCalled();
  });

  it("keeps the list and offers Try again without internet", async () => {
    await show();
    env.w.refresh.mockRejectedValueOnce(new NativeApiError(0, "network", "Failed"));
    await press("Pull to refresh");
    expect(said()).toMatchObject({ kind: "failed", title: "No internet", action: { label: "Try again" } });
    expect(rows()).toHaveLength(5);
  });

  it("says nothing when the company changed meanwhile", async () => {
    await show();
    env.w.refresh.mockImplementationOnce(async () => {
      env.client.generation = 2;
      throw new Error("Late answer");
    });
    await press("Pull to refresh");
    expect(env.say).not.toHaveBeenCalled();
  });
});

describe("more for tasks", () => {
  const shareRow = (words: string) => `Share this list as a file, A table with ${words}, as the list shows them now`;

  it("shares exactly the tasks that are shown, in their order", async () => {
    await show();
    await press("Filters");
    await press("Blocked");
    await press("Show tasks");
    await press("More for tasks");
    await press(shareRow("1 task"));
    expect(env.share).toHaveBeenCalledWith([everyKind[1]], expect.any(Function));
    expect(said()).toMatchObject({ kind: "done", title: "File is ready", detail: "It has 1 task." });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  // Found on the emulator: the page came back from the share page with the menu still open
  it("closes the menu before the share page of the phone opens", async () => {
    let menuAtShare: Element | null | undefined;
    env.share.mockImplementation(async (_tasks: unknown, beforePage: () => void) => {
      await act(async () => beforePage());
      menuAtShare = host.querySelector('[role="dialog"]');
      return { shared: true };
    });
    await show();
    await press("More for tasks");
    await press(shareRow("5 tasks"));
    expect(menuAtShare).toBeNull();
    expect(said()).toMatchObject({ kind: "done", title: "File is ready" });
  });

  it("leaves the closed group out", async () => {
    await show();
    await press("More for tasks");
    await press(shareRow("5 tasks"));
    expect(env.share.mock.calls[0][0].map(({ id }: { id: string }) => id)).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("stays open and offers Try again when the file cannot be shared", async () => {
    env.share.mockResolvedValue({ shared: false, error: new Error("Sharing is unavailable on this device.") });
    await show();
    await press("More for tasks");
    await press(shareRow("5 tasks"));
    expect(said()).toMatchObject({ kind: "failed", title: "List not shared", detail: "Sharing is unavailable on this device." });
    await act(async () => said().action?.onPress());
    expect(env.share).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it("does not make an empty file", async () => {
    env.w = workspace("manager", []);
    await show();
    await press("More for tasks");
    await press(shareRow("0 tasks"));
    expect(env.share).not.toHaveBeenCalled();
    expect(said()).toMatchObject({ kind: "missing", title: "No tasks to share" });
  });

  it("opens the pages for the import and for the templates, and closes", async () => {
    await show();
    await press("More for tasks");
    await press("Add tasks from a file, Up to 200 tasks from a table");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/task/import", params: { company: "c" } });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    await press("More for tasks");
    await press("Task templates, Use, make or change a template");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/task/templates", params: { company: "c" } });
  });

  it("lets a viewer share, but not import or change templates", async () => {
    env.w = workspace("viewer");
    await show();
    await press("More for tasks");
    expect(find(shareRow("5 tasks"))).toBeTruthy();
    expect(host.textContent).not.toContain("Add tasks from a file");
    expect(host.textContent).not.toContain("Task templates");
  });
});
