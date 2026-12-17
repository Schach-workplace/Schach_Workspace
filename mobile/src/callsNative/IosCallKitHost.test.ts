import { beforeEach, describe, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({
  token: "bearer",
  endpoint: "https://workspace.example.in",
  request: vi.fn(),
  requestCallKit: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({})),
}));
vi.mock("../client", () => ({ client }));
vi.mock("../Workspace", () => ({ useWorkspace: () => ({ restoring: true }) }));
vi.mock("../realtime", () => ({ acquireRealtime: () => undefined }));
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

  it("maps the prejoin result in one adapter", async () => {
    await expect(callKitPrejoin("audio")).resolves.toEqual({ ok: true, blocking: "", audioOnly: false, warning: "Weak network" });
    await expect(callKitPrejoin("video")).resolves.toEqual({ ok: false, blocking: "Camera is off.", audioOnly: false, warning: "Weak network" });
  });
});
