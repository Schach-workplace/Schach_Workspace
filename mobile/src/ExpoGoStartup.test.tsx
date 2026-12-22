// @vitest-environment happy-dom
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  go: true,
  platform: "android",
  active: false,
  signedIn: true,
  locked: false,
  missingNativeCall: false,
  events: [] as string[],
  stored: new Map<string, string>(),
  onStartupImageDisplay: undefined as (() => void) | undefined,
}));
vi.mock("expo", () => ({ isRunningInExpoGo: () => env.go }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => env.stored.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { env.stored.set(key, value); },
}));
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
  StartupIllustration: ({ onDisplay }: { onDisplay: () => void }) => {
    useEffect(() => {
      env.onStartupImageDisplay = onDisplay;
      return () => { env.onStartupImageDisplay = undefined; };
    }, [onDisplay]);
    return createElement("div", { "data-testid": "startup-illustration" });
  },
}));
vi.mock("./client", () => ({ client: {} }));
vi.mock("./LoginFrame", () => ({
  default: ({ children }: any) => children,
  LoginHeading: ({ title }: any) => createElement("span", {}, title),
}));
vi.mock("./ChangePassword", () => ({ default: () => createElement("form", {}, "Change password") }));
vi.mock("./ConnectUI", () => ({
  Action: ({ title }: any) => createElement("button", {}, title),
  ui: {},
}));
vi.mock("./Workspace", () => ({
  useWorkspace: () => ({
    call: env.active ? { id: "call" } : null,
    session: env.signedIn ? { user: { id: "person" }, companies: [{ id: "company" }], passwordChangeRequired: env.locked } : null,
    restoring: false,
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
  vi.useRealTimers();
  vi.resetModules();
  env.events = [];
  env.active = false;
  env.signedIn = true;
  env.locked = false;
  env.platform = "android";
  env.missingNativeCall = false;
  env.stored.clear();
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
    if (!vi.isFakeTimers()) await new Promise((resolve) => setTimeout(resolve, 20));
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

it("keeps all protected routes and calls out of the restored temporary-password screen", async () => {
  env.go = true;
  env.locked = true;
  env.stored.set("schach.welcome.completed", "1");
  const { default: Layout } = await import("./app/_layout");
  const c = await render(Layout);
  expect(c.textContent).toContain("Set your own password");
  expect(c.textContent).toContain("Change password");
  expect(c.textContent).toContain("Sign out");
  expect(c.textContent).not.toContain("Workspace routes");
});

it("preserves the navigator and remembers Welcome after a signed-out relaunch", async () => {
  env.go = true;
  env.signedIn = false;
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
  expect(container.contains(navigator ?? null)).toBe(true);
  expect(env.stored.get("schach.welcome.completed")).toBe("1");

  await cleanup();
  const relaunched = await render(Layout);
  expect(relaunched.querySelector("button")).toBeNull();
  expect(relaunched.querySelector('[data-testid="startup-illustration"]')).toBeNull();
  expect(relaunched.textContent).toContain("Workspace routes");
});

it("holds the signed-in startup illustration for 4.5 seconds after it renders", async () => {
  vi.useFakeTimers();
  env.go = true;
  env.stored.set("schach.welcome.completed", "1");
  const { default: Layout } = await import("./app/_layout");
  const container = await render(Layout);
  const illustration = container.querySelector('[data-testid="startup-illustration"]');
  const navigator = [...container.querySelectorAll("div")].find(
    (element) => element.textContent === "Workspace routes",
  );
  expect(illustration).not.toBeNull();
  expect(container.querySelector("button")).toBeNull();
  expect(navigator).toBeDefined();

  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(container.contains(illustration)).toBe(true);
  await act(async () => { env.onStartupImageDisplay?.(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(4499); });
  expect(container.contains(illustration)).toBe(true);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(container.contains(illustration)).toBe(false);
  expect(container.contains(navigator ?? null)).toBe(true);
});

it("continues to Workspace if the startup image never reports that it was displayed", async () => {
  vi.useFakeTimers();
  env.go = true;
  env.stored.set("schach.welcome.completed", "1");
  const { default: Layout } = await import("./app/_layout");
  const container = await render(Layout);
  expect(container.querySelector('[data-testid="startup-illustration"]')).not.toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
  expect(container.querySelector('[data-testid="startup-illustration"]')).toBeNull();
  expect(container.textContent).toContain("Workspace routes");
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
