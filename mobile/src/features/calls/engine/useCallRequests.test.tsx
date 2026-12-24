// @vitest-environment happy-dom
// C-CALL-17: video in a voice call, one presenter, "please turn on your microphone". An older server has no buttons for
// them, and nobody turns on the microphone or the camera of somebody else.
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CallRoomState } from "./callRoomContext";
import type { CallFacts } from "./useCallFacts";
import { UNMUTE_ASKED_MS, useCallRequests, type CallRequests } from "./useCallRequests";

const env = vi.hoisted(() => ({
  request: vi.fn(async (_path: string, _method: string, _body: Record<string, unknown>): Promise<unknown> => ({})),
  permissions: vi.fn(async (_kind: string) => ({ ok: true, blocking: "", audioOnly: false, warning: "" })),
  setCamera: vi.fn(async (_on: boolean, _options?: object) => {}),
  setMicrophone: vi.fn(async (_on: boolean) => {}),
  me: { isMicrophoneEnabled: false, isCameraEnabled: false },
  shared: "idle",
  shareStart: vi.fn(),
  shareOptions: {} as Record<string, unknown>,
}));
vi.mock("@livekit/react-native", () => {
  const localParticipant = { setCameraEnabled: env.setCamera, setMicrophoneEnabled: env.setMicrophone };
  const permissions = { canPublish: true, canPublishSources: [] };
  return {
    useLocalParticipant: () => ({ ...env.me, localParticipant }),
    useLocalParticipantPermissions: () => permissions,
  };
});
vi.mock("../../../client", () => ({
  client: { requestCall: env.request },
  NativeApiError: class extends Error {
    status = 0;
    code = "";
  },
}));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => ({ session: { user: { id: "me" } } }) }));
vi.mock("./connectCall", () => ({ requestCallPermissions: env.permissions }));
vi.mock("./useScreenShare", () => {
  const controller = {
    state: () => ({ status: env.shared, notice: "" }),
    start: async () => {
      env.shareStart();
      env.shared = "sharing";
    },
    stop: async () => void (env.shared = "idle"),
  };
  return {
    useScreenShare: (options: { connected: boolean }) => {
      env.shareOptions = { ...options };
      return {
        capability: { visible: true, supported: true, limitation: "" },
        connected: options.connected,
        controller,
        state: controller.state(),
        Picker: null,
        pickerRef: { current: null },
        pickerReady: true,
        guidance: "",
        banner: null,
      };
    },
  };
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const NAMES: Record<string, string> = { aditi: "Aditi Rao", rohan: "Rohan Mehta" };
const nameOf = (id: string) => NAMES[id] ?? "";
const everything = { video: true, present: true, askUnmute: true };
const setServerRights = vi.fn();
const userChanged = vi.fn();
const refused = (status: number, code: string) => Object.assign(new Error("SERVER"), { status, code });

let root: Root;
let requests: CallRequests;
let room: CallRoomState;
let facts: CallFacts;
function Probe(props: { room: CallRoomState; facts: CallFacts | null }) {
  const value = useCallRequests({ ...props, nameOf });
  useLayoutEffect(() => {
    requests = value;
  });
  return null;
}
const show = (changes: Partial<CallFacts> = {}, inRoom: Partial<CallRoomState> = {}) => {
  facts = { ...facts, ...changes };
  room = { ...room, ...inRoom };
  return act(async () => root.render(<Probe room={room} facts={facts} />));
};
const sent = () => env.request.mock.calls.map(([path, method, body]) => [path, method, body]);

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  env.request.mockResolvedValue({});
  env.permissions.mockResolvedValue({ ok: true, blocking: "", audioOnly: false, warning: "" });
  env.me = { isMicrophoneEnabled: false, isCameraEnabled: false };
  env.shared = "idle";
  room = {
    connection: { call: { id: "x", kind: "audio" } },
    company: "c",
    connected: true,
    video: false,
    publish: { sources: ["microphone"] },
    meeting: null,
    onStage: false,
    facing: "user",
    userChanged,
    setServerRights,
  } as unknown as CallRoomState;
  facts = {
    phase: "active", live: true, word: "", answeredAt: 1, createdAt: 1, createdBy: "me", video: false, sources: ["microphone"],
    endReason: "", participants: [], can: everything, presenterId: "",
  };
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("has no buttons on a server without these functions", async () => {
  await show({ can: undefined, presenterId: undefined });
  expect(requests).toMatchObject({ turnOnVideo: undefined, askUnmute: undefined, instead: undefined, mayPresent: false });
  await show({ can: { video: false, present: false, askUnmute: false } });
  expect(requests).toMatchObject({ turnOnVideo: undefined, askUnmute: undefined, mayPresent: false });
});

it("leaves a meeting and a stage to their own rules", async () => {
  await show({}, { onStage: true });
  expect(requests).toMatchObject({ turnOnVideo: undefined, askUnmute: undefined, mayPresent: false });
  await show({}, { onStage: false, meeting: { meetingId: "m", occurrenceId: "o" } as never });
  expect(requests).toMatchObject({ turnOnVideo: undefined, askUnmute: undefined, mayPresent: false });
  expect(setServerRights).not.toHaveBeenCalled();
});

it("makes a video call out of a voice call and turns on only my camera", async () => {
  await show();
  env.request.mockResolvedValue({ publish: { sources: ["microphone", "camera"] } });
  await act(async () => void (await Promise.all([requests.turnOnVideo?.(), requests.turnOnVideo?.()])));
  expect(sent()).toEqual([["/companies/c/calls/x/kind", "POST", { kind: "video" }]]);
  expect(setServerRights).toHaveBeenLastCalledWith({ video: true, sources: ["microphone", "camera"] });
  expect(env.setCamera).toHaveBeenCalledExactlyOnceWith(true, { facingMode: "user" });
  await show({ video: true }, { video: true });
  // I did it: nobody has to tell me
  expect(requests).toMatchObject({ videoIsNew: false, turnOnVideo: undefined, problem: "" });
  expect(env.setMicrophone).not.toHaveBeenCalled();
});

it("tells that somebody else turned on video, and leaves my camera off", async () => {
  await show();
  await show({ video: true, sources: ["microphone", "camera"] }, { video: true });
  expect(setServerRights).toHaveBeenLastCalledWith({ video: true, sources: ["microphone", "camera"] });
  expect(requests.videoIsNew).toBe(true);
  expect(env.setCamera).not.toHaveBeenCalled();
  env.me.isCameraEnabled = true;
  await show();
  expect(requests.videoIsNew).toBe(false);
});

it("stays a voice call when the phone has no camera for it, or the server says no", async () => {
  await show();
  env.permissions.mockResolvedValueOnce({ ok: true, blocking: "", audioOnly: true, warning: "Your camera is blocked." });
  await act(async () => requests.turnOnVideo?.());
  expect(requests).toMatchObject({ told: "Your camera is blocked.", turning: false });
  expect(env.request).not.toHaveBeenCalled();
  env.request.mockRejectedValueOnce(refused(403, "forbidden"));
  await act(async () => requests.turnOnVideo?.());
  expect(requests.problem).toBe("The video did not start. You cannot call in this chat.");
  expect(env.setCamera).not.toHaveBeenCalled();
});

it("asks a person to turn on the microphone, and says what became of it", async () => {
  await show();
  const ask = () => act(async () => requests.askUnmute?.("aditi", "Aditi"));
  await ask();
  expect(sent()).toEqual([["/companies/c/calls/x/ask-unmute", "POST", { userId: "aditi" }]]);
  expect(requests.told).toBe("Aditi is asked to turn on the microphone.");
  for (const [error, words] of [
    [refused(429, "unmute_asked"), "Aditi was asked a moment ago."],
    [refused(409, "person_not_in_call"), "Aditi is not in the call."],
    [refused(500, ""), "Aditi could not be asked. Try again."],
  ] as const) {
    env.request.mockRejectedValueOnce(error);
    await ask();
    expect(requests.told).toBe(words);
  }
});

it("shows who asks me for half a minute, and never turns on my microphone", async () => {
  await show({ unmuteRequest: { userId: "rohan", at: "1" } });
  expect(requests).toMatchObject({ askedBy: "Rohan", askedAt: "1" });
  await act(async () => void (await vi.advanceTimersByTimeAsync(UNMUTE_ASKED_MS)));
  expect(requests).toMatchObject({ askedBy: "", askedAt: "" });
  await show({ unmuteRequest: { userId: "rohan", at: "2" } });
  expect(requests.askedAt).toBe("2");
  // My own tap answers the question, also when the microphone is off again later
  env.me.isMicrophoneEnabled = true;
  await show();
  env.me.isMicrophoneEnabled = false;
  await show();
  expect(requests.askedBy).toBe("");
  expect(env.setMicrophone).not.toHaveBeenCalled();
});

it("presents from a voice call after the server said yes", async () => {
  await show();
  expect(requests.mayPresent).toBe(true);
  expect(env.shareOptions).toMatchObject({ kind: "video", publish: { sources: ["microphone", "screen_share"] } });
  await act(async () => requests.present.controller.start());
  expect(sent()).toEqual([["/companies/c/calls/x/present", "POST", { action: "start" }]]);
  expect(env.shareStart).toHaveBeenCalledOnce();
});

it("shows nothing when the server refuses", async () => {
  await show();
  env.request.mockRejectedValueOnce(refused(503, ""));
  await act(async () => requests.present.controller.start());
  expect(env.shareStart).not.toHaveBeenCalled();
  expect(requests.problem).toBe("You are not presenting. Check your internet, then try again.");
});

it("takes the place of the person who presents only by name", async () => {
  await show({ presenterId: "aditi" });
  expect(requests.instead?.name).toBe("Aditi");
  await act(async () => requests.instead?.start());
  expect(sent()).toEqual([["/companies/c/calls/x/present", "POST", { action: "start", replaces: "aditi" }]]);
  await show({ presenterId: "me" });
  expect(requests.instead).toBeUndefined();
});
