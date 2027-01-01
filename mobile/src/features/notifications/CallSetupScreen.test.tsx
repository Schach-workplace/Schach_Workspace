// @vitest-environment happy-dom
// C-NOTIF-02: all states of "Calls on this phone", and coming back from the phone settings.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CallSetupScreen } from "./CallSetupScreen";
import type { callReadiness, CallFacts } from "./useCallReadiness";

const yes = { granted: true, canAskAgain: true };
const never = { granted: false, canAskAgain: false };
const env = vi.hoisted(() => ({
  os: "android",
  server: null as boolean | null,
  w: {
    foreground: true,
    session: { user: { id: "u" } },
    work: { me: { role: "member" } },
    registerDevice: vi.fn(async (_push?: boolean) => {}),
  },
  say: vi.fn(),
  wanted: true,
  alerts: null as unknown,
  microphone: null as unknown,
  camera: null as unknown,
  phone: null as unknown,
  open: vi.fn(async (_page: string) => {}),
  askMicrophone: vi.fn(async () => ({})),
  appState: new Set<(state: string) => void>(),
}));
vi.mock("./useCallReadiness", async (original) => {
  const real = await original<typeof import("./useCallReadiness")>();
  return {
    ...real,
    // The server cannot say this yet, but the page already has the words for it
    useCallReadiness: () => {
      const value = real.useCallReadiness();
      return env.server === false && value.readiness ? { ...value, readiness: noServer(real.callReadiness) } : value;
    },
  };
});
const noServer = (rule: typeof callReadiness) =>
  rule({
    ios: false, viewer: false, server: false, wanted: false, phone: null, alerts: never, microphone: yes, camera: yes,
  } satisfies CallFacts);
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ title, children, strip }: { title: string; children: ReactNode; strip?: ReactNode }) =>
    createElement("main", {}, createElement("h1", {}, title), children, strip),
}));
vi.mock("../../callsNative/bridge", () => ({
  phoneCallSettings: async () => env.phone,
  openPhoneSettings: env.open,
}));
vi.mock("../../callsNative/pushResume", () => ({ shouldResumePush: async () => env.wanted }));
vi.mock("expo-secure-store", () => ({ getItemAsync: async () => null, setItemAsync: async () => {} }));
vi.mock("expo-notifications", () => ({ getPermissionsAsync: async () => env.alerts }));
vi.mock("expo-audio", () => ({
  getRecordingPermissionsAsync: async () => env.microphone,
  requestRecordingPermissionsAsync: env.askMicrophone,
}));
vi.mock("expo-image-picker", () => ({ getCameraPermissionsAsync: async () => env.camera }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("../../ui/icons", () => {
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
    Platform: {
      ...web.Platform,
      get OS() {
        return env.os;
      },
    },
    AppState: {
      currentState: "active",
      addEventListener: (_type: string, tell: (state: string) => void) => {
        env.appState.add(tell);
        return { remove: () => void env.appState.delete(tell) };
      },
    },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

let root: Root;
let host: HTMLElement;
// The page loads the parts of the phone when it needs them
const settle = () => new Promise((done) => setTimeout(done, 20));
const show = () =>
  act(async () => {
    root.render(<CallSetupScreen />);
    await settle();
  });
const row = (id: string) => host.querySelector<HTMLElement>(`[data-testid="call-setup-${id}"]`);
const says = (id: string) => row(id)?.getAttribute("aria-label") ?? "";
const toFront = (state: "active" | "background") =>
  act(async () => {
    for (const tell of env.appState) tell(state);
    await settle();
  });
const press = (element: HTMLElement | null) =>
  act(async () => {
    if (!element) throw new Error(`Nothing to press in ${host.innerHTML}`);
    element.click();
    await settle();
  });
const alert = () => host.querySelector('[role="alert"]')?.textContent ?? "";

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await Promise.all([import("expo-notifications"), import("expo-audio"), import("expo-image-picker")]);
  vi.clearAllMocks();
  Object.assign(env, {
    os: "android", server: null, wanted: true, alerts: yes, microphone: yes, camera: yes,
    phone: { alerts: true, callGroup: true, lockScreen: "on", callSystem: true },
  });
  Object.assign(env.w, { foreground: true, work: { me: { role: "member" } } });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("shows a green box and On as a word everywhere when all is on", async () => {
  await show();
  expect(host.textContent).toContain("This phone is ready for calls");
  expect(alert()).toBe("");
  for (const id of ["alerts", "lockScreen", "microphone", "camera"]) {
    expect(says(id)).toContain(", On.");
    expect(row(id)?.textContent).toMatch(/On$/);
  }
  expect(row("fix")).toBeNull();
});

it("says in red what is off, and opens the right page of the phone settings", async () => {
  env.phone = { alerts: true, callGroup: true, lockScreen: "off", callSystem: true };
  await show();
  expect(alert()).toBe("Calls cannot ring while the app is closed. Turn on the item marked red.");
  expect(says("lockScreen")).toBe("Show calls on the lock screen, Off. Android asks for this once. It is off now.");
  await press(row("fix"));
  expect(env.open.mock.calls).toEqual([["lockScreen"]]);
});

it("checks again when the person comes back, without a new start", async () => {
  env.microphone = never;
  await show();
  expect(alert()).toContain("other people cannot hear you");
  await press(row("fix"));
  expect(env.open.mock.calls).toEqual([["app"]]);
  // Away only for a moment: the workspace stays as it is, and only the phone tells it
  await toFront("background");
  env.microphone = yes;
  await toFront("active");
  expect(alert()).toBe("");
  expect(says("microphone")).toContain(", On.");
});

it("asks the phone at once where that is still possible", async () => {
  env.microphone = { granted: false, canAskAgain: true };
  await show();
  await press(row("microphone"));
  expect(env.askMicrophone).toHaveBeenCalledOnce();
  expect(env.open).not.toHaveBeenCalled();
});

it("switches notifications on in the app when the phone already allows them", async () => {
  env.wanted = false;
  await show();
  expect(row("fix")?.textContent).toContain("Turn on notifications");
  env.w.registerDevice.mockImplementationOnce(async () => void (env.wanted = true));
  await press(row("fix"));
  expect(env.w.registerDevice.mock.calls).toEqual([[true]]);
  expect(says("alerts")).toContain(", On.");
});

it("offers Try again when the server does not answer", async () => {
  env.wanted = false;
  await show();
  env.w.registerDevice.mockRejectedValueOnce(new Error("No connection."));
  await press(row("fix"));
  expect(env.say.mock.calls[0][0]).toMatchObject({ kind: "failed", title: "No connection", action: { label: "Try again" } });
});

it("tells all that is off", async () => {
  Object.assign(env, { alerts: never, wanted: false, microphone: never, camera: never });
  env.phone = { alerts: false, callGroup: true, lockScreen: "off", callSystem: true };
  await show();
  expect(alert()).toContain("Turn on the items marked red.");
  for (const id of ["alerts", "lockScreen", "microphone", "camera"]) expect(says(id)).toContain(", Off.");
});

it("tells a Viewer that calls do not ring", async () => {
  env.w.work = { me: { role: "viewer" } };
  await show();
  expect(host.textContent).toContain("With your role calls do not ring.");
  expect(alert()).toBe("");
});

it("has nothing to press when the company has not set up ringing", async () => {
  env.server = false;
  await show();
  expect(alert()).toBe("Calls cannot ring while the app is closed. Your company has not switched this on yet.");
  expect(row("fix")).toBeNull();
  expect(row("alerts")?.getAttribute("role")).not.toBe("button");
});

it("has no row for the lock screen and no Android advice on an iPhone", async () => {
  Object.assign(env, { os: "ios", phone: null });
  await show();
  expect(row("lockScreen")).toBeNull();
  expect(host.textContent).not.toContain("run in the background");
  expect(host.textContent).toContain("Do Not Disturb and silent mode are set in your phone");
});

it("never shows On without an answer of the phone", async () => {
  Object.assign(env, { alerts: null, microphone: null, camera: null, phone: null });
  await show();
  for (const id of ["alerts", "microphone", "camera"]) expect(says(id)).toContain(", Not known.");
  expect(host.textContent).toContain("This phone does not say if everything is on.");
});
