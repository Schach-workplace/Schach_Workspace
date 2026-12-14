// @vitest-environment happy-dom
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  go: true,
  platform: "android",
  active: false,
  missingNativeCall: false,
  events: [] as string[],
  appStateChange: undefined as ((state: string) => void) | undefined,
}));
vi.mock("expo", () => ({ isRunningInExpoGo: () => env.go }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 0 }),
}));
vi.mock("@livekit/react-native", () => {
  if (env.go) throw Error("LiveKit native module is unavailable in Expo Go");
  return {
    registerGlobals: () => {
      if (env.missingNativeCall) throw Error("Native call module could not load");
      env.events.push("register");
    },
  };
});
vi.mock("./Calls", () => {
  if (env.go) throw Error("Calls must not load in Expo Go");
  env.events.push("calls-module");
  return {
    default: () => createElement("div", {}, "Native calls"),
    ActiveCall: () => createElement("div", {}, "Native active call"),
  };
});
vi.mock("./reportClient", () => ({ initializeReportTemps: async () => {} }));
vi.mock("./WelcomeScreen", () => ({
  default: ({ onContinue }: { onContinue: () => void }) =>
    createElement("button", { onClick: onContinue }, "Get Started"),
}));
vi.mock("./client", () => ({ client: {} }));
vi.mock("./Workspace", () => ({
  useWorkspace: () => ({
    call: env.active ? { id: "call" } : null,
    session: { user: { id: "person" }, companies: [{ id: "company" }] },
  }),
  WorkspaceProvider: ({ children }: { children: ReactNode }) => children,
  Page: ({ children }: { children: ReactNode }) =>
    createElement("main", {}, children),
}));
vi.mock("expo-router", () => ({
  Stack: Object.assign(() => createElement("div", {}, "Workspace routes"), {
    Screen: () => null,
  }),
  useFocusEffect: (fn: () => void) => useEffect(fn, [fn]),
  useLocalSearchParams: () => ({}),
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  AppState: {
    currentState: "active",
    addEventListener: (_event: string, listener: (state: string) => void) => {
      env.appStateChange = listener;
      return { remove: () => { env.appStateChange = undefined; } };
    },
  },
  Platform: {
    get OS() {
      return env.platform;
    },
  },
  Text: ({ children }: { children: ReactNode }) =>
    createElement("span", {}, children),
  View: ({ children }: { children: ReactNode }) =>
    createElement("div", {}, children),
}));

let cleanup = async () => {};
afterEach(async () => {
  await cleanup();
  vi.resetModules();
  env.events = [];
  env.active = false;
  env.platform = "android";
  env.missingNativeCall = false;
});

async function render(Component: React.ComponentType) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  cleanup = async () => {
    await act(async () => root.unmount());
  };
  await act(async () => {
    root.render(createElement(Component));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return container;
}

it("opens core routes in Expo Go without evaluating custom native call modules", async () => {
  env.go = true;
  const { default: Layout } = await import("./app/_layout");
  const container = await render(Layout);
  expect(container.textContent).toContain("Workspace routes");
  expect(container.textContent).not.toContain("Native active call");
  expect(env.events).toEqual([]);
});

it("presents Welcome on launch and reopening while preserving the navigator", async () => {
  env.go = true;
  const { default: Layout } = await import("./app/_layout");
  const container = await render(Layout);
  const navigator = [...container.querySelectorAll("div")].find(
    (element) => element.textContent === "Workspace routes",
  );
  const action = container.querySelector("button");
  expect(action?.textContent).toBe("Get Started");
  expect(navigator).toBeDefined();
  await act(async () => action?.click());
  expect(container.contains(action)).toBe(false);
  await act(async () => {
    env.appStateChange?.("inactive");
    env.appStateChange?.("active");
  });
  expect(container.querySelector("button")).toBeNull();
  await act(async () => {
    env.appStateChange?.("background");
    env.appStateChange?.("inactive");
    env.appStateChange?.("active");
  });
  expect(container.querySelector("button")?.textContent).toBe("Get Started");
  expect(container.contains(navigator ?? null)).toBe(true);
});

it("opens the Calls destination in Expo Go with an honest unavailable state", async () => {
  env.go = true;
  const { default: CallsRoute } = await import("./app/calls");
  const container = await render(CallsRoute);
  expect(container.textContent).toContain("Calls are unavailable in Expo Go");
  expect(env.events).toEqual([]);
});

it("initializes and renders native calls outside Expo Go", async () => {
  env.go = false;
  env.active = true;
  const { default: Layout } = await import("./app/_layout");
  const container = await render(Layout);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(container.textContent).toContain("Native active call");
  expect(env.events).toEqual(["register", "calls-module"]);
});

it("does not load the call engine before opening Calls in a native build", async () => {
  env.go = false;
  const { default: Layout } = await import("./app/_layout");
  const container = await render(Layout);
  expect(container.textContent).toContain("Workspace routes");
  expect(env.events).toEqual([]);
});

it("shows an unavailable state when the installed build lacks native calling modules", async () => {
  env.go = false;
  env.missingNativeCall = true;
  const { default: CallsRoute } = await import("./app/calls");
  const container = await render(CallsRoute);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(container.textContent).toContain(
    "This build could not start the call runtime.",
  );
});
