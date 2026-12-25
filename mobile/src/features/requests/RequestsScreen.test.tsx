// @vitest-environment happy-dom
// C-REQ-01: two different texts when nothing is there. C-REQ-02: somebody answered first. Also who gets which button, the
// facts of a request, accept with a timeline, decline with a reason, withdraw, the cases of the old
// WorkRequestsScreen.test.tsx, and the requests from chat.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { keptForms } from "../shell/keepForm";
import { tellRequestSent } from "./requestsSent";
import { RequestsScreen, type RequestsView } from "./RequestsScreen";
import { workOf } from "./RequestTimelineSheet";

const env = vi.hoisted(() => ({
  w: {} as any,
  say: vi.fn(),
  push: vi.fn(),
  request: vi.fn(),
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
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ floating, children }: any) => createElement("main", {}, children, floating),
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
    RefreshControl: ({ children }: any) => createElement("div", {}, children),
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const request = (id: string, title: string, more = {}) => ({
  id, title, requestedByName: "Meera Iyer", fromDepartmentName: "Engineering", departmentId: "mfg",
  departmentName: "Manufacturing", details: "", neededBy: "2026-12-31", state: "open", version: 3,
  createdAt: "2026-12-23T06:00:00Z", assigneeName: "", taskId: "", taskStatus: "", committedStart: "", committedDue: "",
  commitNote: "", declineReason: "", canTriage: true, laterThanNeeded: false, ...more,
});
const planned = {
  state: "scheduled", assigneeName: "Rahul Verma", taskId: "t1", taskStatus: "todo", committedStart: "2026-12-28",
  committedDue: "2027-01-04", commitNote: "The hall is full.", laterThanNeeded: true,
};
const engineer = {
  id: "rahul", name: "Rahul Verma", openTasks: 2, remainingHours: 0, capacityHours: 40, nextDue: "", lastDue: "", overdue: 0,
};
const FRAME_ROW = "Frame for hall 2, Engineering asks Manufacturing, From Meera Iyer";
const fromChat = (id: string, title: string, more = {}) => ({
  id, title, summary: "", state: "open", version: 1, departmentId: "mfg", createdBy: "meera", taskId: "",
  createdAt: "2026-12-12T06:00:00Z", ...more,
});
const isChat = (path: string) => path.includes("/communication/requests");

let list: Record<string, unknown>;
let chatList: Record<string, unknown>;
let answer: () => unknown; // what the server says to accept, decline and withdraw
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  keptForms.clear();
  env.client.generation = 1;
  env.client.request = env.request;
  env.w = {
    company: "c", foreground: true, policyEpoch: 1, recordEpoch: 0, session: { user: { id: "me" } },
    work: {
      company: { id: "c", timezone: "Asia/Kolkata" },
      me: { id: "me", role: "head", departmentId: "mfg" },
      people: [{ id: "meera", name: "Meera Iyer" }],
    },
  };
  list = { incoming: [request("r1", "Frame for hall 2")], mine: [], pipelines: { mfg: [engineer] } };
  chatList = { requests: [], hasMore: false, nextCursor: "" };
  answer = () => ({ ok: true });
  env.request.mockImplementation(async (path: string, method?: string) =>
    method === "POST" ? answer() : structuredClone(isChat(path) ? chatList : list),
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
    // Two taps close together are one double tap
    await vi.advanceTimersByTimeAsync(500);
  });
const show = (start?: RequestsView) =>
  settle(() => root.render(<RequestsScreen start={start} />));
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
const rows = () => [...host.querySelectorAll('[data-testid="request-row"]')].map((row) => row.getAttribute("aria-label"));
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST").map(([path, , body]) => [path, body]);
const reads = () => env.request.mock.calls.filter(([path, method]) => method !== "POST" && !isChat(path)).length;
const refusal = (status: number, code: string, words: string) => () => {
  throw new NativeApiError(status, code, words);
};

describe("nothing is there", () => {
  it("says two different texts for us and from us", async () => {
    list = { incoming: [], mine: [], pipelines: { mfg: [] } };
    await show();
    expect(host.textContent).toContain("Nothing is waiting for your team");
    await press("From us");
    expect(host.textContent).toContain("No requests from you yet");
    expect(host.textContent).not.toContain("Nothing is waiting for your team");
  });

  it("has no part For us for a person who answers for no team", async () => {
    list = { incoming: [], mine: [], pipelines: {} };
    await show();
    expect(all("For us")).toHaveLength(0);
    expect(host.textContent).toContain("No requests from you yet");
  });

  it("is loading before that, and a late answer of another company does not show", async () => {
    let finish!: (value: unknown) => void;
    env.request.mockImplementation(async (path: string) => {
      if (isChat(path)) return chatList;
      return path.startsWith("/companies/c/")
        ? new Promise((resolve) => (finish = resolve))
        : { incoming: [], mine: [], pipelines: {} };
    });
    await show();
    expect(all("Loading team requests").length + Number(host.textContent?.includes("Loading team requests"))).toBeGreaterThan(0);
    expect(host.textContent).not.toContain("No requests from you yet");
    env.w = { ...env.w, company: "other" };
    await show();
    expect(host.textContent).toContain("No requests from you yet");
    await settle(() => finish(list));
    expect(host.textContent).not.toContain("Frame for hall 2");
  });
});

it("says how long a person has work already", () => {
  const busy = { ...engineer, remainingHours: 12, nextDue: "2026-12-28", lastDue: "2027-01-20", overdue: 1 };
  expect(workOf(busy, "2026-12-24")).toBe("2 open tasks, 12 hours left, next due 28 Dec, last due 20 Jan 2027, 1 late");
  expect(workOf({ ...busy, lastDue: busy.nextDue, overdue: 0 }, "2026-12-24")).toBe(
    "2 open tasks, 12 hours left, next due 28 Dec",
  );
  expect(workOf({ ...busy, openTasks: 0 }, "2026-12-24")).toBe("No open tasks");
});

describe("rows and buttons", () => {
  it("says who asks whom, and gives the answer buttons only with the right", async () => {
    list.incoming = [
      request("r1", "Frame for hall 2"),
      request("r2", "Panels", { canTriage: false }),
      request("r3", "Bolts", { state: "declined", declineReason: "No stock." }),
      request("r4", "Taken back", { state: "cancelled" }),
    ];
    await show();
    expect(rows()).toEqual([
      `${FRAME_ROW}, Show details`,
      "Panels, Engineering asks Manufacturing, From Meera Iyer, Waiting, Show details",
      "Bolts, Engineering asks Manufacturing, From Meera Iyer, Declined, Show details",
    ]);
    expect(all("Accept, ").map((one) => one.getAttribute("aria-label"))).toEqual(["Accept, Frame for hall 2"]);
    expect(all("Decline, ")).toHaveLength(1);
    await press("Bolts");
    expect(host.textContent).toContain("No stock.");
  });

  it("has a word for every state of an own request, and Withdraw only while it is open", async () => {
    list.mine = [
      request("m1", "One"),
      request("m2", "Two", planned),
      request("m3", "Three", { state: "declined" }),
      request("m4", "Four", { state: "cancelled" }),
    ];
    await show("from");
    for (const word of ["Waiting", "Planned", "Declined", "Withdrawn"]) expect(host.textContent).toContain(word);
    expect(all("Withdraw, ").map((one) => one.getAttribute("aria-label"))).toEqual(["Withdraw, One"]);
    expect(all("Accept")).toHaveLength(0);
  });

  it("shows the facts of a planned request from every page of the list, and opens its task", async () => {
    env.request.mockImplementation(async (path: string) => {
      if (isChat(path)) return chatList;
      return path.includes("cursor=two")
        ? { incoming: [], mine: [request("m2", "Second", planned)], pipelines: {}, nextCursor: "" }
        : { incoming: [], mine: [request("m1", "First")], pipelines: {}, nextCursor: "two" };
    });
    await show();
    expect(env.request).toHaveBeenLastCalledWith("/companies/c/work-requests?limit=100&cursor=two");
    expect(all("Open task")).toHaveLength(0);
    await press("Second");
    for (const words of ["31 Dec", "Rahul Verma", "28 Dec", "4 Jan 2027", "The hall is full.", "Later than needed"])
      expect(host.textContent).toContain(words);
    await press("Open task, Second");
    expect(env.push).toHaveBeenCalledWith({ pathname: "/task/[id]", params: { company: "c", id: "t1" } });
  });

  it("has no link when this person must not see the task", async () => {
    list = { incoming: [], mine: [request("m1", "First", { ...planned, taskId: "" })], pipelines: {} };
    await show();
    await press("First");
    expect(all("Open task")).toHaveLength(0);
  });

  it("offers Ask a team to everybody but a Viewer", async () => {
    await show();
    await press("Ask a team");
    expect(env.push).toHaveBeenCalledExactlyOnceWith({ pathname: "/team-requests", params: { company: "c", view: "new" } });
    env.w = { ...env.w, work: { ...env.w.work, me: { id: "me", role: "viewer" } } };
    await show();
    expect(all("Ask a team")).toHaveLength(0);
  });

  it("names the project instead of the team when the server gives one", async () => {
    list.incoming = [request("r1", "Frame for hall 2", { projectName: "Phoenix Tower" })];
    await show();
    expect(rows()).toEqual(["Frame for hall 2, Phoenix Tower asks Manufacturing, From Meera Iyer, Show details"]);
  });

  it("reads again and shows From us after the form sent a request", async () => {
    await show();
    list.mine = [request("m1", "Panels")];
    await settle(tellRequestSent);
    expect(rows()).toEqual(["Panels, Engineering asks Manufacturing, Waiting, Show details"]);
  });
});

describe("answer", () => {
  it("accepts with the timeline sheet, then shows the link to the new task", async () => {
    await show();
    await press("Accept, Frame for hall 2");
    expect(host.textContent).toContain("Set a timeline");
    expect(all("Rahul Verma, 2 open tasks, 0 hours left")).toHaveLength(1);
    let finish!: () => void;
    answer = () => new Promise((resolve) => (finish = () => resolve({ ok: true })));
    await press("Accept and make task");
    await press("Accepting");
    expect(posts()).toEqual([
      ["/companies/c/work-requests/r1/schedule", {
        expectedVersion: 3, assigneeId: "rahul", startDate: "2026-12-24", dueDate: "2026-12-31", estimatedHours: 4,
        reason: "", requesterReviews: true,
      }],
    ]);
    list.incoming = [request("r1", "Frame for hall 2", { ...planned, version: 4 })];
    await settle(() => finish());
    expect(env.say).toHaveBeenCalledWith({
      kind: "done", title: "Request accepted", detail: "Rahul Verma has a new task.",
    });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(all("Open task, Frame for hall 2")).toHaveLength(1);
  });

  it("asks why when it is later than needed, and sends nothing before", async () => {
    list.incoming = [request("r1", "Frame for hall 2", { neededBy: "2026-12-26" })];
    await show();
    await press("Accept, Frame for hall 2");
    await press("In a week"); // the last one: Ready by
    expect(host.textContent).toContain("Later than needed.");
    await press("Accept and make task");
    expect(posts()).toEqual([]);
    expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "missing" }));
    expect(host.textContent).toContain("Say why it is later than needed.");
    await write("Why is it later?", "The hall is full.");
    await press("Accept and make task");
    expect(posts()[0][1]).toMatchObject({ dueDate: "2026-12-31", reason: "The hall is full." });
  });

  it("keeps the timeline when the server fails", async () => {
    answer = refusal(500, "internal", "The server said no.");
    await show();
    await press("Accept, Frame for hall 2");
    await write("Hours of work", "12");
    await press("Accept and make task");
    expect(host.textContent).toContain("Request not accepted. The server said no.");
    expect((all("Hours of work").at(-1) as HTMLInputElement).value).toBe("12");
    expect(keptForms.unsaved).toBe(true);
  });

  it("says so when nobody works in the team", async () => {
    list.pipelines = { mfg: [] };
    await show();
    await press("Accept, Frame for hall 2");
    expect(host.textContent).toContain("Nobody works in Manufacturing yet");
    expect(all("Accept and make task")).toHaveLength(0);
  });

  it("declines only with a reason, and only once", async () => {
    let finish!: () => void;
    answer = () => new Promise((resolve) => (finish = () => resolve({ ok: true })));
    await show();
    await press("Decline, Frame for hall 2");
    await press("Decline request");
    expect(host.textContent).toContain("Write a reason.");
    expect(posts()).toEqual([]);
    await write("Tell Meera why", " No free machine. ");
    expect(keptForms.unsaved).toBe(true);
    await press("Decline request");
    await press("Declining");
    expect(posts()).toEqual([
      ["/companies/c/work-requests/r1/decline", { expectedVersion: 3, reason: "No free machine." }],
    ]);
    list.incoming = [request("r1", "Frame for hall 2", { state: "declined", declineReason: "No free machine.", version: 4 })];
    await settle(() => finish());
    expect(env.say).toHaveBeenCalledWith({
      kind: "refused", title: "Request declined", detail: "Meera can see your reason.",
    });
    expect(keptForms.unsaved).toBe(false);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(all("Accept")).toHaveLength(0);
  });

  it("withdraws an own request after a question", async () => {
    list.mine = [request("m1", "One", { version: 2 })];
    await show("from");
    await press("Withdraw, One");
    expect(posts()).toEqual([]);
    list.mine = [request("m1", "One", { state: "cancelled", version: 3 })];
    await press("Withdraw request");
    expect(posts()).toEqual([["/companies/c/work-requests/m1/cancel", { expectedVersion: 2 }]]);
    expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Request withdrawn" });
    expect(host.textContent).toContain("Withdrawn");
  });

  it("says that somebody answered first, and loads the list again", async () => {
    answer = refusal(409, "version_conflict", "This record changed.");
    await show();
    await press("Decline, Frame for hall 2");
    await write("Tell Meera why", "No free machine.");
    const before = reads();
    list.incoming = [request("r1", "Frame for hall 2", { ...planned, version: 4 })];
    await press("Decline request");
    expect(env.say).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "info", title: "Somebody already answered this request" }),
    );
    expect(reads()).toBe(before + 1);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(rows()).toEqual([`${FRAME_ROW}, Planned, Show details`]);
    expect(keptForms.unsaved).toBe(false);
  });
});

describe("from chat", () => {
  const chatRows = () =>
    [...host.querySelectorAll('[data-testid="chat-request-row"]')].map((row) => row.getAttribute("aria-label"));

  it("is a choice only when there is something", async () => {
    await show();
    expect(all("From chat")).toHaveLength(0);
  });

  it("says who asked, a word for every state and the age of the oldest open one", async () => {
    chatList.requests = [
      fromChat("a", "Drill is broken"),
      fromChat("b", "Order bolts", { state: "assigned", createdAt: "2026-12-20T06:00:00Z" }),
      fromChat("c", "Clean the yard", { state: "resolved", createdAt: "2026-12-03T06:00:00Z" }),
      fromChat("d", "Old idea", { state: "cancelled", createdAt: "2026-12-02T06:00:00Z" }),
    ];
    await show();
    await press("From chat");
    expect(chatRows()).toEqual([
      "Order bolts, From Meera Iyer, 20 Dec, With a person",
      "Drill is broken, From Meera Iyer, 12 Dec, Open",
      "Clean the yard, From Meera Iyer, 3 Dec, Done",
      "Old idea, From Meera Iyer, 2 Dec, Cancelled",
    ]);
    expect(host.textContent).toContain("The oldest open request is 12 days old.");
    await press("Drill is broken");
    expect(env.push).toHaveBeenCalledWith({ pathname: "/intake/[id]", params: { company: "c", id: "a" } });
  });

  it("opens there from an old link, also when it is empty", async () => {
    await show("chat");
    expect(host.textContent).toContain("No requests from chat");
  });

  it("reads older requests when the person asks for them", async () => {
    env.request.mockImplementation(async (path: string) => {
      if (!isChat(path)) return list;
      return path.includes("cursor=two")
        ? { requests: [fromChat("b", "Older")], hasMore: false, nextCursor: "" }
        : { requests: [fromChat("a", "Newer", { createdAt: "2026-12-20T06:00:00Z" })], hasMore: true, nextCursor: "two" };
    });
    await show("chat");
    expect(chatRows()).toHaveLength(1);
    // The oldest one is not known yet
    expect(host.textContent).not.toContain("The oldest open request");
    await press("Show older requests");
    expect(chatRows()).toHaveLength(2);
    expect(host.textContent).toContain("The oldest open request is 12 days old.");
    expect(all("Show older requests")).toHaveLength(0);
  });
});
