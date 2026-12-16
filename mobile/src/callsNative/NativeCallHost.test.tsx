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
  };
  return s;
});

vi.mock("../Workspace", () => ({ useWorkspace: () => h.workspace }));
vi.mock("../CallRuntime", () => ({
  supportsNativeCalls: () => true,
  answerNativeCall: vi.fn(async (company: string, _device: string, id: string, kind: string, check: unknown) => {
    h.log.push(`connect:${company}:${id}:${kind}:${check ? "checked" : "unchecked"}`);
    return { call: { id } };
  }),
}));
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
  };
  return {
    nativeCalls: () => module,
    dismissNative: (id: string, reason: string) => void h.log.push(`dismiss:${id}:${reason}`),
    onNativeCallAction: () => () => {},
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
