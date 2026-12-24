// @vitest-environment happy-dom
// C-CALL-05: it rings, then it connects. The name is whole and Cancel is always there.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CallControls } from "../parts/CallControls";
import { RingingScreen, type RingingScreenProps } from "./RingingScreen";

const phone = vi.hoisted(() => ({ fontScale: 1 }));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }) }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    useWindowDimensions: () => ({ width: 360, height: 640, scale: 2, fontScale: phone.fontScale }),
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => undefined,
    },
  };
});

const onEnd = vi.fn();
let root: Root;
let host: HTMLElement;
const show = (changes: Partial<RingingScreenProps> = {}) =>
  act(async () =>
    root.render(
      <RingingScreen
        person={{ id: "u2", name: "Aditi Rao" }}
        video={false}
        connecting={false}
        controls={
          <CallControls
            media={{ microphoneOn: true, cameraOn: true, toggleMicrophone: async () => {}, toggleCamera: async () => {} }}
            camera={!!changes.video}
            ringing
            onSound={() => {}}
            onEnd={onEnd}
          />
        }
        {...changes}
      />,
    ),
  );
const spoken = () => [...host.querySelectorAll('[role="button"]')].map((one) => one.getAttribute("aria-label"));
const state = () => host.querySelector('[aria-live="polite"]')?.textContent;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  onEnd.mockClear();
  phone.fontScale = 1;
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => act(async () => root.unmount()));

it("says Ringing, and Connecting in the same place after the answer", async () => {
  await show();
  expect(host.textContent).toContain("Voice call");
  expect(host.querySelector('[role="heading"]')?.textContent).toBe("Aditi Rao");
  expect(state()).toBe("Ringing");
  await show({ connecting: true });
  expect(state()).toBe("Connecting");
  expect(spoken()).toContain("Cancel call");
});

it("says Calling until a phone of the person rings", async () => {
  await show({ calling: true });
  expect(state()).toBe("Calling");
  await show({ calling: true, connecting: true });
  expect(state()).toBe("Connecting");
});

it("shows my camera behind the words of a video call", async () => {
  await show({ video: true, camera: <video data-testid="own" /> });
  expect(host.textContent).toContain("Video call");
  expect(host.querySelector('[data-testid="own"]')).not.toBeNull();
  expect(spoken()).toEqual([
    "Mic on. Turn microphone off",
    "Video on. Turn camera off",
    "Sound. Choose where you hear the call",
    "Cancel call",
  ]);
});

it("keeps a long name whole and Cancel in view with very large text", async () => {
  phone.fontScale = 2;
  const name = "Venkatanarasimharajuvaripeta Krishnamurthy Iyer";
  await show({ person: { id: "u3", name } });
  expect(host.querySelector('[role="heading"]')?.textContent).toBe(name);
  const cancel = host.querySelector<HTMLElement>('[aria-label="Cancel call"]');
  // Not inside the part that scrolls.
  expect(cancel?.closest('[class*="r-overflowY-"]')).toBeNull();
  await act(async () => cancel?.click());
  expect(onEnd).toHaveBeenCalledTimes(1);
});

it("shows the photo of the person", async () => {
  await show({ person: { id: "u2", name: "Aditi Rao", photo: { uri: "https://test/photo.png" } } });
  expect(host.querySelector("img")).not.toBeNull();
});
