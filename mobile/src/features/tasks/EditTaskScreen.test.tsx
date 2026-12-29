// @vitest-environment happy-dom
// C-TASK-13: locked fields have a sentence, only changes are sent, and typed text stays after a conflict.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keptForms } from "../shell/keepForm";
import type { WorkData, WorkTask } from "../shell/workspaceTypes";
import { EditTaskScreen } from "./EditTaskScreen";
import type { ActCallbacks } from "./useTaskDetail";

const env = vi.hoisted(() => ({
  w: {} as any,
  detail: {} as any,
  say: vi.fn(),
  strip: null as { state: string } | null,
  router: { back: vi.fn(), canGoBack: vi.fn(() => true), dismissTo: vi.fn(), push: vi.fn() },
  held: false,
  leave: (_options: { repeat: () => void }) => {},
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-router", () => ({
  router: env.router,
  usePreventRemove: (held: boolean, callback: typeof env.leave) => {
    env.held = held;
    env.leave = callback;
    return () => {};
  },
}));
vi.mock("../../client", () => ({
  client: { generation: 1, endpoint: "https://x.test", request: vi.fn(async () => ({ templates: [], nextCursor: "" })) },
  NativeApiError: class extends Error {},
}));
vi.mock("../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: { state: string } | null) => strip?.state === "off",
  PageFrame: ({ title, subtitle, children, strip }: any) =>
    createElement("main", {}, createElement("h1", {}, title), createElement("h2", {}, subtitle), children, createElement("footer", {}, strip)),
}));
vi.mock("./useTaskDetail", () => ({ useTaskDetail: () => env.detail }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const Icon = () => null;
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../ui/Sheet", () => ({
  Sheet: ({ open, title, children, actions, onClose }: any) =>
    open ? createElement("section", { role: "dialog", "aria-label": `Sheet ${title}` }, children, actions, createElement("button", { "aria-label": `Close ${title}`, onClick: onClose })) : null,
}));
vi.mock("../../ui/useMotion", () => ({
  useTextSize: () => ({ scale: 1, large: false }),
  useReduceMotion: () => true,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    Keyboard: { dismiss: () => {}, isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

const person = (id: string, name: string, more = {}) => ({
  id, name, title: "", role: "member", departmentId: "d1", managerId: "", active: true, ...more,
});
const task = (more: Partial<WorkTask> = {}): WorkTask => ({
  id: "t", code: "SCH-1005", title: "Check the panels", description: "All of them", version: 3, status: "in_progress",
  ownerId: "dev", reviewerId: "priya", createdBy: "me", requiresApproval: true, departmentId: "d1", priority: "medium",
  deadlineMode: "all_day", dueDate: "2026-12-20", dueAt: "", dueTimezone: "", originalDueAt: "",
  originalDueDate: "2026-12-20", attachments: [], checklist: [{ id: "a", text: "Count them", done: true }], tags: ["Site"],
  ...more,
});

let root: Root;
let host: HTMLElement;
let answer: (on: ActCallbacks) => void;
const save = vi.fn(async (_task: WorkTask, _change: unknown, on: ActCallbacks = {}) => {
  answer(on);
  return { kind: "saved" };
});

const show = async (now: WorkTask | null = task(), role = "founder", more = {}, assignmentOptions?: WorkData["taskAssignments"]) => {
  const me = person("me", "Rohan Mehta", { role });
  env.w = {
    company: "c", foreground: true, session: { user: { id: "me" } }, refresh: vi.fn(),
    work: {
      me, company: { id: "c", timezone: "Asia/Kolkata" },
      people: [me, person("dev", "Dev Kulkarni"), person("priya", "Priya Menon")],
      departments: [{ id: "d1", name: "Finance" }], projects: [], tasks: [],
      taskAssignments: assignmentOptions,
    },
  };
  env.detail = { task: now, people: [], loading: false, failure: null, busy: false, load: vi.fn(), act: save, ...more };
  await act(async () => root.render(<EditTaskScreen id="t" />));
};
const find = (label: string) => {
  const all = [...host.querySelectorAll<HTMLElement>("[aria-label]")];
  return (
    all.findLast((one) => one.getAttribute("aria-label") === label) ??
    all.findLast((one) => one.getAttribute("aria-label")!.startsWith(`${label},`))
  );
};
const press = (label: string) =>
  act(async () => {
    vi.setSystemTime(Date.now() + 500);
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const write = (label: string, words: string) =>
  act(async () => {
    const field = find(label) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const note = () => host.querySelector("footer")!.textContent;
const title = () => (find("Task title") as HTMLInputElement).value;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T06:00:00Z") });
  vi.clearAllMocks();
  keptForms.clear();
  env.strip = null;
  answer = (on) => on.committed?.();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("starts with the values of the task and sends only what changed", async () => {
  await show();
  expect(title()).toBe("Check the panels");
  expect(note()).toContain("Nothing changed");
  expect(env.held).toBe(false);
  await press("Save changes");
  expect(save).not.toHaveBeenCalled();
  await write("Task title", "Check all panels");
  await press("High");
  expect(note()).toContain("2 changes");
  expect(env.held).toBe(true);
  await press("Save changes");
  expect(save).toHaveBeenCalledOnce();
  expect(save.mock.calls[0][1]).toEqual({ title: "Check all panels", priority: "high" });
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "done", title: "Changes saved" }));
  expect(env.router.back).toHaveBeenCalledOnce();
  expect(keptForms.unsaved).toBe(false);
});

it("changes the owner and department together after filtering the owner list", async () => {
  await show(task(), "founder", {}, {
    departments: [{ id: "d1", name: "Finance" }, { id: "sales", name: "Sales" }],
    owners: [
      { id: "dev", name: "Dev Kulkarni", departmentId: "d1", reviewerId: "" },
      { id: "new-sales", name: "Sales Specialist", departmentId: "sales", reviewerId: "" },
    ],
  });
  await press("Department, project and links");
  await press("Department, Finance");
  await press("Sales");
  await press("Save changes");
  expect(save).not.toHaveBeenCalled();
  await press("Accountable owner");
  expect(find("Dev Kulkarni")).toBeUndefined();
  await press("Sales Specialist");
  await press("Save changes");
  expect(save.mock.calls[0][1]).toEqual({ ownerId: "new-sales", departmentId: "sales" });
});

it("asks for the reason only when the deadline changes", async () => {
  await show();
  expect(find("Why does the deadline change?")).toBeUndefined();
  await press("In a week");
  expect(note()).toContain("Reason is missing");
  await press("Save changes");
  expect(save).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Write why the deadline changes.");
  expect(host.textContent).toContain("Why does the deadline change?");
  await write("Why does the deadline change?", "The glass is late");
  await press("Save changes");
  expect(save.mock.calls[0][1]).toMatchObject({ dueDate: "2026-12-31", deadlineChangeReason: "The glass is late" });
});

it("shows a field that this person cannot change as text with a sentence", async () => {
  await show(task({ ownerId: "me", createdBy: "priya" }), "member");
  expect(find("Task title, Check the panels, Only the person who gave you this task can change this.")).toBeTruthy();
  expect(find("Accountable owner, Rohan Mehta, Only your manager can change this.")).toBeTruthy();
  await press("Review and people");
  expect(find("Reviewer, Priya Menon, Only your manager can change this.")).toBeTruthy();
  expect(find("Independent approval, Needed before it is completed, Only your manager can change this.")).toBeTruthy();
  await press("Plan and effort");
  expect(host.textContent).toContain("The checklist counts the progress.");
  expect(host.querySelector('[data-testid="task-row-effort"]')).not.toBeNull();
});

it("renames and removes a check, and keeps the tick", async () => {
  await show(task({ checklist: [{ id: "a", text: "Count", done: true }, { id: "b", text: "Photo", done: false }] }));
  await press("The work");
  await press("Checklist");
  await press("Rename Count");
  await write("Text of this check", "Count them all");
  await press("Remove Photo");
  await press("Done");
  await press("Save changes");
  expect(save.mock.calls[0][1]).toEqual({ checklist: [{ id: "a", text: "Count them all", done: true }] });
});

it("stays on the checklist when a written check is too long to be added", async () => {
  await show(task({ checklist: [] }));
  await press("The work");
  await press("Checklist");
  await write("Add a check", "a".repeat(501));
  await press("Close Checklist");
  expect(host.textContent).toContain("This check is not added yet. Make it shorter or clear it.");
  await write("Add a check", "Count");
  await press("Close Checklist");
  await press("Save changes");
  expect(save.mock.calls[0][1]).toMatchObject({ checklist: [{ text: "Count", done: false }] });
});

it("keeps what was typed when somebody else changed the task, shows the rest new, and saves again", async () => {
  answer = (on) => on.changed?.("");
  await show();
  await write("Task title", "My title");
  await press("Save changes");
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ title: "Someone changed this task" }));
  await show(task({ version: 4, title: "Their title", ownerId: "priya", reviewerId: "dev" }));
  expect(title()).toBe("My title");
  expect(host.textContent).toContain("Somebody else changed this task.");
  expect(host.textContent).toContain("Somebody else changed this to: Their title. Your change is still here.");
  expect(find("Accountable owner, required, Priya Menon")).toBeTruthy();
  expect(note()).toContain("1 change");
  answer = (on) => on.committed?.();
  await press("Save changes");
  expect(save.mock.calls[1][0].version).toBe(4);
  expect(save.mock.calls[1][1]).toEqual({ title: "My title" });
});

it("keeps the form after a failure, and Try again sends it", async () => {
  answer = (on) => on.failed?.(Object.assign(new Error("x"), { status: 0 }), false);
  await show();
  await write("Task title", "My title");
  await press("Save changes");
  const [message] = env.say.mock.calls.at(-1)!;
  expect(message).toMatchObject({ kind: "failed", title: "Changes not saved" });
  expect(title()).toBe("My title");
  await act(async () => message.action.onPress());
  expect(save).toHaveBeenCalledTimes(2);
  env.strip = { state: "off" };
  await show();
  await press("Save changes");
  expect(save).toHaveBeenCalledTimes(2);
});

it("asks before it throws the changes away", async () => {
  await show();
  await write("Task title", "My title");
  const repeat = vi.fn();
  await act(async () => env.leave({ repeat }));
  expect(repeat).not.toHaveBeenCalled();
  await press("Leave");
  expect(repeat).toHaveBeenCalledOnce();
  expect(keptForms.unsaved).toBe(false);
});

it("offers Open again on a finished task, and says who has no right", async () => {
  await show(task({ status: "done" }));
  expect(host.textContent).toContain("This task is finished");
  await press("Open again");
  await press("Open again");
  expect(save.mock.calls[0][1]).toEqual({ status: "in_progress" });
  await show(task({ createdBy: "priya" }), "viewer");
  expect(host.textContent).toContain("You cannot change this task");
});

it("keeps nothing after the access is gone", async () => {
  await show();
  await write("Task title", "Secret");
  await show(null, "founder", { failure: Object.assign(new Error("x"), { status: 404 }) });
  expect(host.textContent).toContain("You cannot open this task");
  expect(keptForms.unsaved).toBe(false);
});

it("has the typed text again after the page was closed, but not for another person or company", async () => {
  await show();
  await write("Task title", "Check all panels");
  await act(async () => root.render(null));
  await show();
  expect(title()).toBe("Check all panels");
  expect(note()).toContain("1 change");
  await act(async () => root.render(null));
  keptForms.clear(); // what the change of company, person or rights does
  await show();
  expect(title()).toBe("Check the panels");
  expect(note()).toContain("Nothing changed");
});
