// @vitest-environment happy-dom
// C-TASK-15: comments, the request for an update, and the history in simple words.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keptForms } from "../shell/keepForm";
import type { WorkTask } from "../shell/workspaceTypes";
import { TaskActivityScreen } from "./TaskActivityScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  detail: {} as any,
  request: vi.fn(),
  say: vi.fn(),
  strip: null as { state: string } | null,
  router: { push: vi.fn(), dismissTo: vi.fn() },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("expo-router", () => ({ router: env.router }));
vi.mock("../../client", () => ({ client: { generation: 1, request: env.request } }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: { state: string } | null) => strip?.state === "off",
  PageFrame: ({ title, children, strip }: any) =>
    createElement("main", {}, createElement("h1", {}, title), children, createElement("footer", {}, strip)),
}));
vi.mock("./useTaskDetail", () => ({ useTaskDetail: () => env.detail, readTask: vi.fn() }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const Icon = () => null;
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../ui/Avatar", () => ({ Avatar: () => null }));
vi.mock("../../ui/Sheet", () => ({
  Sheet: ({ open, title, children, actions, error }: { open: boolean; title: string; children?: ReactNode; actions?: ReactNode; error?: string }) =>
    open ? createElement("section", { role: "dialog", "aria-label": `Sheet ${title}` }, children, error, actions) : null,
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

const person = (id: string, name: string, role = "member") => ({
  id, name, role, departmentId: "d1", managerId: "", active: true,
});
const comment = (id: string, userId: string, body: string, createdAt: string) => ({ id, userId, body, createdAt });
const line = (id: string, action: string, detail: string, createdAt: string, taskId = "t") => ({
  id, taskId, userId: "dev", action, detail, createdAt,
});
const task = (more: Partial<WorkTask> = {}) =>
  ({
    id: "t", code: "SCH-1005", title: "Check the panels", version: 1, status: "in_progress", ownerId: "dev",
    reviewerId: "me", createdBy: "me", departmentId: "d1", comments: [], ...more,
  }) as WorkTask;

let root: Root;
let host: HTMLElement;
const show = async (now: WorkTask | null = task(), { role = "founder", activities = [] as object[], ...more } = {}) => {
  const me = person("me", "Rohan Mehta", role);
  env.w = {
    company: "c", foreground: true, session: { user: { id: "me" } }, refresh: vi.fn(),
    work: { me, people: [me, person("dev", "Dev Kulkarni")], company: { id: "c", timezone: "Asia/Kolkata" }, tasks: [], activities },
  };
  env.detail = {
    task: now, people: [{ id: "old", name: "Ira Shah" }], loading: false, failure: null, load: vi.fn(async () => {}), ...more,
  };
  await act(async () => root.render(<TaskActivityScreen id="t" />));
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
    const field = find(label) as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.request.mockReset().mockResolvedValue({});
  env.strip = null;
  keptForms.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("shows the comments with name, time and the decision of the reviewer", async () => {
  await show(
    task({
      comments: [
        comment("2", "me", "[request changes] The photo is dark.", "2026-12-23T11:00:00Z"),
        comment("1", "old", "Started today", "2026-12-22T06:00:00Z"),
      ],
    }),
  );
  const words = [...host.querySelectorAll('[data-testid="task-comment"]')].map((one) => one.textContent);
  expect(words).toEqual([
    "Ira Shah22 Dec, 11:30 amStarted today",
    "Rohan Mehta23 Dec, 4:30 pmSent backThe photo is dark.",
  ]);
});

it("sends a comment, and keeps the words when that failed", async () => {
  await show();
  expect(host.textContent).toContain("Share an update or ask a question.");
  await press("Send the comment");
  expect(host.textContent).toContain("Write the comment first.");
  expect(env.request).not.toHaveBeenCalled();
  await write("Write a comment", "Looks good");
  env.request.mockRejectedValueOnce(Object.assign(new Error("Not now."), { status: 422 }));
  await press("Send the comment");
  const [message] = env.say.mock.calls.at(-1)!;
  expect(message).toMatchObject({ kind: "failed", title: "Comment not sent", detail: "Not now." });
  expect((find("Write a comment") as HTMLTextAreaElement).value).toBe("Looks good");
  await act(async () => message.action.onPress());
  expect(env.request).toHaveBeenLastCalledWith("/companies/c/tasks/t/comments", "POST", { body: "Looks good" });
  expect((find("Write a comment") as HTMLTextAreaElement).value).toBe("");
  expect(keptForms.unsaved).toBe(false);
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "done", title: "Comment sent" }));
});

it("sends nothing without internet", async () => {
  env.strip = { state: "off" };
  await show();
  await write("Write a comment", "Looks good");
  await press("Send the comment");
  expect(env.request).not.toHaveBeenCalled();
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ title: "No internet" }));
});

it("asks the owner for an update with a sentence that can be changed", async () => {
  await show();
  await press("Ask for an update");
  await write("Message to Dev", "Is the glass there?");
  await press("Send");
  expect(env.request).toHaveBeenCalledWith("/companies/c/tasks/t/nudge", "POST", { message: "Is the glass there?" });
  expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Asked for an update", detail: "Dev gets it in the Inbox." });
  expect(find("Sheet Ask for an update")).toBeUndefined();
  await show(task({ ownerId: "me" }));
  expect(find("Ask for an update")).toBeUndefined();
});

it("lets a viewer only read", async () => {
  await show(task(), { role: "viewer" });
  expect(find("Write a comment")).toBeUndefined();
  expect(find("Send the comment")).toBeUndefined();
  expect(find("Ask for an update")).toBeUndefined();
  expect(host.textContent).toContain("You can read the comments, but not write one.");
});

it("tells the history in simple words, the newest first, and says what is not on the phone", async () => {
  const activities = [
    line("a", "task_updated", "Changed checklist, ownerId.", "2026-12-21T06:00:00Z"),
    line("b", "review_request_changes", "[request changes] Too dark", "2026-12-22T06:00:00Z"),
    line("c", "time_logged", "Logged 2 hours on 2026-12-20.", "2026-12-23T06:00:00Z", "other"),
  ];
  await show(task(), { activities });
  await press("History");
  expect(host.textContent).toContain("Older history is not on this phone.");
  expect(host.textContent).not.toContain("Logged");
  const [first, second] = [
    host.textContent!.indexOf("Sent back"),
    host.textContent!.indexOf("Changed: checklist, owner."),
  ];
  expect(first).toBeGreaterThan(-1);
  expect(second).toBeGreaterThan(first);
  await show(task(), { activities: [...activities, line("d", "task_created", "Check the panels", "2026-12-20T06:00:00Z")] });
  expect(host.textContent).toContain("Created the task");
  expect(host.textContent).not.toContain("Older history is not on this phone.");
});

it("says so when there is no history", async () => {
  await show();
  await press("History");
  expect(host.textContent).toContain("No history here");
});

it("keeps nothing after the access is gone", async () => {
  await show();
  await write("Write a comment", "Secret");
  await show(null, { failure: Object.assign(new Error("x"), { status: 403 }) } as object);
  expect(host.textContent).toContain("You cannot open this task");
  expect(keptForms.unsaved).toBe(false);
});

it("has the words again after the page was closed, but not for another person or company", async () => {
  const words = () => (find("Write a comment") as HTMLTextAreaElement).value;
  await show();
  await write("Write a comment", "Looks good");
  await act(async () => root.render(null));
  await show();
  expect(words()).toBe("Looks good");
  await act(async () => root.render(null));
  keptForms.clear(); // what the change of company, person or rights does
  await show();
  expect(words()).toBe("");
  expect(env.request).not.toHaveBeenCalled();
});
