import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../client", () => ({ client: { token: "", restore: vi.fn(), request: vi.fn() } }));
vi.mock("../notifications", () => ({ reportNotificationReceipt: vi.fn(async () => undefined) }));
vi.mock("expo-secure-store", () => ({ getItemAsync: vi.fn(async () => null) }));

import { nativeCallMirror, resetNativeCalls } from "../../../shared/communication/nativeCallMirror";
import { runNativeCallTask, VALIDATE_RETRY_MS, type HeadlessDeps } from "./headless";

class ApiError extends Error {
  constructor(public status: number, public code = "") {
    super(code || String(status));
  }
}

function deps(routes: Record<string, () => unknown>, overrides: Partial<HeadlessDeps> = {}) {
  const native = {
    log: [] as string[],
    capability: vi.fn(),
    arm: vi.fn(),
    reset: vi.fn(async (reason: string) => void native.log.push(`reset:${reason}`)),
    confirmIncoming: vi.fn(async (id: string, caller: string) => {
      native.log.push(`confirm:${id}:${caller}`);
      return true;
    }),
    dismissIncoming: vi.fn(async (id: string, reason: string) => void native.log.push(`dismiss:${id}:${reason}`)),
    markAnswered: vi.fn(),
    startCall: vi.fn(),
    setCallActive: vi.fn(),
    endCall: vi.fn(),
    requestAudioRoute: vi.fn(),
    audioState: vi.fn(),
    takePendingActions: vi.fn(),
    addListener: vi.fn(),
    removeListeners: vi.fn(),
  };
  let clock = 1_000;
  const requests: string[] = [];
  const d: HeadlessDeps = {
    native: native as never,
    restore: vi.fn(async () => undefined),
    token: () => "session-token",
    request: (async (path: string, method = "GET") => {
      requests.push(`${method} ${path}`);
      const handler = routes[`${method} ${path}`];
      if (!handler) throw new ApiError(500);
      return handler();
    }) as never,
    deviceFor: vi.fn(async (user: string) => (user === "bob" ? "dev_phone" : null)),
    receipt: vi.fn(async () => undefined),
    sleep: vi.fn(async (ms: number) => {
      clock += ms;
    }),
    now: () => clock,
    ...overrides,
  };
  return { d, native, requests };
}

const session = () => ({ user: { id: "bob" }, companies: [{ id: "co_1" }] });
const validate = { action: "validate", callId: "call_1", companyId: "co_1", eventId: "evt_1", kind: "audio", expiresAt: "60000" };

beforeEach(() => resetNativeCalls("logout"));

describe("runNativeCallTask", () => {
  it("re-validates a pushed invitation, rings with the server's caller and records it displayed", async () => {
    const t = deps({
      "GET /auth/session": session,
      "GET /companies/co_1/calls/incoming": () => ({ calls: [{ id: "call_1", kind: "audio", callerName: "Alice" }] }),
    });
    await runNativeCallTask(validate, t.d);
    expect(t.native.log).toEqual(["confirm:call_1:Alice"]);
    expect(t.d.receipt).toHaveBeenCalledWith("co_1", "evt_1", "dev_phone");
  });

  it("marks the call natively ringing before any network round trip", async () => {
    let seen: string | undefined;
    const t = deps({
      "GET /auth/session": () => {
        seen = nativeCallMirror.get("call_1")?.state;
        return session();
      },
      "GET /companies/co_1/calls/incoming": () => ({ calls: [{ id: "call_1", kind: "audio", callerName: "Alice" }] }),
    });
    await runNativeCallTask(validate, t.d);
    expect(seen).toBe("provisional");
  });

  it("resets the native surface when this phone is signed out", async () => {
    const t = deps({}, { token: () => "" });
    await runNativeCallTask(validate, t.d);
    expect(t.native.log).toEqual(["reset:signed_out"]);
    const revoked = deps({ "GET /auth/session": () => { throw new ApiError(401); } });
    await runNativeCallTask(validate, revoked.d);
    expect(revoked.native.log).toEqual(["reset:signed_out"]);
    expect(nativeCallMirror.get("call_1")).toBeUndefined();
  });

  it("dismisses an invitation for a company the person no longer belongs to", async () => {
    const t = deps({ "GET /auth/session": () => ({ user: { id: "bob" }, companies: [{ id: "co_2" }] }) });
    await runNativeCallTask(validate, t.d);
    expect(t.native.log).toEqual(["dismiss:call_1:unavailable"]);
    expect(t.requests).toEqual(["GET /auth/session"]);
  });

  it("keeps the provisional ring and re-checks while offline, never past the ring expiry", async () => {
    const t = deps({ "GET /auth/session": session });
    await runNativeCallTask(validate, t.d);
    expect(t.native.log).toEqual([]);
    const sleeps = (t.d.sleep as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(sleeps).toBeGreaterThan(0);
    expect(1_000 + sleeps * VALIDATE_RETRY_MS).toBeLessThan(60_000);
  });

  it("declines through the server", async () => {
    const t = deps({ "GET /auth/session": session, "POST /companies/co_1/calls/call_1/decline": () => ({ ok: true }) });
    await runNativeCallTask({ ...validate, action: "decline" }, t.d);
    expect(t.native.log).toEqual(["dismiss:call_1:declined"]);
    expect(t.requests).toContain("POST /companies/co_1/calls/call_1/decline");
  });

  it("ignores malformed actions and actions answered in the app", async () => {
    const t = deps({ "GET /auth/session": session });
    await runNativeCallTask({ ...validate, callId: "../x" }, t.d);
    await runNativeCallTask({ ...validate, action: "answer" }, t.d);
    expect(t.requests).toEqual([]);
  });
});
