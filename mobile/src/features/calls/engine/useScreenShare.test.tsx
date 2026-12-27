// @vitest-environment happy-dom
// U-CALL-09: a share that was refused, or stopped from the notice of the phone, says so in clear words.
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SHARE_NOTICES } from "../../../../../shared/communication/callScreenShare";
import { useScreenShare, type ScreenShare, type ScreenShareOptions } from "./useScreenShare";

const env = vi.hoisted(() => ({
  setScreen: vi.fn(async (_on: boolean, ..._rest: unknown[]) => {}),
  phone: new Map<string, (event?: unknown) => void>(),
  room: new Map<string, (event?: unknown) => void>(),
  told: vi.fn(),
  capture: true,
  /** false: a build of the app without the phone's own module. */
  module: true,
  platform: "android",
  pickerShow: vi.fn(async (_tag: unknown) => {}),
  bridge: {} as { ScreenCapturePickerViewManager?: { show: (tag: unknown) => Promise<void> } },
}));
vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return env.platform;
    },
  },
  NativeModules: env.bridge,
  findNodeHandle: () => 7,
}));
vi.mock("@livekit/react-native-webrtc", () => ({ ScreenCapturePickerView: () => null }));
vi.mock("livekit-client", () => ({ Track: { Source: { ScreenShare: "screen_share" } } }));
vi.mock("@livekit/react-native", () => {
  const room = {
    on: (event: string, listener: () => void) => void env.room.set(event, listener),
    off: (event: string) => void env.room.delete(event),
  };
  const localParticipant = { setScreenShareEnabled: env.setScreen };
  return { useRoomContext: () => room, useLocalParticipant: () => ({ localParticipant }) };
});
vi.mock("../../../calls/devices/nativeCallMedia", () => ({
  callMediaCall: env.told,
  callMediaModule: () => (env.module ? { showShareNotice: () => undefined } : null),
  nativeCallMediaCapabilities: () => (env.module ? { screenShare: env.capture } : {}),
  onCallMediaEvent: (event: string, listener: () => void) => {
    env.phone.set(event, listener);
    return () => env.phone.delete(event);
  },
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: ReturnType<typeof createRoot>;
let share: ScreenShare;
function Probe(props: ScreenShareOptions) {
  const value = useScreenShare(props);
  useLayoutEffect(() => {
    share = value;
  });
  return null;
}
const show = (options: Partial<ScreenShareOptions> = {}) =>
  act(async () => root.render(<Probe kind="video" connected {...options} />));

beforeEach(() => {
  env.setScreen.mockReset().mockResolvedValue(undefined);
  env.told.mockClear();
  Object.assign(env, { capture: true, module: true, platform: "android" });
  env.pickerShow.mockClear();
  env.bridge.ScreenCapturePickerViewManager = { show: env.pickerShow };
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

it("waits for the permission, shares, and stops", async () => {
  let allow: () => void = () => {};
  env.setScreen.mockImplementationOnce(() => new Promise<void>((resolve) => (allow = resolve)));
  await show();
  await act(async () => void share.controller.start());
  expect(share.state.status).toBe("requesting");
  await act(async () => allow());
  expect(share.state).toEqual({ status: "sharing", notice: "" });
  expect(share.banner?.stopLabel).toBe("Stop sharing");
  expect(env.told).toHaveBeenLastCalledWith("showShareNotice", expect.any(String));
  await act(async () => share.controller.stop());
  expect(env.setScreen).toHaveBeenLastCalledWith(false);
  expect(share.state).toEqual({ status: "idle", notice: "" });
});

it("ends a running share when the call is left, and takes the notice of the phone away", async () => {
  await show();
  await act(async () => share.controller.start());
  env.setScreen.mockClear();
  env.told.mockClear();
  await act(async () => root.unmount());
  root = createRoot(document.createElement("div"));
  expect(env.setScreen).toHaveBeenCalledWith(false);
  expect(env.told).toHaveBeenCalledWith("hideShareNotice");
});

it("says that nothing was shared when the person refuses", async () => {
  env.setScreen.mockRejectedValueOnce(Object.assign(new Error("no"), { name: "NotAllowedError" }));
  await show();
  await act(async () => share.controller.start());
  expect(share.state).toEqual({ status: "idle", notice: SHARE_NOTICES.refused });
});

it("stops from the notice of the phone, and says when the phone itself ended it", async () => {
  await show();
  await act(async () => share.controller.start());
  await act(async () => env.phone.get("onShareStopRequested")?.());
  expect(share.state.status).toBe("idle");
  await act(async () => share.controller.start());
  await act(async () => env.room.get("localTrackUnpublished")?.({ source: "screen_share" }));
  expect(share.state).toEqual({ status: "idle", notice: SHARE_NOTICES.ended });
});

it("says so when the connection breaks while the sharing starts, and can be tried again", async () => {
  await show();
  // LiveKit never answers this one: the connection was built again without the screen
  env.setScreen.mockImplementationOnce(() => new Promise<void>(() => {}));
  await act(async () => void share.controller.start());
  expect(share.state.status).toBe("requesting");
  await act(async () => env.room.get("disconnected")?.());
  expect(share.state).toEqual({ status: "idle", notice: SHARE_NOTICES.ended });
  await act(async () => share.controller.start());
  expect(share.state.status).toBe("sharing");
});

it("has no button without the right, and takes a running share back with the right", async () => {
  await show();
  await act(async () => share.controller.start());
  await show({ publish: { sources: ["microphone"] } });
  expect(share.capability.visible).toBe(false);
  expect(share.state).toEqual({ status: "idle", notice: SHARE_NOTICES.policy });
  await act(async () => root.unmount());
  root = createRoot(document.createElement("div"));
  env.capture = false;
  await show();
  expect(share.capability).toMatchObject({ visible: true, supported: false });
  expect(share.capability.limitation).not.toBe("");
});

it("still shares on an older Android build, and says how to stop there", async () => {
  env.module = false;
  await show({ publish: { sources: ["screen_share"] } });
  expect(share.capability).toMatchObject({ visible: true, supported: true });
  expect(share.guidance).toBe("To stop sharing, return to this call and tap Stop sharing.");
});

const phoneSays = (state: string) => act(async () => env.phone.get("onBroadcast")?.({ state }));
const published = () => env.setScreen.mock.calls.filter(([on]) => on);
/** On an iPhone the view that opens the question of the system is loaded first. */
const showOnIPhone = async () => {
  env.platform = "ios";
  await show();
  await act(async () => void (await vi.dynamicImportSettled()));
  expect(share.pickerReady).toBe(true);
};
/** The answer comes later, so this does not wait for it. */
const ask = () => act(async () => void share.controller.start());

it("on an iPhone publishes only after the broadcast has started, and ends with it", async () => {
  await showOnIPhone();
  expect(share.Picker).not.toBeNull();
  // The question is closed without an answer
  await ask();
  expect(env.pickerShow).toHaveBeenCalledWith(7);
  expect(published()).toHaveLength(0);
  await phoneSays("stopped");
  expect(published()).toHaveLength(0);
  expect(share.state).toEqual({ status: "idle", notice: SHARE_NOTICES.refused });
  await ask();
  await phoneSays("started");
  expect(env.setScreen).toHaveBeenLastCalledWith(true, expect.objectContaining({ audio: false }), expect.anything());
  expect(share.state.status).toBe("sharing");
  // Stopped from the Control Center or the red sign of the phone
  await phoneSays("stopped");
  expect(env.setScreen).toHaveBeenLastCalledWith(false);
  expect(share.state).toEqual({ status: "idle", notice: SHARE_NOTICES.ended });
});

it("on an iPhone says when the app has no broadcast part, or cannot open the question", async () => {
  env.platform = "ios";
  env.capture = false;
  await show();
  expect(share.capability).toMatchObject({ visible: true, supported: false });
  expect(share.capability.limitation).toContain("needs the current Workspace app");
  await act(async () => root.unmount());
  root = createRoot(document.createElement("div"));
  env.capture = true;
  env.bridge.ScreenCapturePickerViewManager = undefined;
  await show();
  expect(share.pickerReady).toBe(false);
  expect(share.guidance).toContain("broadcast is unavailable");
  await ask();
  expect(env.pickerShow).not.toHaveBeenCalled();
  expect(published()).toHaveLength(0);
});

it("on an iPhone tells a late start apart from a refusal, and can be tried again", async () => {
  await showOnIPhone();
  vi.useFakeTimers();
  try {
    await ask();
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_001)));
    expect(share.state.status).toBe("idle");
    expect(share.state.notice).toContain("did not start in time");
    expect(share.pickerReady).toBe(true);
    expect(published()).toHaveLength(0);
  } finally {
    vi.useRealTimers();
  }
});

it("on an iPhone waits no longer, and publishes nothing, after the call is left", async () => {
  await showOnIPhone();
  vi.useFakeTimers();
  try {
    await ask();
    expect(vi.getTimerCount()).toBe(1);
    const started = env.phone.get("onBroadcast")!;
    await act(async () => root.unmount());
    root = createRoot(document.createElement("div"));
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => started({ state: "started" }));
    expect(published()).toHaveLength(0);
  } finally {
    vi.useRealTimers();
  }
});
