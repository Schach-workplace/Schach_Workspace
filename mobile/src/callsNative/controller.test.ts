import { beforeEach, describe, expect, it, vi } from "vitest";
import { nativeCallMirror, resetNativeCalls } from "../../../shared/communication/nativeCallMirror";
import { answerFromNative, declineFromNative, validateNativeCall, type AnswerContext, type PrejoinResult } from "./controller";

class ApiError extends Error {
  constructor(public status: number, public code = "") {
    super(code || String(status));
  }
}

function fakeNative() {
  const calls: string[] = [];
  // The native state answerFromNative reads before and after /answer.
  const native = { state: "answering" };
  return {
    calls,
    native,
    callState: vi.fn(async (_id: string) => native.state),
    confirmIncoming: vi.fn(async (id: string, caller: string, room: string, kind: string) => {
      calls.push(`confirm:${id}:${caller}:${room}:${kind}`);
      return true;
    }),
    dismissIncoming: vi.fn(async (id: string, reason: string) => void calls.push(`dismiss:${id}:${reason}`)),
    markAnswered: vi.fn(async (id: string) => void calls.push(`answered:${id}`)),
  };
}

function server(routes: Record<string, (body?: unknown) => unknown>) {
  const log: string[] = [];
  const request = vi.fn(async (path: string, method = "GET", body?: unknown) => {
    log.push(`${method} ${path}`);
    const handler = routes[`${method} ${path}`];
    if (!handler) throw new ApiError(500, "unexpected");
    return handler(body);
  }) as never;
  return { log, request };
}

const action = { action: "validate" as const, callId: "call_1", companyId: "co_1", kind: "video" as const, expiresAt: 60_000 };
const ok: PrejoinResult = { ok: true, blocking: "", audioOnly: false, warning: "" };

beforeEach(() => resetNativeCalls("logout"));

describe("validateNativeCall", () => {
  it("confirms a listed invitation with the server's caller and room", async () => {
    const native = fakeNative();
    const s = server({ "GET /companies/co_1/calls/incoming": () => ({ calls: [{ id: "call_1", kind: "video", callerName: "Alice", conversationName: "Board" }] }) });
    const decision = await validateNativeCall({ native, request: s.request, userId: "bob", deviceId: "dev_phone", now: () => 1000 }, action);
    expect(decision.type).toBe("ring");
    expect(native.calls).toEqual(["confirm:call_1:Alice:Board:video"]);
    expect(s.log).toEqual(["GET /companies/co_1/calls/incoming"]);
    expect(nativeCallMirror.get("call_1")?.state).toBe("ringing");
  });

  it("U-NOTIF-13: tells the chat of a call only after it rings with its names", async () => {
    const native = fakeNative();
    const describe = vi.fn((call: { conversationId?: string }) => void native.calls.push(`describe:${call.conversationId}`));
    const row = { id: "call_1", kind: "video", callerName: "Alice", conversationName: "Board", conversationId: "room_1" };
    const s = server({ "GET /companies/co_1/calls/incoming": () => ({ calls: [row] }) });
    await validateNativeCall({ native, request: s.request, userId: "bob", deviceId: "dev_phone", now: () => 1000, describe }, action);
    expect(native.calls).toEqual(["confirm:call_1:Alice:Board:video", "describe:room_1"]);
    const gone = server({ "GET /companies/co_1/calls/incoming": () => ({ calls: [] }), "GET /companies/co_1/calls/call_1": () => { throw new ApiError(404); } });
    await validateNativeCall({ native, request: gone.request, userId: "bob", deviceId: "dev_phone", now: () => 1000, describe }, action);
    expect(describe).toHaveBeenCalledTimes(1);
  });

  it("dismisses a call answered on another device of the person (T028 reservation)", async () => {
    const native = fakeNative();
    nativeCallMirror.set({ callId: "call_1", companyId: "co_1", state: "ringing" });
    const s = server({
      "GET /companies/co_1/calls/incoming": () => ({ calls: [] }),
      "GET /companies/co_1/calls/call_1": () => ({
        call: { id: "call_1", state: "active", phase: "connecting" },
        participants: [{ userId: "bob", state: "accepted", deviceId: "dev_web" }],
      }),
    });
    await validateNativeCall({ native, request: s.request, userId: "bob", deviceId: "dev_phone", now: () => 1000 }, action);
    expect(native.calls).toEqual(["dismiss:call_1:answered_elsewhere"]);
    expect(nativeCallMirror.get("call_1")).toBeUndefined();
  });

  it("dismisses a cancelled call and a call the person can no longer see", async () => {
    for (const [routes, reason] of [
      [{ "GET /companies/co_1/calls/call_1": () => ({ call: { id: "call_1", state: "ended", phase: "cancelled" }, participants: [] }) }, "cancelled"],
      [{ "GET /companies/co_1/calls/call_1": () => { throw new ApiError(404); } }, "unavailable"],
    ] as const) {
      const native = fakeNative();
      const s = server({ "GET /companies/co_1/calls/incoming": () => ({ calls: [] }), ...routes });
      await validateNativeCall({ native, request: s.request, userId: "bob", deviceId: "dev_phone", now: () => 1000 }, action);
      expect(native.calls).toEqual([`dismiss:call_1:${reason}`]);
    }
  });

  it("keeps the provisional ring when the server is unreachable", async () => {
    const native = fakeNative();
    const s = server({});
    const decision = await validateNativeCall({ native, request: s.request, userId: "bob", deviceId: "dev_phone", now: () => 1000 }, action);
    expect(decision).toEqual({ type: "retry" });
    expect(native.calls).toEqual([]);
  });

  it("never moves a call this device is answering back to ringing", async () => {
    const native = fakeNative();
    nativeCallMirror.set({ callId: "call_1", companyId: "co_1", state: "answering" });
    const s = server({ "GET /companies/co_1/calls/incoming": () => ({ calls: [{ id: "call_1", kind: "video", callerName: "Alice" }] }) });
    await validateNativeCall({ native, request: s.request, userId: "bob", deviceId: "dev_phone", now: () => 1000 }, action);
    expect(native.calls).toEqual([]);
  });
});

function answerContext(routes: Record<string, (body?: unknown) => unknown>, overrides: Partial<AnswerContext> = {}) {
  const native = fakeNative();
  const s = server(routes);
  const order: string[] = [];
  const setCall = vi.fn();
  const ctx: AnswerContext = {
    native,
    request: ((path: string, method?: string, body?: unknown) => {
      order.push(`${method ?? "GET"} ${path}`);
      return (s.request as never as (p: string, m?: string, b?: unknown) => Promise<unknown>)(path, method, body);
    }) as never,
    userId: "bob",
    deviceId: "dev_phone",
    prejoin: vi.fn(async (kind: string) => {
      order.push(`prejoin:${kind}`);
      return ok;
    }),
    connect: vi.fn(async (company: string, device: string, id: string, kind: string) => {
      order.push(`connect:${company}:${device}:${id}:${kind}`);
      return { call: { id } };
    }),
    setCall,
    ...overrides,
  };
  return { ctx, native, order, setCall, log: s.log };
}

describe("answerFromNative", () => {
  it("runs prejoin, then the T028 reservation with this device, then the join", async () => {
    const t = answerContext({ "POST /companies/co_1/calls/call_1/answer": (body) => ({ participant: { reservationId: "rsv_1" }, body }) });
    const result = await answerFromNative(t.ctx, { ...action, action: "answer" });
    expect(result).toEqual({ ok: true });
    expect(t.order).toEqual(["prejoin:video", "POST /companies/co_1/calls/call_1/answer", "connect:co_1:dev_phone:call_1:video"]);
    expect(t.native.calls).toEqual(["answered:call_1"]);
    expect(t.setCall).toHaveBeenCalledWith({ call: { id: "call_1" } });
    expect(nativeCallMirror.get("call_1")?.state).toBe("active");
  });

  it("takes no reservation when prejoin blocks (microphone off), so other devices keep ringing", async () => {
    const t = answerContext({}, {
      prejoin: vi.fn(async () => ({ ok: false, blocking: "Microphone access is off for Workspace.", audioOnly: false, warning: "" })),
    });
    const result = await answerFromNative(t.ctx, { ...action, action: "answer" });
    expect(result).toEqual({ ok: false, reason: "failed", message: "Microphone access is off for Workspace." });
    expect(t.log).toEqual([]);
    expect(t.native.calls).toEqual(["dismiss:call_1:failed"]);
    expect(t.setCall).not.toHaveBeenCalled();
  });

  it("dismisses when another device won the reservation or the call expired", async () => {
    for (const [error, reason] of [
      [new ApiError(409, "answered_elsewhere"), "answered_elsewhere"],
      [new ApiError(410, "call_expired"), "missed"],
      [new ApiError(410, "call_ended"), "ended"],
    ] as const) {
      const t = answerContext({ "POST /companies/co_1/calls/call_1/answer": () => { throw error; } });
      const result = await answerFromNative(t.ctx, { ...action, action: "answer" });
      expect(result.ok).toBe(false);
      expect(t.native.calls).toEqual([`dismiss:call_1:${reason}`]);
      expect(t.ctx.connect).not.toHaveBeenCalled();
      expect(nativeCallMirror.get("call_1")).toBeUndefined();
    }
  });

  it("ends the native call when the join fails after the reservation", async () => {
    const t = answerContext(
      { "POST /companies/co_1/calls/call_1/answer": () => ({}) },
      { connect: vi.fn(async () => { throw new Error("Could not connect"); }) },
    );
    expect(await answerFromNative(t.ctx, { ...action, action: "answer" })).toEqual({ ok: false, reason: "failed", message: "Could not connect" });
    expect(t.native.calls).toEqual(["answered:call_1", "dismiss:call_1:failed"]);
  });
});

describe("answerFromNative, fix round 1", () => {
  it("(I1) checks the camera for a video call before /answer, declares lifecycle reports, and hands the check to the join", async () => {
    let body: unknown;
    const t = answerContext({
      "POST /companies/co_1/calls/call_1/answer": (b) => {
        body = b;
        return { participant: { reservationId: "rsv_1" } };
      },
    });
    expect(await answerFromNative(t.ctx, { ...action, action: "answer" })).toEqual({ ok: true });
    expect(t.ctx.prejoin).toHaveBeenCalledTimes(1);
    expect(t.ctx.prejoin).toHaveBeenCalledWith("video");
    expect(body).toEqual({ deviceId: "dev_phone", lifecycleReports: true });
    expect(t.ctx.connect).toHaveBeenCalledWith("co_1", "dev_phone", "call_1", "video", ok);
  });

  it("(I2) resolves an answer cancelled on the way by reading the call: continues when the reservation is this device's", async () => {
    const t = answerContext({
      "POST /companies/co_1/calls/call_1/answer": () => {
        throw new Error("Request was cancelled.");
      },
      "GET /companies/co_1/calls/call_1": () => ({
        call: { id: "call_1", state: "active", phase: "connecting" },
        participants: [{ userId: "bob", state: "accepted", deviceId: "dev_phone", reservationId: "rsv_1" }],
      }),
    });
    expect(await answerFromNative(t.ctx, { ...action, action: "answer" })).toEqual({ ok: true });
    expect(t.order).toEqual([
      "prejoin:video",
      "POST /companies/co_1/calls/call_1/answer",
      "GET /companies/co_1/calls/call_1",
      "connect:co_1:dev_phone:call_1:video",
    ]);
    expect(t.ctx.prejoin).toHaveBeenCalledTimes(1);
  });

  it("(I2) an unknown answer whose reservation is not ours stops: another device, or still ringing", async () => {
    for (const [participants, reason] of [
      [[{ userId: "bob", state: "accepted", deviceId: "dev_web" }], "answered_elsewhere"],
      [[{ userId: "bob", state: "invited" }], "failed"],
    ] as const) {
      resetNativeCalls("logout");
      const t = answerContext({
        "POST /companies/co_1/calls/call_1/answer": () => {
          throw new ApiError(0, "network");
        },
        "GET /companies/co_1/calls/call_1": () => ({ call: { id: "call_1", state: "active", phase: "ringing" }, participants }),
      });
      const result = await answerFromNative(t.ctx, { ...action, action: "answer" });
      expect(result).toMatchObject({ ok: false, reason });
      expect(t.ctx.connect).not.toHaveBeenCalled();
      expect(t.native.calls).toEqual([`dismiss:call_1:${reason}`]);
    }
  });

  it("(I2) releases the reservation when the join fails after /answer", async () => {
    let report: unknown;
    const t = answerContext(
      {
        "POST /companies/co_1/calls/call_1/answer": () => ({ participant: { reservationId: "rsv_9", deviceId: "dev_phone" } }),
        "POST /companies/co_1/calls/call_1/participant": (b) => {
          report = b;
          return { ok: true };
        },
      },
      { connect: vi.fn(async () => { throw new Error("Could not connect"); }) },
    );
    expect(await answerFromNative(t.ctx, { ...action, action: "answer" })).toMatchObject({ ok: false, reason: "failed" });
    expect(report).toEqual({ deviceId: "dev_phone", reservationId: "rsv_9", seq: 1, event: "left", reason: "error" });
    expect(t.order.at(-1)).toBe("POST /companies/co_1/calls/call_1/participant");
    expect(nativeCallMirror.get("call_1")).toBeUndefined();
  });

  it("an audio call checks the microphone only", async () => {
    const t = answerContext({ "POST /companies/co_1/calls/call_1/answer": () => ({}) });
    await answerFromNative(t.ctx, { ...action, kind: "audio", action: "answer" });
    expect(t.ctx.prejoin).toHaveBeenCalledWith("audio");
  });
});

describe("declineFromNative", () => {
  it("stops ringing and declines through T028", async () => {
    const native = fakeNative();
    const s = server({ "POST /companies/co_1/calls/call_1/decline": () => ({ ok: true }) });
    expect(await declineFromNative({ native, request: s.request, userId: "bob", deviceId: "dev_phone" }, { ...action, action: "decline" })).toBe(true);
    expect(native.calls).toEqual(["dismiss:call_1:declined"]);
    expect(s.log).toEqual(["POST /companies/co_1/calls/call_1/decline"]);
  });

  it("treats a call that is already gone as declined", async () => {
    const native = fakeNative();
    const s = server({ "POST /companies/co_1/calls/call_1/decline": () => { throw new ApiError(410, "call_ended"); } });
    expect(await declineFromNative({ native, request: s.request, userId: "bob", deviceId: "dev_phone" }, { ...action, action: "decline" })).toBe(true);
  });
});

// T030 fix round 2 (N1): a late answer after the native timeout never takes
// the reservation, and a dismissal while /answer is in flight gives it back.
describe("answerFromNative, fix round 2", () => {
  it("takes no reservation when the native call is no longer being answered", async () => {
    const t = answerContext({ "POST /companies/co_1/calls/call_1/answer": () => ({ participant: { reservationId: "rsv_1" } }) });
    t.native.native.state = "";
    const result = await answerFromNative(t.ctx, { ...action, action: "answer" });
    expect(result).toMatchObject({ ok: false, reason: "failed", message: "The call was not answered in time." });
    expect(t.order).toEqual([]);
    expect(t.log).toEqual([]);
    expect(nativeCallMirror.get("call_1")).toBeUndefined();
  });

  it("does nothing for an answer delivered twice to a call already joined", async () => {
    const t = answerContext({});
    t.native.native.state = "active";
    await expect(answerFromNative(t.ctx, { ...action, action: "answer" })).resolves.toEqual({ ok: true });
    expect(t.order).toEqual([]);
  });

  it("releases the reservation when the native timeout dismissed the call during /answer", async () => {
    const native = { state: "answering" };
    const t = answerContext({
      "POST /companies/co_1/calls/call_1/answer": () => {
        native.state = "";
        return { participant: { reservationId: "rsv_9" } };
      },
      "POST /companies/co_1/calls/call_1/participant": (body) => body,
    });
    t.native.callState.mockImplementation(async () => native.state);
    const result = await answerFromNative(t.ctx, { ...action, action: "answer" });
    expect(result).toMatchObject({ ok: false, reason: "failed" });
    expect(t.order).toEqual([
      "prejoin:video",
      "POST /companies/co_1/calls/call_1/answer",
      "POST /companies/co_1/calls/call_1/participant",
    ]);
    expect(t.ctx.connect).not.toHaveBeenCalled();
    expect(t.native.calls).not.toContain("answered:call_1");
    expect(nativeCallMirror.get("call_1")).toBeUndefined();
  });

  it("releases the reservation the unknown-outcome path found when the call was dismissed meanwhile", async () => {
    const native = { state: "answering" };
    const bodies: unknown[] = [];
    const t = answerContext({
      "POST /companies/co_1/calls/call_1/answer": () => {
        native.state = "";
        throw new ApiError(0, "timeout");
      },
      "GET /companies/co_1/calls/call_1": () => ({
        call: { id: "call_1", state: "active", phase: "connecting" },
        participants: [{ userId: "bob", state: "accepted", deviceId: "dev_phone", reservationId: "rsv_7" }],
      }),
      "POST /companies/co_1/calls/call_1/participant": (body) => void bodies.push(body),
    });
    t.native.callState.mockImplementation(async () => native.state);
    await expect(answerFromNative(t.ctx, { ...action, action: "answer" })).resolves.toMatchObject({ ok: false });
    expect(bodies).toEqual([{ deviceId: "dev_phone", reservationId: "rsv_7", seq: 1, event: "left", reason: "error" }]);
    expect(t.ctx.connect).not.toHaveBeenCalled();
  });
});
