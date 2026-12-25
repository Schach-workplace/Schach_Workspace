// @vitest-environment happy-dom
// C-TASK-16: honest signs, all files, no empty quote, and no Send back without a reason. Also the list of requests.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keptForms } from "../shell/keepForm";
import type { WorkTask } from "../shell/workspaceTypes";
import { ReviewListScreen, waitingWords } from "./ReviewListScreen";
import { TaskReviewScreen } from "./TaskReviewScreen";
import type { ActCallbacks, TaskDetail } from "./useTaskDetail";
import { reviewForm } from "./useTaskReview";

const env = vi.hoisted(() => ({
  w: {} as any,
  say: vi.fn(),
  router: { push: vi.fn(), dismissTo: vi.fn() },
  openSettings: vi.fn(),
}));
vi.mock("expo-router", () => ({ router: env.router }));
vi.mock("../../client", () => ({ client: { generation: 1, request: vi.fn() } }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ title, subtitle, strip, children }: any) =>
    createElement("main", {}, createElement("h1", {}, title), createElement("h2", {}, subtitle), children, strip),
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

const task = {
  id: "t", code: "SCH-1002", title: "Weekly note", description: "", version: 3, status: "in_review", ownerId: "dev",
  reviewerId: "me", requiresApproval: true, attachments: [], checklist: [{ id: "a", text: "One", done: true }],
} as unknown as WorkTask;
const file = (id: string) => ({ id, fileName: `${id}.pdf`, size: 1024, uploadedBy: "dev" });
const person = (id: string, name: string, role = "member") => ({ id, name, role, departmentId: "d1", managerId: "", active: true });

let answer: (on: ActCallbacks) => void;
let root: Root;
let host: HTMLElement;
const accept = vi.fn(async (on: ActCallbacks = {}) => (answer(on), { kind: "saved" as const }));
const sendBack = vi.fn(async (_reason: string, on: ActCallbacks = {}) => (answer(on), { kind: "saved" as const }));
const onDetails = vi.fn();
const detail = { people: [], load: vi.fn(async () => {}) } as unknown as TaskDetail;

const show = (more: Partial<WorkTask> = {}) =>
  act(async () =>
    root.render(
      <TaskReviewScreen
        task={{ ...task, ...more }}
        detail={detail}
        review={{ canReview: true, busy: false, decide: vi.fn(), accept, sendBack }}
        onDetails={onDetails}
      />,
    ));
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
const write = (words: string) =>
  act(async () => {
    const field = all("What should change?").at(-1) as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  answer = (on) => on.committed?.();
  const me = person("me", "Priya Menon");
  env.w = {
    company: "c", foreground: true, conversations: [], refresh: vi.fn(async () => {}),
    work: {
      me, people: [me, person("dev", "Dev Kulkarni")], company: { id: "c", timezone: "Asia/Kolkata" },
      activities: [], tasks: [task], expenses: [],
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

describe("the review page", () => {
  it("is green only for what is really there", async () => {
    await show({ attachments: [file("a")] });
    expect(host.textContent).toContain("Every step is finished");
    expect(host.textContent).toContain("Proof is attached");
    await show({ checklist: [] });
    expect(host.textContent).toContain("No checklist");
    expect(host.textContent).toContain("No proof attached");
    expect(host.querySelector('[data-icon="done"]')).toBeNull();
    await show({ checklist: [{ id: "a", text: "One", done: false }] });
    expect(host.textContent).toContain("1 step is still open");
    expect(host.textContent).not.toMatch(/[“”"]/); // no quote before BE-TASK-01
  });

  it("says when the task was sent, only when the history knows it", async () => {
    await show();
    expect(host.textContent).toContain("Dev Kulkarni");
    expect(host.textContent).not.toContain("today");
    env.w.work.activities = [
      { id: "1", taskId: "t", userId: "dev", action: "task_updated", detail: "status: todo → in_review", createdAt: "2026-12-24T06:00:00Z" },
    ];
    await show();
    expect(host.textContent).toContain("Dev Kulkarni, today");
  });

  it("knows the sentence that the server writes now", async () => {
    env.w.work.activities = [{
      id: "1", taskId: "t", userId: "dev", action: "task_updated", createdAt: "2026-12-24T06:00:00Z",
      detail: "Status changed from In progress to In review. Checklist updated.",
    }];
    await show();
    expect(host.textContent).toContain("Dev Kulkarni, today");
  });

  it("tells a leader whose decision it is", async () => {
    await show();
    expect(host.textContent).toContain("Waiting for your review");
    await show({ reviewerId: "dev", ownerId: "me" });
    expect(host.textContent).toContain("Waiting for Dev Kulkarni");
    expect(all("Accept work")).toHaveLength(1);
  });

  it("shows every file, and opens one", async () => {
    await show({ attachments: ["a", "b", "c", "d", "e"].map(file) });
    expect(host.querySelectorAll('[data-testid="task-file"]')).toHaveLength(5);
    await press("e.pdf");
    expect(env.router.push).toHaveBeenCalledWith({ pathname: "/task/proof", params: { id: "t", company: "c", file: "e" } });
  });

  it("accepts the work and goes to the list", async () => {
    await show();
    await press("Accept work");
    expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Work accepted", detail: "The owner can see it now." });
    expect(env.router.dismissTo).toHaveBeenCalledWith({ pathname: "/task/review-list", params: { company: "c" } });
  });

  it("stays and offers Try again when nothing was accepted", async () => {
    answer = (on) => on.failed?.(Object.assign(new Error("x"), { status: 0 }), false);
    await show();
    await press("Accept work");
    expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "failed", title: "Work not accepted" }));
    expect(env.router.dismissTo).not.toHaveBeenCalled();
  });

  it("needs a reason to send back", async () => {
    await show();
    await press("Send back");
    await press("Send back");
    expect(sendBack).not.toHaveBeenCalled();
    await write("The photo is dark");
    await press("Send back");
    expect(sendBack.mock.calls[0][0]).toBe("The photo is dark");
    expect(env.say).toHaveBeenCalledWith({
      kind: "refused", title: "Sent back", detail: "The owner can see what to change.",
    });
  });

  it("counts the typed reason as unsaved until it is sent", async () => {
    await show();
    await press("Send back");
    await write("Add the photo");
    expect(keptForms.has(reviewForm("c", "t"))).toBe(true);
    await press("Send back");
    expect(sendBack).toHaveBeenCalledOnce();
    expect(keptForms.unsaved).toBe(false);
  });

  it("keeps the reason when it was not sent", async () => {
    answer = (on) => on.failed?.(Object.assign(new Error("x"), { status: 0 }), false);
    await show();
    await press("Send back");
    await write("The photo is dark");
    await press("Send back");
    expect(host.textContent).toContain("Not sent back. Check your connection.");
    expect((all("What should change?").at(-1) as HTMLTextAreaElement).value).toBe("The photo is dark");
  });

  it("leads to all details and to the comments", async () => {
    await show();
    await press("All details of this task");
    expect(onDetails).toHaveBeenCalledOnce();
    await press("Comments and history");
    expect(env.router.push).toHaveBeenCalledWith({ pathname: "/task/activity", params: { id: "t", company: "c" } });
  });
});

describe("the list of requests", () => {
  const list = () => act(async () => root.render(<ReviewListScreen />));

  it("has only what waits for this person", async () => {
    env.w.work.tasks = [
      task,
      { ...task, id: "own", title: "My own", ownerId: "me" },
      { ...task, id: "other", title: "For another", reviewerId: "dev" },
      { ...task, id: "open", title: "Not ready", status: "todo" },
    ];
    await list();
    expect(host.querySelectorAll('[data-testid="review-task"]')).toHaveLength(1);
    expect(host.textContent).toContain("1 task is waiting for you");
    await press("Weekly note, Dev Kulkarni");
    expect(env.router.push).toHaveBeenCalledWith({ pathname: "/task/[id]", params: { id: "t", company: "c" } });
  });

  it("has expenses only for people who may approve them", async () => {
    const expense = {
      id: "x", title: "Safety training", status: "submitted", createdBy: "dev", departmentId: "d1",
      amountMinor: 1_250_000, currency: "INR",
    };
    env.w.work.tasks = [];
    env.w.work.expenses = [expense];
    await list();
    expect(host.textContent).toContain("Nothing to review");
    env.w.work = { ...env.w.work, me: { ...env.w.work.me, role: "founder" } };
    await list();
    expect(host.textContent).toContain("₹12,500.00");
    await press("Safety training");
    expect(env.router.push).toHaveBeenCalledWith({ pathname: "/expense/[id]", params: { id: "x", company: "c" } });
  });

  it("counts in words", () => {
    expect([waitingWords(4, 1), waitingWords(1, 0), waitingWords(0, 1), waitingWords(0, 0)]).toEqual([
      "4 tasks are waiting for you", "1 task is waiting for you", "1 expense is waiting for you", "",
    ]);
  });
});
