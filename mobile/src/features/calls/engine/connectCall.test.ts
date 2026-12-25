// U-CALL-02: joining. The order of the checks, a change of account, and the place given back after an error.
import { beforeEach, expect, it, vi } from "vitest";
import type { PrejoinResult } from "../../../../../shared/communication/callMedia";
import { connectNativeCall, requestCallPermissions, startNativeChatCall, stopNativeCall } from "./connectCall";

const env = vi.hoisted(() => ({
  steps: [] as string[],
  platform: "ios",
  service: undefined as undefined | { start: () => Promise<void>; stop: () => void },
  telecom: false,
  kitOwnsAudio: false,
  prejoin: vi.fn(),
  join: vi.fn(),
  client: {
    token: "token",
    endpoint: "https://server",
    generation: 1,
    userId: "me",
    request: vi.fn(),
    requestCall: vi.fn(),
  },
}));
vi.mock("react-native", () => ({
  Platform: { get OS() { return env.platform; } },
  NativeModules: { get SchachCallService() { return env.service; } },
}));
vi.mock("@livekit/react-native", () => ({
  AudioSession: {
    configureAudio: async () => void env.steps.push("set audio"),
    startAudioSession: async () => void env.steps.push("start audio"),
    stopAudioSession: async () => void env.steps.push("stop audio"),
  },
}));
vi.mock("../../../client", () => ({ client: env.client }));
vi.mock("../../../callPrejoin", () => ({ nativePrejoin: env.prejoin }));
vi.mock("../../../callPlace", () => ({ joinNativePlace: env.join }));
vi.mock("../../../callAudio", () => ({
  holdCallAudio: async () => void env.steps.push("hold voice notes"),
  releaseCallAudio: () => void env.steps.push("free voice notes"),
}));
vi.mock("../../../callsNative/activeCall", () => ({
  beginNativeCallAudio: async () => env.telecom,
  endNativeCallAudio: () => void env.steps.push("end phone call"),
  nativeCallOwnsAudio: (id?: string) => id === "owned",
}));
vi.mock("../../../callsNative/iosCallKitState", () => ({ iosCallKitOwnsAudio: (id?: string) => !!id && env.kitOwnsAudio }));

const ready: PrejoinResult = { ok: true, blocking: "", audioOnly: false, warning: "" };
const grant = (kind = "audio") => ({
  token: "t",
  url: "u",
  participant: { reservationId: "seat" },
  call: { id: "call", kind, version: 1 },
});
const givenBack = () => env.client.request.mock.calls.filter(([path]) => String(path).endsWith("/participant"));

beforeEach(() => {
  env.steps = [];
  env.platform = "ios";
  env.service = undefined;
  env.telecom = false;
  env.kitOwnsAudio = false;
  Object.assign(env.client, { token: "token", endpoint: "https://server", generation: 1 });
  env.client.request.mockReset().mockResolvedValue({ id: "call" });
  env.client.requestCall.mockReset().mockResolvedValue(grant());
  env.prejoin.mockReset().mockImplementation(async () => {
    env.steps.push("ask permission");
    return ready;
  });
  env.join.mockReset().mockImplementation(async () => {
    env.steps.push("take place");
    return grant();
  });
});

it("asks for the microphone, takes the place, then opens the audio", async () => {
  const connection = await connectNativeCall("c", "phone", "call", "audio");
  expect(env.steps).toEqual(["ask permission", "take place", "hold voice notes", "set audio", "start audio"]);
  expect(connection).toMatchObject({ token: "t", deviceId: "phone", prejoin: { audioOnly: false, warning: "" } });
  expect(givenBack()).toEqual([]);
});

it("takes no place and starts no call without a microphone", async () => {
  env.prejoin.mockResolvedValue({ ...ready, ok: false, blocking: "Microphone permission is required to join a call." });
  await expect(requestCallPermissions("audio")).rejects.toThrow("Microphone permission is required");
  await expect(connectNativeCall("c", "phone", "call", "audio")).rejects.toThrow("Microphone permission is required");
  await expect(startNativeChatCall("c", "a", "phone", "audio", "key", () => true)).rejects.toThrow("Microphone permission is required");
  expect(env.join).not.toHaveBeenCalled();
  expect(env.client.request).not.toHaveBeenCalled();
});

it("joins a video call with sound only when the camera is missing, or was never checked", async () => {
  env.join.mockResolvedValue(grant("video"));
  env.prejoin.mockResolvedValue({ ...ready, audioOnly: true, warning: "Your camera is blocked." });
  expect((await connectNativeCall("c", "phone", "call", "video")).prejoin).toEqual({ audioOnly: true, warning: "Your camera is blocked." });
  // The check ran for a voice call before the answer. Nobody is asked again after it.
  env.prejoin.mockClear();
  const answered = await connectNativeCall("c", "phone", "call", "audio", { ...ready, startMuted: true });
  expect(answered.prejoin).toEqual({ audioOnly: true, warning: "", startMuted: true });
  expect(env.prejoin).not.toHaveBeenCalled();
});

it("stops when the account changes while the phone asks for permission", async () => {
  env.prejoin.mockImplementation(async () => {
    env.client.token = "other person";
    return ready;
  });
  await expect(connectNativeCall("c", "phone", "call", "audio")).rejects.toThrow("The account changed during call setup.");
  expect(env.join).not.toHaveBeenCalled();
});

it("gives the place back when the company changed after it was taken", async () => {
  env.join.mockImplementation(async () => {
    env.client.generation++;
    return grant();
  });
  await expect(connectNativeCall("c", "phone", "call", "audio")).rejects.toThrow("Company or session changed during call setup.");
  expect(givenBack()).toEqual([
    ["/companies/c/calls/call/participant", "POST", { deviceId: "phone", reservationId: "seat", seq: 1, event: "left", reason: "error" }],
  ]);
  expect(env.steps).toEqual(["ask permission", "end phone call", "stop audio", "free voice notes"]);
  // An answer from the lock screen has its own rule: going to the background does not stop it.
  await expect(connectNativeCall("c", "phone", "call", "audio", ready, () => true)).resolves.toMatchObject({ token: "t" });
});

it("gives nothing back when the server refused the place, and stops the audio, also beside a call of CallKit (T031)", async () => {
  env.kitOwnsAudio = true;
  env.join.mockRejectedValue(Object.assign(new Error("The call is full."), { status: 409 }));
  await expect(connectNativeCall("c", "phone", "call", "audio")).rejects.toMatchObject({ status: 409 });
  expect(givenBack()).toEqual([]);
  expect(env.steps).not.toContain("start audio");
  expect(env.steps.filter((step) => step === "stop audio")).toHaveLength(1);
});

it("moves a call to this phone, and joins a stage, with their own requests", async () => {
  await connectNativeCall("c", "phone", "call", "audio", ready, undefined, "handoff");
  await connectNativeCall("c", "phone", "call", "audio", ready, undefined, "token", true);
  expect(env.client.requestCall.mock.calls).toEqual([
    ["/companies/c/calls/call/handoff", "POST", { deviceId: "phone", stage: true }],
    ["/companies/c/calls/call/token", "POST", { deviceId: "phone", lifecycleReports: true, stage: true }],
  ]);
  expect(env.join).not.toHaveBeenCalled();
});

it("leaves the audio to Android when Android runs the call, and starts the own service if not", async () => {
  env.platform = "android";
  await expect(connectNativeCall("c", "phone", "call", "audio", ready)).rejects.toThrow("Install the current native development build");
  expect(givenBack()).toHaveLength(1);
  env.service = { start: async () => void env.steps.push("start service"), stop: () => void env.steps.push("stop service") };
  env.steps = [];
  await connectNativeCall("c", "phone", "call", "audio", ready);
  expect(env.steps).toEqual(["take place", "hold voice notes", "start service", "set audio", "start audio"]);
  env.telecom = true;
  env.steps = [];
  await connectNativeCall("c", "phone", "call", "audio", ready);
  expect(env.steps).toEqual(["take place", "hold voice notes"]);
});

it("ends only the named call, and leaves the audio of a CallKit call to the iPhone", () => {
  stopNativeCall("other");
  expect(env.steps).toEqual(["stop audio", "free voice notes"]);
  env.steps = [];
  env.kitOwnsAudio = true;
  stopNativeCall("owned");
  expect(env.steps).toEqual(["end phone call", "free voice notes"]);
});

it("starts a call from a chat with the given key, and stops when the chat was left", async () => {
  await expect(startNativeChatCall("c", "a", "phone", "video", "key", () => true)).resolves.toMatchObject({ deviceId: "phone" });
  expect(env.client.request).toHaveBeenCalledWith("/companies/c/conversations/a/calls", "POST", { kind: "video", retryKey: "key" });
  env.join.mockClear();
  let here = true;
  env.client.request.mockImplementation(async () => {
    here = false;
    return { id: "call" };
  });
  await expect(startNativeChatCall("c", "a", "phone", "audio", "key", () => here)).rejects.toThrow("The conversation changed during call setup.");
  expect(env.join).not.toHaveBeenCalled();
});

it("asks for consent before it joins a recorded call, also one that starts in a chat or is a stage (T044)", async () => {
  const refused = Object.assign(new Error("Consent first."), { status: 409, code: "recording_consent_required" });
  const view = { id: "rec", callId: "call", state: "recording", myConsent: "pending" };
  env.client.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/recording")) return { recording: view, canRecord: false, available: true };
    if (path.endsWith("/consent")) return { recording: { ...view, myConsent: "granted" } };
    return { id: "call" };
  });
  const consents = () => env.client.request.mock.calls.filter(([path]) => String(path).endsWith("/consent")).map(([, , body]) => body);
  const ask = vi.fn(async (): Promise<"granted" | "declined"> => "granted");
  env.join.mockRejectedValueOnce(refused);
  await expect(startNativeChatCall("c", "a", "phone", "audio", "key", () => true, ask)).resolves.toMatchObject({ token: "t" });
  env.client.requestCall.mockRejectedValueOnce(refused);
  await expect(connectNativeCall("c", "phone", "call", "audio", ready, undefined, "token", true, ask)).resolves.toMatchObject({ token: "t" });
  expect(ask).toHaveBeenCalledTimes(2);
  expect(consents()).toEqual([
    { recordingId: "rec", decision: "granted" },
    { recordingId: "rec", decision: "granted" },
  ]);
  // A no keeps the person out, with the reason
  ask.mockResolvedValue("declined");
  env.join.mockClear();
  env.join.mockRejectedValueOnce(refused);
  await expect(connectNativeCall("c", "phone", "call", "audio", ready, undefined, "token", false, ask)).rejects.toThrow(
    "You cannot join this call while it is being recorded",
  );
  expect(env.join).toHaveBeenCalledOnce();
  expect(consents().at(-1)).toEqual({ recordingId: "rec", decision: "declined" });
});
