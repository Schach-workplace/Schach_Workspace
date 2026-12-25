// @vitest-environment happy-dom
// C-TASK-08: the page in all 7 statuses. C-TASK-09: change the status. C-TASK-10: submit and what is missing.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keptForms } from "../shell/keepForm";
import type { WorkTask } from "../shell/workspaceTypes";
import { statusForm } from "./ChangeStatusSheet";
import { TaskDetailScreen } from "./TaskDetailScreen";
import type { ActCallbacks, TaskDetail } from "./useTaskDetail";

const env = vi.hoisted(() => ({
  w: {} as any,
  say: vi.fn(),
  request: vi.fn(),
  router: { push: vi.fn(), dismissTo: vi.fn() },
  extras: { sources: [] as any[], aiOffered: false },
  files: { phase: "none", file: null, failure: "", cameraOff: false, add: vi.fn(), send: vi.fn(), discard: vi.fn(), closeCameraOff: vi.fn() },
  allowed: undefined as boolean | undefined,
  openSettings: vi.fn(),
}));
vi.mock("expo-router", () => ({ router: env.router }));
vi.mock("../../client", () => ({ client: { generation: 1, request: env.request } }));
vi.mock("../ai/localhelp/LocalHelp", () => ({
  LocalHelp: ({ choices }: any) => createElement("p", {}, `AI with ${choices.length} choices`),
}));
vi.mock("../inbox/TaskBlockers", () => ({ TaskBlockers: () => null }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ title, subtitle, actions = [], strip, children }: any) =>
    createElement(
      "main", {},
      createElement("h1", {}, title), createElement("h2", {}, subtitle),
      actions.map((one: any) =>
        createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress })),
      children,
      createElement("footer", {}, strip),
    ),
}));
vi.mock("./useTaskExtras", () => ({ useTaskExtras: () => env.extras }));
vi.mock("./useTaskFiles", () => ({
  useTaskFiles: (_w: unknown, _task: unknown, { allowed }: { allowed: boolean }) => {
    env.allowed = allowed;
    return env.files;
  },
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
    Linking: { openSettings: env.openSettings },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const person = (id: string, name: string, role = "member") => ({
  id, name, role, departmentId: "d1", managerId: "", active: true,
});
const base = {
  id: "t", code: "SCH-1005", title: "Check the panels", description: "All of them", version: 3, status: "in_progress",
  ownerId: "me", reviewerId: "priya", createdBy: "priya", createdAt: "2026-12-03T06:00:00Z", requiresApproval: true,
  departmentId: "d1", projectId: "p1", priority: "high", deadlineMode: "all_day", dueDate: "2026-12-21", dueAt: "",
  dueTimezone: "", originalDueAt: "", originalDueDate: "2026-12-21", attachments: [],
  checklist: [{ id: "a", text: "Count them", done: true }, { id: "b", text: "Take a photo", done: true }],
} as WorkTask;

let detail: TaskDetail;
let answer: (on: ActCallbacks) => void;
let root: Root;
let host: HTMLElement;
const save = vi.fn(async (_task: WorkTask, _change: unknown, on: ActCallbacks = {}) => {
  answer(on);
  return { kind: "saved" } as const;
});
const tick = vi.fn();

const show = (more: Partial<WorkTask> = {}, role = "member", onReview?: () => void) => {
  const me = person("me", "Dev Kulkarni", role);
  env.w = {
    company: "c", foreground: true, session: { user: { id: "me" } }, conversations: [], refresh: vi.fn(async () => {}),
    work: {
      me, people: [me, person("priya", "Priya Menon"), person("ana", "Ananya Nair")],
      company: { id: "c", timezone: "Asia/Kolkata" },
      departments: [{ id: "d1", name: "Finance" }], projects: [{ id: "p1", name: "Phoenix" }],
      tasks: [{ id: "w1", title: "Order the glass", status: "todo" }, { id: "w2", title: "Old one", status: "done" }],
    },
  };
  return act(async () =>
    root.render(<TaskDetailScreen task={{ ...base, ...more }} detail={detail} onReview={onReview} />));
};
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label));
const press = (label: string) =>
  act(async () => {
    // An open sheet lies over the page
    const button = all(label).filter((one) => one.closest('[role="dialog"]')).at(-1) ?? all(label).at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(500);
  });
const write = (label: string, words: string) =>
  act(async () => {
    const field = all(label).at(-1) as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const strip = () => host.querySelector("footer")!.textContent;
const changes = () => save.mock.calls.map(([, change]) => change);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  keptForms.clear();
  env.extras = { sources: [], aiOffered: false };
  answer = (on) => on.committed?.();
  detail = {
    task: null, people: [], loading: false, error: "", failure: null, setError: vi.fn(), busy: false,
    load: vi.fn(async () => {}), act: save, tick,
  } as unknown as TaskDetail;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("the page", () => {
  it.each([
    ["backlog", "Backlog", "Submit for review"],
    ["todo", "To do", "Submit for review"],
    ["in_progress", "In progress", "Submit for review"],
    ["blocked", "Blocked", "Submit for review"],
    ["in_review", "In review", "Take back"],
    ["done", "Done", "Open again"],
    ["cancelled", "Cancelled", "Open again"],
  ])("has the word and the next step in %s", async (status, word, step) => {
    await show({ status });
    expect(all(`Status: ${word}`).length).toBeGreaterThan(0);
    expect(strip()).toContain(step);
    const closed = status === "done" || status === "cancelled";
    expect(all("Edit")).toHaveLength(closed ? 0 : 1);
    expect(env.allowed).toBe(status !== "done");
    // Everything else of a task stays in reach
    for (const label of ["Open comments and history", "Show linked tasks", "Show the logged time"])
      expect(all(label)).toHaveLength(1);
  });

  it("shows the facts in words", async () => {
    await show({ checklist: [], progress: 40 });
    for (const words of ["Due 21 Dec, 3 days late", "Owner, Dev Kulkarni", "Priority, High", "Progress, 40%", "Project, Phoenix"])
      expect(all(words)).toHaveLength(1);
    expect(host.textContent).toContain("Task, SCH-1005");
    expect(all("First deadline")).toHaveLength(0);
    expect(all("From chat")).toHaveLength(0);
    expect(all("AI help with this task")).toHaveLength(0);
  });

  it("counts the checks that are done", async () => {
    const checks = [true, false, true, false].map((done, at) => ({ id: `${at}`, text: `Check ${at}`, done }));
    await show({ checklist: checks, progress: 50 });
    expect(all("Checklist, 2 of 4 done")).toHaveLength(1);
    expect(all("Progress,")).toHaveLength(0);
  });

  it("shows a moved deadline with its reason, the chat it came from, and AI only when it is offered", async () => {
    env.extras = {
      sources: [{ state: "available", conversationId: "r", messageId: "m", conversationTitle: "Site" }], aiOffered: true,
    };
    await show({ originalDueDate: "2026-12-18", deadlineChangeReason: "Glass is late" });
    expect(all("First deadline, 18 Dec")).toHaveLength(1);
    expect(all("Why the deadline moved, Glass is late")).toHaveLength(1);
    await press("Open chat Site");
    expect(env.router.push).toHaveBeenCalledWith({
      pathname: "/chat/[id]", params: { id: "r", company: "c", messageId: "m" },
    });
    await press("Ask AI about this task");
    expect(host.textContent).toContain("AI with 1 choices");
  });

  it("shows what is blocking it", async () => {
    await show({ status: "blocked", blockerReason: "No glass" });
    expect(host.textContent).toContain("What is blocking it");
    expect(host.textContent).toContain("No glass");
  });

  it("opens the pages for editing and comments", async () => {
    await show();
    await press("Edit");
    await press("Open comments and history");
    expect(env.router.push.mock.calls.map(([to]) => to)).toEqual([
      { pathname: "/task/edit", params: { id: "t", company: "c" } },
      { pathname: "/task/activity", params: { id: "t", company: "c" } },
    ]);
  });

  it("shows the linked tasks in groups, and opens one", async () => {
    env.request.mockResolvedValue({
      nodes: [
        {
          id: "w1", code: "SCH-1", title: "Order the glass", status: "todo", ownerId: "ana",
          currentCommitment: { deadlineMode: "all_day", dueDate: "2026-12-28", dueAt: "" },
          originalCommitment: { deadlineMode: "all_day", dueDate: "2026-12-26", dueAt: "" },
        },
      ],
      edges: [{ from: "w1", to: "t" }], nextCursor: "",
    });
    await show();
    await press("Show linked tasks");
    expect(host.textContent).toContain("Must be finished first");
    expect(host.textContent).toContain("Only tasks you may open are shown.");
    await press("Order the glass, To do, Ananya Nair, due 28 Dec, First 26 Dec");
    expect(env.router.push).toHaveBeenCalledWith({ pathname: "/task/[id]", params: { id: "w1", company: "c" } });
  });

  it("offers Try again when the linked tasks did not load, and says when there are none", async () => {
    env.request.mockRejectedValueOnce(Object.assign(new Error("x"), { status: 0 }));
    env.request.mockResolvedValue({ nodes: [], edges: [], nextCursor: "" });
    await show();
    await press("Show linked tasks");
    expect(host.textContent).toContain("The linked tasks did not load");
    await press("Try again");
    expect(host.textContent).toContain("No linked tasks");
  });

  it("lets a viewer only look", async () => {
    await show({ ownerId: "ana" }, "viewer");
    expect(host.textContent).toContain("You can look at this task, but not change it.");
    expect(strip()).toBe("");
    for (const label of ["Edit", "Add photo", "Log time", "Add file"]) expect(all(label)).toHaveLength(0);
    expect(host.querySelector('[role="checkbox"]')).toBeNull();
    expect(host.textContent).toContain("Ananya Nair ticks these.");
  });

  it("leads the reviewer back to the decision", async () => {
    const back = vi.fn();
    await show({ status: "in_review", ownerId: "ana", createdBy: "ana", reviewerId: "me" }, "member", back);
    expect(strip()).toContain("Waiting for your review");
    await press("Review");
    expect(back).toHaveBeenCalledOnce();
  });
});

describe("the checklist", () => {
  it("saves a tick, and offers Try again after a failure", async () => {
    await show({ checklist: [{ id: "a", text: "Count them", done: false }] });
    await press("Count them");
    expect(tick).toHaveBeenCalledWith({ a: true }, expect.anything());
    await act(async () => tick.mock.calls[0][1].failed(Object.assign(new Error("x"), { status: 0 }), { a: true }));
    const [message] = env.say.mock.calls[0];
    expect(message).toMatchObject({ kind: "failed", title: "Not saved", detail: "Check your connection." });
    message.action.onPress();
    expect(tick).toHaveBeenCalledTimes(2);
  });
});

describe("Change status", () => {
  const open = () => press("Status: In progress. Change");

  it("needs a reason for Blocked", async () => {
    await show();
    await open();
    await press("Blocked");
    await press("Save as Blocked");
    expect(save).not.toHaveBeenCalled();
    expect(all("What is blocking it?").at(-1)?.getAttribute("aria-label")).toContain("Write what is blocking it.");
    await write("What is blocking it?", " No glass ");
    await press("Save as Blocked");
    expect(changes()).toEqual([{ status: "blocked", blockerReason: "No glass" }]);
    expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Status saved", detail: "This task is now Blocked." });
    expect(keptForms.has(statusForm("c", "t"))).toBe(false);
  });

  it("asks once before Cancelled, and not before Backlog", async () => {
    await show();
    await open();
    await press("Backlog");
    await press("Save as Backlog");
    expect(changes()).toEqual([{ status: "backlog" }]);
    await open();
    await press("Cancelled");
    await press("Save as Cancelled");
    expect(changes()).toHaveLength(1);
    expect(host.textContent).toContain("Cancel this task?");
    await press("Cancel task");
    expect(changes()).toEqual([{ status: "backlog" }, { status: "cancelled" }]);
  });

  it("keeps the reason after a failure", async () => {
    answer = (on) => on.failed?.(Object.assign(new Error("x"), { status: 500 }), false);
    await show();
    await open();
    await press("Blocked");
    await write("What is blocking it?", "No glass");
    await press("Save as Blocked");
    const [message] = env.say.mock.calls[0];
    expect(message).toMatchObject({ kind: "failed", title: "Status not saved", action: { label: "Try again" } });
    await open();
    expect((all("What is blocking it?").at(-1) as HTMLTextAreaElement).value).toBe("No glass");
    answer = (on) => on.committed?.();
    await press("Save as Blocked");
    expect(changes()).toHaveLength(2);
    expect(keptForms.has(statusForm("c", "t"))).toBe(false);
  });

  it("says when somebody else was faster", async () => {
    answer = (on) => on.changed?.("");
    await show();
    await open();
    await press("To do");
    await press("Save as To do");
    expect(env.say).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Someone changed this task", detail: "Look at it again." }));
  });
});

describe("the next step", () => {
  it("sends a task for review and goes back to Tasks", async () => {
    await show();
    expect(strip()).toContain("Ready to send");
    await press("Submit for review");
    expect(changes()).toEqual([{ status: "in_review" }]);
    expect(env.say).toHaveBeenCalledWith({
      kind: "done", title: "Sent for review", detail: "You will get the answer in your Inbox.",
    });
    expect(env.router.dismissTo).toHaveBeenCalledWith({ pathname: "/(tabs)/work", params: { company: "c" } });
  });

  it.each([
    ["an open check", { checklist: [{ id: "b", text: "Photo", done: false }] }, "1 check left", "Finish the last check first"],
    ["another task", { dependencies: ["w1", "w2"] }, "Waiting for 1 other task", "Waiting for Order the glass"],
    ["no reviewer", { reviewerId: "" }, "Ready to send", "This task has no reviewer"],
  ])("says what is missing: %s", async (_what, more, note, title) => {
    await show(more);
    expect(strip()).toContain(note);
    await press("Submit for review");
    expect(save).not.toHaveBeenCalled();
    expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "missing", title }));
  });

  it("uses the reason of the server when it knows more", async () => {
    answer = (on) => on.failed?.(Object.assign(new Error("Complete every checklist item first."), { status: 422 }), false);
    await show();
    await press("Submit for review");
    expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "missing", title: "Finish every check first" }));
  });

  it("completes a task without approval and stays on the page", async () => {
    await show({ requiresApproval: false });
    await press("Complete task");
    expect(changes()).toEqual([{ status: "done" }]);
    expect(env.router.dismissTo).not.toHaveBeenCalled();
  });

  it("opens the task again when Try again comes from a card of a closed page", async () => {
    answer = (on) => on.away?.();
    await show({ requiresApproval: false });
    await press("Complete task");
    expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ title: "Not sent again yet" }));
    expect(env.router.dismissTo).toHaveBeenCalledWith({ pathname: "/task/[id]", params: { id: expect.any(String), company: "c" } });
  });

  it("takes a task back, and asks once before it opens again", async () => {
    await show({ status: "in_review" });
    expect(strip()).toContain("Waiting for Priya Menon");
    await press("Take back");
    await show({ status: "done" });
    await press("Open again");
    expect(changes()).toHaveLength(1);
    expect(host.textContent).toContain("Open this task again?");
    await press("Open again");
    expect(changes()).toEqual([{ status: "in_progress" }, { status: "in_progress" }]);
  });
});
