// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const s = {
    log: [] as string[],
    pending: [] as unknown[],
    onPending: undefined as undefined | (() => void),
    workspace: {} as Record<string, unknown>,
    answerGate: undefined as undefined | Promise<void>,
    onAction: undefined as undefined | ((action: unknown) => void),
    isCurrent: undefined as undefined | (() => boolean),
    consent: undefined as unknown,
    refused: "",
    ready: [] as boolean[],
    ask: async () => "dismissed" as const,
  };
  return s;
});

vi.mock("../features/shell/WorkspaceProvider", () => ({ useWorkspace: () => h.workspace }));
vi.mock("expo-router", () => ({ router: { push: (to: { pathname: string; params: object }) => void h.log.push(`open:${to.pathname}:${JSON.stringify(to.params)}`) } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "retry-key" }));
vi.mock("../CallRuntime", () => ({
  supportsNativeCalls: () => true,
  startChatCall: vi.fn(async (company: string, chat: string, device: string, kind: string) => {
    h.log.push(`start:${company}:${chat}:${device}:${kind}`);
    if (h.refused) throw new Error(h.refused);
    return { call: { id: "call_new" } };
  }),
  answerNativeCall: vi.fn(async (company: string, _device: string, id: string, kind: string, check: unknown, isCurrent?: () => boolean, consent?: unknown) => {
    h.isCurrent = isCurrent;
    h.consent = consent;
    h.log.push(`connect:${company}:${id}:${kind}:${check ? "checked" : "unchecked"}`);
    return { call: { id } };
  }),
}));
// T044: the host's consent prompt (the sheet itself is ConsentSheet's).
vi.mock("../features/calls/engine/useRecordingConsent", () => ({ useRecordingConsent: () => ({ ask: h.ask, view: null, answer: () => {} }) }));
vi.mock("../features/calls/incoming/ConsentSheet", () => ({ ConsentSheet: () => null }));
vi.mock("../callPrejoin", () => ({
  nativePrejoin: vi.fn(async (kind: string) => {
    h.log.push(`prejoin:${kind}`);
    return { ok: true, blocking: "", audioOnly: false, warning: "" };
  }),
}));
vi.mock("../client", () => ({
  client: {
    request: vi.fn(async (path: string) => {
      h.log.push(`generation-bound ${path}`);
      throw new Error("must use requestCall");
    }),
    requestCall: vi.fn(async (path: string, method = "GET") => {
      h.log.push(`${method} ${path}`);
      if (path.endsWith("/answer") && h.answerGate) await h.answerGate;
      return { participant: { reservationId: "rsv" } };
    }),
  },
}));
vi.mock("./bridge", () => {
  const module = {
    dismissIncoming: vi.fn(async (id: string, reason: string) => void h.log.push(`dismiss:${id}:${reason}`)),
    markAnswered: vi.fn(async (id: string) => void h.log.push(`answered:${id}`)),
    confirmIncoming: vi.fn(async () => true),
    callState: vi.fn(async () => "answering"),
    roomReady: vi.fn(async (on: boolean) => void h.ready.push(on)),
  };
  return {
    nativeCalls: () => module,
    dismissNative: (id: string, reason: string) => void h.log.push(`dismiss:${id}:${reason}`),
    onNativeCallAction: (listener: (action: unknown) => void) => {
      h.onAction = listener;
      return () => {};
    },
    onNativeCallPending: (listener: () => void) => {
      h.onPending = listener;
      return () => {};
    },
    takePendingNativeActions: async () => h.pending.splice(0),
  };
});

import NativeCallHost from "./NativeCallHost";
import { resetNativeCalls } from "../../../shared/communication/nativeCallMirror";

let root: Root | undefined;
let container: HTMLElement | undefined;

function workspace(company: string) {
  h.workspace = {
    session: { user: { id: "bob" }, companies: [{ id: "co_1" }, { id: "co_2" }] },
    company,
    device: "dev_phone",
    switchCompany: vi.fn((id: string) => {
      h.log.push(`switch:${id}`);
      h.workspace = { ...h.workspace, company: id };
      rerender();
    }),
    select: vi.fn(),
    setCall: vi.fn((c: { call: { id: string } }) => void h.log.push(`setCall:${c.call.id}`)),
    setError: vi.fn((m: string) => void h.log.push(`error:${m}`)),
  };
}

function rerender() {
  root?.render(createElement(NativeCallHost));
}

async function flush(times = 20) {
  for (let i = 0; i < times; i++) await act(async () => await new Promise((r) => setTimeout(r, 5)));
}

beforeEach(() => {
  h.log = [];
  h.pending = [];
  h.refused = "";
  h.ready = [];
  h.answerGate = undefined;
  resetNativeCalls("logout");
  container = document.createElement("div");
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
});

const answer = (callId: string, companyId: string) => ({ action: "answer", callId, companyId, kind: "video" });

it("switches to the call's company first, then answers outside the read generation (fix round 1, I2)", async () => {
  workspace("co_2");
  h.pending = [answer("call_1", "co_1")];
  act(() => rerender());
  await flush();
  expect(h.log).toEqual([
    "switch:co_1",
    "prejoin:video",
    "POST /companies/co_1/calls/call_1/answer",
    "answered:call_1",
    "connect:co_1:call_1:video:checked",
    "setCall:call_1",
  ]);
});

it("does not drop a second answer that arrives while one is in progress", async () => {
  workspace("co_1");
  let open!: () => void;
  h.answerGate = new Promise<void>((resolve) => (open = resolve));
  h.pending = [answer("call_1", "co_1")];
  act(() => rerender());
  await flush(4);
  h.pending = [answer("call_2", "co_1")];
  await act(async () => h.onPending?.());
  await flush(4);
  open();
  await flush();
  expect(h.log.filter((l) => l.startsWith("POST"))).toEqual([
    "POST /companies/co_1/calls/call_1/answer",
    "POST /companies/co_1/calls/call_2/answer",
  ]);
  expect(h.log.some((l) => l.startsWith("generation-bound"))).toBe(false);
});

it("refuses a call of a company the person no longer has", async () => {
  workspace("co_1");
  h.pending = [answer("call_9", "co_gone")];
  act(() => rerender());
  await flush();
  expect(h.log).toEqual(["dismiss:call_9:unavailable", "error:The call is no longer available."]);
});

// T030 fix round 2 (N1): a call dismissed natively (the answer timeout) is
// never answered later from the cold-start queue.
it("drops a queued answer when its native call is dismissed before the device is ready", async () => {
  workspace("co_1");
  h.workspace = { ...h.workspace, device: "" };
  h.pending = [answer("call_1", "co_1")];
  act(() => rerender());
  await flush(4);
  await act(async () => h.onAction?.({ action: "dismissed", callId: "call_1", companyId: "co_1", reason: "failed" }));
  h.workspace = { ...h.workspace, device: "dev_phone" };
  act(() => rerender());
  await flush();
  expect(h.log.filter((l) => l.startsWith("POST"))).toEqual([]);
});

// T030 fix round 2: the join's own scope is this company and person, not the read generation.
it("joins with a scope that follows the company and the person", async () => {
  workspace("co_1");
  h.pending = [answer("call_1", "co_1")];
  act(() => rerender());
  await flush();
  expect(h.isCurrent?.()).toBe(true);
  h.workspace = { ...h.workspace, company: "co_2" };
  act(() => rerender());
  expect(h.isCurrent?.()).toBe(false);
});

// M10-T07.4 (U-NOTIF-13): the native part declined the call already.
it("Reply opens the chat with the keyboard, in the company of the call, and answers nothing", async () => {
  workspace("co_2");
  h.pending = [{ action: "reply", callId: "call_1", companyId: "co_1", conversationId: "room_1", kind: "audio" }];
  act(() => rerender());
  await flush();
  expect(h.log).toEqual(["switch:co_1", 'open:/chat/[id]:{"id":"room_1","company":"co_1","write":"1"}']);
});

// M10-T09.3 (U-NOTIF-15)
it("Call back opens the chat and starts one call once this phone is registered", async () => {
  workspace("co_1");
  h.workspace = { ...h.workspace, device: "" };
  h.pending = [{ action: "call_back", callId: "call_1", companyId: "co_1", conversationId: "room_1", kind: "video" }];
  act(() => rerender());
  await flush(4);
  expect(h.log).toEqual([]);
  h.workspace = { ...h.workspace, device: "dev_phone" };
  act(() => rerender());
  await flush();
  expect(h.log).toEqual(['open:/chat/[id]:{"id":"room_1","company":"co_1"}', "start:co_1:room_1:dev_phone:video", "setCall:call_new"]);
});

it("Call back never starts a second call, and says why a call did not start", async () => {
  workspace("co_1");
  const back = { action: "call_back", callId: "call_1", companyId: "co_1", conversationId: "room_1", kind: "audio" };
  h.workspace = { ...h.workspace, call: { call: { id: "running" } } };
  h.pending = [back];
  act(() => rerender());
  await flush();
  expect(h.log).toEqual(['open:/chat/[id]:{"id":"room_1","company":"co_1"}']);
  h.log = [];
  h.refused = "Aditi is in another call.";
  h.workspace = { ...h.workspace, call: null };
  act(() => rerender());
  h.pending = [back];
  await act(async () => h.onPending?.());
  await flush();
  expect(h.log.at(-1)).toBe("error:Aditi is in another call.");
});

it("M10-T08: says that the app can take a call only while this page is there", async () => {
  workspace("co_1");
  act(() => rerender());
  await flush(2);
  expect(h.ready).toEqual([true]);
  act(() => root?.render(null));
  expect(h.ready).toEqual([true, false]);
});

// T044 integration: an answer taken on the native surface asks for recording
// consent with the host's own prompt (shown over the app) when the token
// waits for it.
it("answers with the host's recording consent prompt", async () => {
  workspace("co_1");
  h.pending = [answer("call_1", "co_1")];
  act(() => rerender());
  await flush();
  expect(h.consent).toBe(h.ask);
});
