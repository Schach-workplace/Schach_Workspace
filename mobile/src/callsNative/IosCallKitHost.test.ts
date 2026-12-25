import { beforeEach, describe, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({
  token: "bearer",
  endpoint: "https://workspace.example.in",
  request: vi.fn(),
  requestCallKit: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({})),
}));
vi.mock("../client", () => ({ client }));
vi.mock("../features/shell/WorkspaceProvider", () => ({ useWorkspace: () => ({ restoring: true }) }));
vi.mock("../realtime", () => ({ acquireRealtime: () => undefined }));
// The consent sheet is UI; the join's consent step is tested through connectCallKitCall.
vi.mock("../features/calls/engine/useRecordingConsent", () => ({ useRecordingConsent: () => ({ ask: async () => "dismissed", view: null, answer: () => {} }) }));
vi.mock("../features/calls/incoming/ConsentSheet", () => ({ ConsentSheet: () => null }));
vi.mock("../callPrejoin", () => ({
  nativePrejoin: vi.fn(async (kind: string) => ({ ok: kind === "audio", blocking: kind === "audio" ? "" : "Camera is off.", audioOnly: false, warning: "Weak network", extra: 1 })),
}));

import { callKitPrejoin, connectCallKitCall, iosCallKitApi } from "./IosCallKitHost";

beforeEach(() => {
  client.request.mockReset();
  client.requestCallKit.mockReset();
  client.requestCallKit.mockResolvedValue({});
});

describe("IosCallKitHost server calls (T031 fix round 1)", () => {
  it("sends every CallKit request through the contextual CallKit scope, never the ordinary one", async () => {
    await iosCallKitApi.callState("co_2", "call_1");
    await iosCallKitApi.answer("co_2", "call_1", "dev");
    await iosCallKitApi.decline("co_2", "call_1");
    await iosCallKitApi.release("co_2", "call_1", "dev", "rsv_1");
    await iosCallKitApi.registerVoip("dev", "a".repeat(64), "production");
    await iosCallKitApi.unregisterVoip("dev");
    expect(client.request).not.toHaveBeenCalled();
    expect(client.requestCallKit.mock.calls).toEqual([
      ["/companies/co_2/calls/call_1"],
      ["/companies/co_2/calls/call_1/answer", "POST", { deviceId: "dev", lifecycleReports: true }],
      ["/companies/co_2/calls/call_1/decline", "POST"],
      ["/companies/co_2/calls/call_1/participant", "POST", { deviceId: "dev", reservationId: "rsv_1", seq: 1, event: "left", reason: "user_left" }],
      ["/devices/dev/voip", "PUT", { token: "a".repeat(64), environment: "production" }],
      ["/devices/dev/voip", "DELETE"],
    ]);
  });

  it("joins in the call's own company with lifecycle reports announced", async () => {
    client.requestCallKit.mockResolvedValueOnce({ token: "jwt", url: "wss://lk", call: { id: "call_1", kind: "audio", version: 1 } });
    const connection = await connectCallKitCall(
      { callId: "call_1", companyId: "co_2", conversationId: "cv", deviceId: "dev", kind: "audio", callerName: "Alice", expiresAt: 1 },
      { audioOnly: true, warning: "" },
    );
    expect(client.requestCallKit).toHaveBeenCalledWith("/companies/co_2/calls/call_1/token", "POST", { deviceId: "dev", lifecycleReports: true });
    expect(connection).toMatchObject({ companyId: "co_2", deviceId: "dev", prejoin: { audioOnly: true, warning: "" } });
  });

  // T044 integration: a CallKit answer asks for recording consent when the
  // token waits for it, records the decision and retries the token once.
  it("asks for recording consent before a CallKit join", async () => {
    client.requestCallKit
      .mockRejectedValueOnce(Object.assign(new Error("Consent first."), { code: "recording_consent_required" }))
      .mockResolvedValueOnce({ token: "jwt", url: "wss://lk", call: { id: "call_1", kind: "audio", version: 1 } });
    client.request.mockImplementation(async (path: string) =>
      path.endsWith("/recording")
        ? { recording: { id: "rec_1", callId: "call_1", state: "recording", myConsent: "pending" }, canRecord: false, available: true }
        : { recording: { id: "rec_1", callId: "call_1", state: "recording", myConsent: "granted" } },
    );
    const ask = vi.fn(async () => "granted" as const);
    const invitation = { callId: "call_1", companyId: "co_2", conversationId: "cv", deviceId: "dev", kind: "audio" as const, callerName: "Alice", expiresAt: 1 };
    await connectCallKitCall(invitation, { audioOnly: false, warning: "" }, ask);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(client.request).toHaveBeenCalledWith("/companies/co_2/calls/call_1/recording/consent", "POST", { recordingId: "rec_1", decision: "granted" });
    expect(client.requestCallKit.mock.calls.filter(([path]) => String(path).endsWith("/token"))).toHaveLength(2);
    // Declining keeps the person out: no second token.
    client.requestCallKit.mockReset();
    client.requestCallKit.mockRejectedValueOnce(Object.assign(new Error("Consent first."), { code: "recording_consent_required" }));
    await expect(connectCallKitCall(invitation, { audioOnly: false, warning: "" }, async () => "declined")).rejects.toThrow(/declined/);
    expect(client.requestCallKit).toHaveBeenCalledTimes(1);
  });

  it("maps the prejoin result in one adapter", async () => {
    await expect(callKitPrejoin("audio")).resolves.toEqual({ ok: true, blocking: "", audioOnly: false, warning: "Weak network" });
    await expect(callKitPrejoin("video")).resolves.toEqual({ ok: false, blocking: "Camera is off.", audioOnly: false, warning: "Weak network" });
  });
});
