// @vitest-environment happy-dom
// U-PEOPLE-02: the direct chat, the calls, the hours of the week and the open tasks of one person.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppMessage } from "../shell/messages";
import { openTasks, usePerson, type PersonState } from "./usePerson";

const env = vi.hoisted(() => ({
  w: {} as any,
  say: vi.fn(),
  push: vi.fn(),
  reads: vi.fn(),
  hours: {} as any,
  client: { generation: 1, request: vi.fn() },
  native: true,
  startCall: vi.fn(),
  ask: vi.fn(),
  keys: 0,
}));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => `key-${++env.keys}` }));
vi.mock("../../client", () => ({ client: env.client }));
vi.mock("../../CallRuntime", () => ({ supportsNativeCalls: () => env.native, startChatCall: env.startCall }));
vi.mock("../calls/engine/useRecordingConsent", () => ({
  useRecordingConsent: () => ({ ask: env.ask, view: null, answer: vi.fn() }),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../execution", () => ({
  useExecutionRead: (path: string, enabled: boolean) => {
    if (enabled) env.reads(path);
    if (!enabled) return { data: null, error: "", ready: false };
    return path.startsWith("/planning/") ? env.hours : { data: { invitations: [] }, error: "", ready: true };
  },
}));

const person = (id: string, name: string, more = {}) => ({
  id, name, email: `${id}@schach.demo`, role: "member", title: "Engineer", departmentId: "", managerId: "",
  active: true, capacityHours: 40, ...more,
});
const workspace = (role = "founder") => {
  const me = person("me", "Rohan Mehta", { role });
  return {
    company: "c",
    foreground: true,
    session: { user: { id: "me" }, companies: [] },
    device: "phone",
    call: null,
    setCall: vi.fn(),
    refresh: vi.fn(async () => {}),
    conversations: [] as any[],
    work: {
      me,
      company: { id: "c", timezone: "Asia/Kolkata" },
      people: [me, person("dev", "Dev Kulkarni")],
      departments: [],
      tasks: [],
    },
  };
};
const week = (people: unknown[]) => ({ data: { weeks: [{ people }] }, error: "", ready: true });
const row = (remainingHours: number, more = {}) => ({
  id: "dev", recordedCapacity: 40, capacityState: "recorded_positive", remainingHours, ...more,
});

let root: Root;
let state: PersonState;
function Probe({ id }: { id: string }) {
  const now = usePerson(id);
  useLayoutEffect(() => {
    state = now;
  });
  return null;
}
const show = (id = "dev") => act(async () => root.render(createElement(Probe, { id })));
const start = (what: "message" | "audio" | "video") => act(async () => state.start(what));
const said = () => env.say.mock.calls.at(-1)?.[0] as AppMessage;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.w = workspace();
  env.hours = week([row(38)]);
  env.native = true;
  env.keys = 0;
  env.client.generation = 1;
  env.client.request.mockReset().mockResolvedValue({ id: "new-chat" });
  env.startCall.mockReset().mockResolvedValue({ call: { id: "call" } });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

describe("message", () => {
  it("opens the chat that is there, every time, without a request", async () => {
    env.w.conversations = [
      { id: "group", kind: "group" },
      { id: "chat", kind: "dm", peerId: "dev" },
    ];
    await show();
    await start("message");
    await start("message");
    expect(env.client.request).not.toHaveBeenCalled();
    expect(env.push.mock.calls).toEqual([
      [{ pathname: "/chat/[id]", params: { id: "chat", company: "c" } }],
      [{ pathname: "/chat/[id]", params: { id: "chat", company: "c" } }],
    ]);
  });

  it("makes the chat with one request, also after two quick taps", async () => {
    await show();
    await act(async () => {
      state.start("message");
      state.start("message");
    });
    expect(env.client.request).toHaveBeenCalledTimes(1);
    expect(env.client.request).toHaveBeenCalledWith("/companies/c/conversations", "POST", {
      kind: "dm", public: false, participantIds: ["dev"],
    });
    expect(env.w.refresh).toHaveBeenCalledTimes(1);
    expect(env.push).toHaveBeenCalledTimes(1);
    expect(env.push).toHaveBeenCalledWith({ pathname: "/chat/[id]", params: { id: "new-chat", company: "c" } });
  });

  it("says what failed, and Try again does it again", async () => {
    env.client.request.mockRejectedValueOnce(Object.assign(new Error("No answer"), { status: 0 }));
    await show();
    await start("message");
    expect(said()).toMatchObject({ kind: "failed", title: "No internet", action: { label: "Try again" } });
    expect(state.busy).toBeNull();
    await act(async () => said().action!.onPress());
    expect(env.push).toHaveBeenCalledWith({ pathname: "/chat/[id]", params: { id: "new-chat", company: "c" } });
  });

  it("says clearly that the server refused", async () => {
    env.client.request.mockRejectedValueOnce(Object.assign(new Error("blocked"), { status: 403 }));
    await show();
    await start("message");
    expect(said()).toMatchObject({ kind: "refused", title: "You cannot write to Dev Kulkarni" });
    expect(env.push).not.toHaveBeenCalled();
  });

  it("opens nothing when the company or the account changed meanwhile", async () => {
    env.client.request.mockImplementationOnce(async () => {
      env.client.generation = 2;
      return { id: "new-chat" };
    });
    await show();
    await start("message");
    expect(env.push).not.toHaveBeenCalled();
    expect(env.say).not.toHaveBeenCalled();
  });
});

describe("calls", () => {
  beforeEach(() => {
    env.w.conversations = [{ id: "chat", kind: "dm", peerId: "dev" }];
  });

  it("starts in the chat of these two people", async () => {
    await show();
    await start("video");
    expect(env.startCall).toHaveBeenCalledWith("c", "chat", "phone", "video", "key-1", expect.any(Function), env.ask);
    expect(env.w.setCall).toHaveBeenCalledWith({ call: { id: "call" } });
  });

  it("uses the same key for the second try", async () => {
    env.startCall.mockRejectedValueOnce(new Error("The microphone is off."));
    await show();
    await start("audio");
    expect(said()).toMatchObject({ kind: "failed", title: "The call did not start", detail: "The microphone is off." });
    await act(async () => said().action!.onPress());
    expect(env.startCall.mock.calls.map((call) => call[4])).toEqual(["key-1", "key-1"]);
  });

  it("opens the page Calls when this app cannot call by itself", async () => {
    env.native = false;
    await show();
    await start("audio");
    expect(env.push).toHaveBeenCalledWith({
      pathname: "/calls", params: { company: "c", conversation: "chat", kind: "audio" },
    });
  });

  it("starts no second call, and none in a blocked chat", async () => {
    env.w.call = { call: { id: "other" } };
    await show();
    await start("audio");
    expect(said()).toMatchObject({ kind: "info", title: "You are in a call already" });
    env.w = { ...env.w, call: null, conversations: [{ id: "chat", kind: "dm", peerId: "dev", postingBlocked: true }] };
    await show();
    await start("audio");
    expect(said()).toMatchObject({ kind: "refused", title: "You cannot call Dev Kulkarni" });
    expect(env.startCall).not.toHaveBeenCalled();
  });
});

describe("who can be called", () => {
  const contacts = async (id = "dev") => {
    await show(id);
    return state.contacts;
  };
  it("is everybody who is active, but not yourself", async () => {
    expect(await contacts()).toEqual(["message", "audio", "video"]);
    expect(await contacts("me")).toEqual([]);
    env.w.work.people[1].active = false;
    expect(await contacts()).toEqual([]);
  });
  it("is nobody for a viewer, who may only open a chat that is there", async () => {
    env.w = workspace("viewer");
    expect(await contacts()).toEqual([]);
    env.w = { ...env.w, conversations: [{ id: "chat", kind: "dm", peerId: "dev" }] };
    expect(await contacts()).toEqual(["message"]);
  });
});

describe("hours of this week", () => {
  it("asks for the week from Monday to Sunday and shows the numbers of the server", async () => {
    await show();
    expect(env.reads).toHaveBeenCalledWith("/planning/summary?from=2026-12-21&to=2026-12-27&ownerId=dev&departmentId=");
    expect(state.hours).toBe("38 of 40 hours planned");
    env.hours = week([row(7.25)]);
    await show();
    expect(state.hours).toBe("7.3 of 40 hours planned");
  });

  it("is 0 when the person has no planned work", async () => {
    env.hours = week([]);
    await show();
    expect(state.hours).toBe("0 of 40 hours planned");
  });

  it("says when no weekly hours are set, without a request", async () => {
    env.w.work.people[1].capacityHours = 0;
    await show();
    expect(state.hours).toBe("No weekly hours set");
    expect(env.reads.mock.calls.flat().some((path) => path.startsWith("/planning/"))).toBe(false);
  });

  it("shows no number while it loads, after a failure, and for a reader who sees only a part", async () => {
    env.hours = { data: null, error: "", ready: false };
    await show();
    expect(state.hours).toBe("Checking…");
    env.hours = { data: null, error: "Failed", ready: false };
    await show();
    expect(state.hours).toBeNull();
    env.hours = week([row(38)]);
    env.w = workspace("member");
    await show();
    expect(state.hours).toBeNull();
    env.hours = week([row(12, { id: "me" })]);
    await show("me");
    expect(state.hours).toBe("12 of 40 hours planned");
  });
});

describe("open tasks", () => {
  const task = (id: string, more = {}): any => ({
    id, title: `Task ${id}`, status: "todo", ownerId: "dev", reviewerId: "me", dueDate: "", ...more,
  });
  const tasks = [
    task("1"),
    task("2", { dueDate: "2026-12-30" }),
    task("3", { ownerId: "me", reviewerId: "dev", dueDate: "2026-12-25" }),
    task("4", { status: "done" }),
    task("5", { status: "cancelled" }),
    task("6", { ownerId: "me", reviewerId: "me" }),
  ];
  it("are the ones the person owns or reviews, the nearest date first", () => {
    expect(openTasks(tasks, { id: "dev", name: "Dev Kulkarni" }, "me")).toEqual([
      { id: "3", title: "Task 3", why: "Dev is waiting for this" },
      { id: "2", title: "Task 2", why: "Dev owns this task" },
      { id: "1", title: "Task 1", why: "Dev owns this task" },
    ]);
  });
  it("speaks to you on your own page", () => {
    expect(openTasks(tasks, { id: "me", name: "Rohan Mehta" }, "me").map(({ why }) => why)).toEqual([
      "You own this task", "You are waiting for this", "You are waiting for this", "You own this task",
    ]);
  });
});

describe("rights of a leader", () => {
  it("are none for a member", async () => {
    env.w = workspace("member");
    await show();
    expect(state.rights).toEqual({ access: false, password: false, leaves: false });
  });
  it("end below a higher role and for yourself", async () => {
    env.w = workspace("admin");
    await show();
    expect(state.rights).toEqual({ access: true, password: true, leaves: true });
    env.w.work.people[1].role = "founder";
    await show();
    expect(state.rights).toEqual({ access: false, password: false, leaves: true });
    await show("me");
    expect(state.rights).toEqual({ access: true, password: false, leaves: false });
  });
});
