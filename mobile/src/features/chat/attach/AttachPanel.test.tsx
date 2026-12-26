// @vitest-environment happy-dom
// C-CHAT-12: the tiles of the attach panel, and the camera without its right.
import { act, createElement, type ReactNode, type Ref } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MessageProvider } from "../../../ui/Message";
import { AttachPanel } from "./AttachPanel";
import { CameraScreen } from "./CameraScreen";

const env = vi.hoisted(() => ({
  clock: 1_000_000,
  permission: { granted: false, canAskAgain: false } as { granted: boolean; canAskAgain: boolean },
  ask: vi.fn(),
  take: vi.fn(),
  settings: vi.fn(),
}));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return { useFocusEffect: (fn: () => void) => useEffect(fn, [fn]) };
});
vi.mock("expo-camera", async () => {
  const { useEffect, useImperativeHandle } = await import("react");
  return {
    useCameraPermissions: () => [env.permission, env.ask, async () => env.permission],
    CameraView: ({ ref, onCameraReady }: { ref: Ref<unknown>; onCameraReady: () => void }) => {
      useImperativeHandle(ref, () => ({ takePictureAsync: env.take }));
      // eslint-disable-next-line react-hooks/exhaustive-deps
      useEffect(() => onCameraReady(), []);
      return createElement("video");
    },
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, right: 0, bottom: 26, left: 0 }),
}));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
    Linking: { openSettings: env.settings },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      isScreenReaderEnabled: async () => false,
      getRecommendedTimeoutMillis: async (time: number) => time,
      announceForAccessibility: () => {},
    },
  };
});

let root: Root;
let host: HTMLElement;
const show = (children: ReactNode) => act(async () => root.render(<MessageProvider>{children}</MessageProvider>));
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const press = (label: string) =>
  act(async () => {
    const found = find(label);
    if (!found) throw new Error(`Nothing is called ${label} in ${host.innerHTML}`);
    found.click();
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.permission = { granted: false, canAskAgain: false };
  env.ask.mockImplementation(async () => env.permission);
  vi.spyOn(Date, "now").mockImplementation(() => (env.clock += 1000));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

it("shows only the tiles that do something here", async () => {
  const file = vi.fn();
  const task = vi.fn();
  await show(<AttachPanel actions={{ task, photos: vi.fn(), camera: vi.fn(), file }} />);
  const tiles = [...host.querySelectorAll('[role="button"]')].map((tile) => tile.getAttribute("aria-label"));
  expect(tiles).toEqual(["Photos", "Camera", "File", "Task"]);
  await press("File");
  expect(file).toHaveBeenCalledOnce();
  expect(task).not.toHaveBeenCalled();
});

const camera = () => ({ onPhoto: vi.fn(), onPhotos: vi.fn(), onClose: vi.fn() });

it("explains it when the camera is off, and still opens the photos", async () => {
  const actions = camera();
  await show(<CameraScreen {...actions} />);
  expect(host.textContent).toContain("The camera is off for this app");
  expect(find("Take photo")).toBeNull();
  expect(env.ask).not.toHaveBeenCalled();
  await act(async () =>
    [...host.querySelectorAll<HTMLElement>('[role="button"]')]
      .find((button) => button.textContent?.includes("Open Settings"))
      ?.click(),
  );
  expect(env.settings).toHaveBeenCalledOnce();
  await press("Open photos");
  expect(actions.onPhotos).toHaveBeenCalledOnce();
});

it("asks once, and shows the card after a no", async () => {
  env.permission = { granted: false, canAskAgain: true };
  await show(<CameraScreen {...camera()} />);
  expect(env.ask).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("The camera is off for this app");
});

it("takes one photo", async () => {
  env.permission = { granted: true, canAskAgain: true };
  env.take.mockResolvedValue({ uri: "file:///new.jpg" });
  const actions = camera();
  await show(<CameraScreen {...actions} />);
  await press("Flash is off. Turn on");
  expect(find("Flash is on. Turn off")).not.toBeNull();
  await press("Take photo");
  expect(actions.onPhoto).toHaveBeenCalledWith("file:///new.jpg");
  env.take.mockRejectedValue(new Error("no picture"));
  await press("Take photo");
  expect(host.textContent).toContain("The photo did not work");
  await press("Close camera");
  expect(actions.onClose).toHaveBeenCalledOnce();
});
