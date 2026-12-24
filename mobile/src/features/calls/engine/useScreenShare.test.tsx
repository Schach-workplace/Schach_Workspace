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
}));
vi.mock("react-native", () => ({ Platform: { OS: "android" }, NativeModules: {}, findNodeHandle: () => 1 }));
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
  callMediaModule: () => ({ showShareNotice: () => undefined }),
  nativeCallMediaCapabilities: () => ({ screenShare: env.capture }),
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
  env.capture = true;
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
