// @vitest-environment happy-dom
// C-REQ-03: one request from chat with large text, no buttons for a Viewer. Also who gets which button, giving it to a
// person, closing it with a reason, a request that is not for this person, and an error.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { keptForms } from "../shell/keepForm";
import { RequestFromChatScreen } from "./RequestFromChatScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  say: vi.fn(),
  push: vi.fn(),
  request: vi.fn(),
  fontScale: 1,
  client: { endpoint: "https://fixture.test", generation: 1, request: (..._all: unknown[]): unknown => undefined },
}));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("../../client", () => ({
  client: env.client,
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  // The strip first: the last button with a name is then the one of the open sheet
  PageFrame: ({ strip, children }: any) => createElement("main", {}, createElement("footer", {}, strip), children),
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
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: env.fontScale }),
  };
});

const person = (id: string, name: string, more = {}) => ({
  id, name, active: true, role: "member", departmentId: "mfg", title: "", ...more,
});
let saved: Record<string, unknown>;
let change: () => unknown;
let root: Root;
let host: HTMLElement;
const as = (role: string, id = "me", departmentId = "mfg") => {
  env.w = { ...env.w, work: { ...env.w.work, me: { id, name: "Vikram Rao", role, departmentId } } };
};
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  keptForms.clear();
  env.fontScale = 1;
  env.client.request = env.request;
  env.w = {
    company: "c", foreground: true, policyEpoch: 1, recordEpoch: 0, session: { user: { id: "me" } },
    refresh: vi.fn(async () => {}),
    work: {
      company: { id: "c", timezone: "Asia/Kolkata" },
      people: [person("me", "Vikram Rao", { role: "head" }), person("rahul", "Rahul Verma"), person("meera", "Meera Iyer", { departmentId: "eng" })],
      departments: [{ id: "mfg", name: "Manufacturing" }],
      tasks: [],
    },
  };
  as("head");
  saved = {
    id: "r1", title: "Drill is broken", summary: "The big one in hall 2.", state: "open", version: 2, departmentId: "mfg",
    createdBy: "meera", taskId: "", createdAt: "2026-12-12T06:00:00Z",
  };
  change = () => ({ id: "r1" });
  env.request.mockImplementation(async (_path: string, method?: string) =>
    method ? change() : { request: structuredClone(saved) },
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const settle = (step: () => void = () => {}) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(500);
  });
const show = () => settle(() => root.render(<RequestFromChatScreen id="r1" />));
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label));
const press = (label: string) =>
  settle(() => {
    const button = all(label).at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const write = (label: string, words: string) =>
  settle(() => {
    const field = all(label).at(-1) as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const changes = () => env.request.mock.calls.filter(([, method]) => method);
const strip = () => [...host.querySelectorAll('footer [role="button"], footer button')].map((one) => one.textContent);

it("shows the whole text with 200% text, and no buttons to a Viewer", async () => {
  env.fontScale = 2;
  as("viewer");
  saved.title = "Drill for the anchors of the safety screen on level fourteen is broken";
  await show();
  for (const words of [saved.title as string, "The big one in hall 2.", "Open", "Meera Iyer", "Manufacturing", "12 Dec"])
    expect(host.textContent).toContain(words);
  expect(strip()).toEqual([]);
  // Nothing says that words may be cut after some lines
  expect(host.innerHTML).not.toContain("line-clamp");
});

it("gives the buttons only to people who may use them", async () => {
  await show();
  expect(strip()).toEqual(["Cancel request", "Give to a person"]);
  as("member", "meera", "eng"); // the person who asked
  await show();
  expect(strip()).toEqual(["Cancel request"]);
  as("member", "rahul");
  await show();
  expect(strip()).toEqual([]);
});

it("gives it to a person only with a deadline", async () => {
  await show();
  await press("Give to a person");
  await press("Make task");
  expect(changes()).toEqual([]);
  expect(host.textContent).toContain("Choose a deadline.");
  await press("Accountable owner");
  await press("Rahul Verma");
  await press("Tomorrow");
  await press("Make task");
  expect(changes()).toHaveLength(1);
  expect(changes()[0]).toMatchObject([
    "/companies/c/communication/requests/r1/assign", "POST",
    { expectedVersion: 2, task: { ownerId: "rahul", reviewerId: "", dueDate: "2026-12-25", deadlineMode: "all_day" } },
  ]);
  expect(env.say).toHaveBeenCalledWith({
    kind: "done", title: "Task made", detail: "Rahul Verma is responsible for it.",
  });
  expect(keptForms.unsaved).toBe(false);
});

it("can be done only when its task is done, and opens the task", async () => {
  Object.assign(saved, { state: "assigned", taskId: "t1" });
  env.w.work.tasks = [{ id: "t1", title: "Drill", status: "todo" }];
  await show();
  expect(host.textContent).toContain("With a person");
  expect(host.textContent).toContain("The task is not done yet");
  expect(strip()).toEqual(["Cancel request"]);
  await press("Open task");
  expect(env.push).toHaveBeenCalledWith({ pathname: "/task/[id]", params: { company: "c", id: "t1" } });

  env.w = { ...env.w, work: { ...env.w.work, tasks: [{ id: "t1", title: "Drill", status: "done" }] } };
  await show();
  await press("Mark as done");
  await write("What was the result?", "It works again.");
  await press("Mark as done");
  expect(changes()).toEqual([
    ["/companies/c/communication/requests/r1", "PATCH", { expectedVersion: 2, state: "resolved", reason: "It works again." }],
  ]);
  expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Request marked as done" });
});

it("cancels only with a reason, and keeps the words after a failure", async () => {
  await show();
  await press("Cancel request");
  await press("Cancel request");
  expect(changes()).toEqual([]);
  await write("Tell Meera why", "We bought a new one.");
  change = () => {
    throw new NativeApiError(500, "internal", "The server said no.");
  };
  await press("Cancel request");
  expect(host.textContent).toContain("Request not cancelled. The server said no.");
  expect((all("Tell Meera why").at(-1) as HTMLTextAreaElement).value).toBe("We bought a new one.");
  change = () => {
    saved.state = "cancelled";
    return { id: "r1" };
  };
  await press("Cancel request");
  expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Request cancelled" });
  expect(host.textContent).toContain("Cancelled");
  expect(strip()).toEqual([]);
});

it("says that somebody else was faster, and shows the request as it is now", async () => {
  await show();
  await press("Cancel request");
  await write("Tell Meera why", "Not needed.");
  change = () => {
    Object.assign(saved, { state: "resolved", version: 3 });
    throw new NativeApiError(409, "version_conflict", "This record changed.");
  };
  await press("Cancel request");
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "info", title: "Somebody else changed this request" }));
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  expect(strip()).toEqual([]);
});

it("says that a request is not available, and shows nothing of it", async () => {
  env.request.mockRejectedValue(new NativeApiError(404, "not_found", "Not found"));
  await show();
  expect(host.textContent).toContain("This request is not available to you");
  expect(all("Try again")).toHaveLength(0);
});

it("loads after an error with Try again", async () => {
  env.request.mockRejectedValueOnce(new NativeApiError(500, "internal", "Broken"));
  await show();
  expect(host.textContent).toContain("We could not load the request");
  await press("Try again");
  expect(host.textContent).toContain("Drill is broken");
});
