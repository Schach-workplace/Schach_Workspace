// @vitest-environment happy-dom
import { act, createElement, Fragment, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  rememberOpened: vi.fn(),
  go: true,
  platform: "android",
  active: false,
  signedIn: true,
  locked: false,
  terms: undefined as boolean | undefined,
  missingNativeCall: false,
  events: [] as string[],
  stored: new Map<string, string>(),
  fonts: [true, null] as [boolean, Error | null],
  path: "/home",
  work: null as object | null,
  saved: null as object | null,
  strip: null as object | null,
  error: "",
  client: {} as { token?: string },
  foreground: false,
  accessChange: 0,
  opening: {} as Record<string, unknown>,
  hideSplash: vi.fn(),
  dismissTo: vi.fn(),
  say: vi.fn(),
}));
vi.mock("expo", () => ({ isRunningInExpoGo: () => env.go }));
// Expo Go has this module, so the first pages may use it
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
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
vi.mock("./features/calls/one/CallHost", () => {
  if (env.go) throw Error("Calls must not load in Expo Go");
  env.events.push("calls-module");
  return { CallHost: () => createElement("div", {}, "Native active call") };
});
vi.mock("./features/calls/engine/connectCall", () => ({
  connectNativeCall: vi.fn(),
  requestCallPermissions: async () => ({ ok: true, blocking: "", audioOnly: false, warning: "" }),
}));
vi.mock("./features/calls/one/startCall", () => ({ startCallWithCard: vi.fn() }));
vi.mock("./features/calls/incoming/ConsentSheet", () => ({ ConsentSheet: () => null }));
vi.mock("./features/calls/incoming/IncomingCallHost", () => ({ IncomingCallHost: () => null }));
vi.mock("./reportClient", () => ({ initializeReportTemps: async () => {} }));
vi.mock("expo-linking", () => ({ getLinkingURL: () => null, clearInitialURL: () => {} }));
vi.mock("expo-font", () => ({ useFonts: () => env.fonts }));
vi.mock("expo-splash-screen", () => ({ preventAutoHideAsync: async () => true, hide: env.hideSplash }));
vi.mock("@expo-google-fonts/atkinson-hyperlegible-next/400Regular", () => ({ AtkinsonHyperlegibleNext_400Regular: 1 }));
vi.mock("@expo-google-fonts/atkinson-hyperlegible-next/500Medium", () => ({ AtkinsonHyperlegibleNext_500Medium: 2 }));
vi.mock("@expo-google-fonts/atkinson-hyperlegible-next/600SemiBold", () => ({ AtkinsonHyperlegibleNext_600SemiBold: 3 }));
vi.mock("@expo-google-fonts/atkinson-hyperlegible-next/700Bold", () => ({ AtkinsonHyperlegibleNext_700Bold: 4 }));
vi.mock("@expo-google-fonts/atkinson-hyperlegible-next/800ExtraBold", () => ({ AtkinsonHyperlegibleNext_800ExtraBold: 5 }));
vi.mock("./ui/theme", () => ({
  color: { page: "#fff" }, // check-ui-ok: a colour of the test, not of a screen
  font: { regular: "r", medium: "m", semibold: "s", bold: "b", heavy: "h" },
}));
vi.mock("./ui/Message", () => ({
  MessageProvider: ({ children }: { children: ReactNode }) => children,
  MessageLayer: () => null,
  useMessage: () => env.say,
}));
// These have tests of their own. Here only what the layout gives them counts.
vi.mock("./features/shell/PageFrame", () => ({
  isOffline: (strip: object | null) => !!strip,
  PageWithTabs: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./features/search/useRememberOpened", () => ({ useRememberOpened: env.rememberOpened }));
vi.mock("./features/notifications/AskAlertsSheet", () => ({ AskAlertsSheet: () => null }));
vi.mock("./features/notifications/usePush", () => ({ useOpenChat: () => {} }));
vi.mock("./features/shell/SwitchCompanySheet", () => ({ CompanySwitched: () => null }));
vi.mock("./features/shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip }) }));
vi.mock("./features/shell/useWorkspaceController", () => ({
  accessChangedMessage: { kind: "info", title: "Your access changed" },
}));
// Draws the opening as long as the real rule wants it with what the layout says
vi.mock("./features/shell/opening/OpeningScreen", async () => {
  const { openingStep } = await import("./features/shell/opening/openingRule");
  type Facts = {
    signedIn: boolean | null; ready: boolean; offline: boolean; noServer?: boolean; interrupted?: boolean;
  };
  return {
    OpeningScreen: ({ children, signedIn, ready, offline, noServer, interrupted }: Facts & { children: ReactNode }) => {
      env.opening = { signedIn, ready, offline, noServer, interrupted };
      const step = openingStep({
        opening: "full", elapsed: 60_000, loadingFor: 60_000, reduceMotion: true,
        signedIn, ready, offline, noServer, interrupted,
      });
      return [
        createElement(Fragment, { key: "app" }, children),
        step === "done" ? null : createElement("article", { key: "opening", "data-testid": "opening" }, step),
      ];
    },
  };
});
vi.mock("./client", () => ({ client: env.client }));
vi.mock("./features/auth/FirstPasswordScreen", () => ({
  FirstPasswordScreen: () => createElement("form", {}, "Choose your password"),
}));
vi.mock("./features/safety/TermsScreen", () => ({
  TermsScreen: ({ version }: { version: string }) => createElement("form", {}, `Accept the terms ${version}`),
}));
vi.mock("./features/shell/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    company: "company",
    call: env.active ? { id: "call" } : null,
    session: env.signedIn ? { user: { id: "person" }, companies: [{ id: "company" }], passwordChangeRequired: env.locked, termsVersion: "2027-01", termsAccepted: env.terms } : null,
    restoring: false,
    work: env.work,
    saved: env.saved,
    error: env.error,
    foreground: env.foreground,
    accessChange: env.accessChange,
  }),
  WorkspaceProvider: ({ children }: { children: ReactNode }) =>
    createElement("section", { "data-testid": "workspace" }, children),
}));
vi.mock("expo-router", () => ({
  Stack: Object.assign(() => createElement("div", {}, "Workspace routes"), {
    Screen: () => null,
  }),
  useFocusEffect: (fn: () => void) => useEffect(fn, [fn]),
  Redirect: ({ href }: { href: string | { pathname: string } }) => `to ${typeof href === "string" ? href : href.pathname}`,
  useLocalSearchParams: () => ({}),
  usePathname: () => env.path,
  router: { dismissTo: env.dismissTo },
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
  env.terms = undefined;
  env.platform = "android";
  env.missingNativeCall = false;
  env.stored.clear();
  env.fonts = [true, null];
  env.path = "/home";
  env.work = null;
  env.saved = null;
  env.strip = null;
  env.error = "";
  delete env.client.token;
  env.foreground = false;
  env.accessChange = 0;
  env.opening = {};
  vi.clearAllMocks();
});

let again = async () => {};
async function render(Component: React.ComponentType) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  cleanup = async () => {
    await act(async () => root.unmount());
  };
  again = () => act(async () => root.render(createElement(Component)));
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
  const { default: Layout } = await import("./app/_layout");
  const c = await render(Layout);
  // Its fields and Sign out are in FirstPasswordScreen.test.tsx
  expect(c.textContent).toContain("Choose your password");
  expect(c.textContent).not.toContain("Workspace routes");
  // The opening must not wait for data that this person cannot get yet
  expect(env.opening).toMatchObject({ signedIn: true, ready: true });
});

it("shows the terms of use before every page until they are accepted", async () => {
  env.go = true;
  env.terms = false;
  const { default: Layout } = await import("./app/_layout");
  const c = await render(Layout);
  // Its buttons are in safety.test.tsx
  expect(c.textContent).toContain("Accept the terms 2027-01");
  expect(c.textContent).not.toContain("Workspace routes");
  expect(env.opening).toMatchObject({ signedIn: true, ready: true });
  env.terms = true;
  await again();
  expect(c.textContent).toContain("Workspace routes");
  expect(c.textContent).not.toContain("Accept the terms");
  // A server from before says nothing about them
  env.terms = undefined;
  await again();
  expect(c.textContent).toContain("Workspace routes");
});

it("preserves the navigator through the sign-in and shows the routes after a signed-out relaunch", async () => {
  env.go = true;
  env.signedIn = false;
  const { default: Layout } = await import("./app/_layout");
  const container = await render(Layout);
  // The innermost one: the navigator itself and not a box around it
  const navigator = [...container.querySelectorAll("div")]
    .filter((element) => element.textContent === "Workspace routes")
    .at(-1);
  expect(navigator).toBeDefined();
  // The opening stays until the page Sign in is there, else a white page shows between them
  expect(env.opening).toMatchObject({ signedIn: null, interrupted: false });
  env.path = "/login";
  await again();
  expect(env.opening).toMatchObject({ signedIn: false, interrupted: false });
  env.signedIn = true;
  env.work = {};
  await again();
  expect(env.opening).toMatchObject({ signedIn: true, ready: true });
  expect(container.contains(navigator ?? null)).toBe(true);

  await cleanup();
  env.signedIn = false;
  env.work = null;
  const relaunched = await render(Layout);
  expect(relaunched.querySelector("button")).toBeNull();
  expect(relaunched.querySelector('[data-testid="opening"]')).toBeNull();
  expect(relaunched.textContent).toContain("Workspace routes");
});

it("reveals a restored destination immediately without an image or a timer", async () => {
  vi.useFakeTimers();
  env.go = true;
  env.work = {};
  const { default: Layout } = await import("./app/_layout");
  const container = await render(Layout);
  expect(container.querySelector('[data-testid="opening"]')).toBeNull();
  expect(container.textContent).toContain("Workspace routes");
  expect(container.querySelector("button")).toBeNull();
});

// There is no page Calls any more (D-CALL-PAGE). Every button for a call asks supportsNativeCalls()
it("opens the chats for the old Calls destination in Expo Go, and says that calls do not work there", async () => {
  env.go = true;
  const { default: CallsRoute } = await import("./app/calls");
  const container = await render(CallsRoute);
  expect(container.textContent).toBe("to /(tabs)/chats");
  const { supportsNativeCalls } = await import("./CallRuntime");
  expect(supportsNativeCalls()).toBe(false);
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

it("does not load the call engine before the first call in a native build, then keeps its pages for the card after it", async () => {
  env.go = false;
  const { default: Layout } = await import("./app/_layout");
  const container = await render(Layout);
  expect(container.textContent).toContain("Workspace routes");
  expect(env.events).toEqual([]);
  // A call that could not begin has a card too, and there was never a running call
  const { prejoinNativeCall } = await import("./CallRuntime");
  await act(async () => {
    expect(await prejoinNativeCall("audio")).toMatchObject({ ok: true });
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  // Every load begins with "register". The file of the pages reports itself only once in this test file
  expect(env.events[0]).toBe("register");
  expect(container.textContent).toContain("Native active call");
});

it("says so when the installed build lacks native calling modules, and the app goes on", async () => {
  env.go = false;
  env.missingNativeCall = true;
  const { default: Layout } = await import("./app/_layout");
  const container = await render(Layout);
  const { answerNativeCall, prejoinNativeCall, startChatCall } = await import("./CallRuntime");
  const words = "This build could not start the call runtime.";
  await act(async () => {
    expect(await prejoinNativeCall("audio")).toMatchObject({ ok: false, blocking: words });
    await expect(startChatCall("c", "chat", "phone", "audio", "key", () => true)).rejects.toThrow(words);
    await expect(answerNativeCall("c", "phone", "call", "audio")).rejects.toThrow(words);
  });
  expect(container.textContent).toContain("Workspace routes");
});

it("loads the workspace while the font loads, and opens also without the font", async () => {
  env.go = true;
  env.fonts = [false, null];
  const { default: Layout } = await import("./app/_layout");
  const container = await render(Layout);
  const workspace = container.querySelector('[data-testid="workspace"]');
  expect(workspace).not.toBeNull();
  expect(container.textContent).not.toContain("Workspace routes");
  env.fonts = [false, new Error("The font could not load")];
  await again();
  expect(container.textContent).toContain("Workspace routes");
  // The same one: nothing starts to load a second time
  expect(container.querySelector('[data-testid="workspace"]')).toBe(workspace);
});

it.each([
  ["a call", true, "/home"],
  ["a page that a notification opened", false, "/task/t_1"],
])("ends the opening for %s and takes the splash away", async (_what, call, path) => {
  env.go = true;
  env.active = call;
  env.path = path;
  const { default: Layout } = await import("./app/_layout");
  const container = await render(Layout);
  expect(env.opening).toMatchObject({ interrupted: true });
  expect(container.querySelector('[data-testid="opening"]')).toBeNull();
  expect(env.hideSplash).toHaveBeenCalled();
});

it("tells the opening that there is no internet", async () => {
  env.go = true;
  env.strip = { state: "off" };
  const { default: Layout } = await import("./app/_layout");
  const container = await render(Layout);
  expect(env.opening).toMatchObject({ signedIn: true, ready: false, offline: true });
  // It stands until there is something to show
  expect(container.querySelector('[data-testid="opening"]')?.textContent).toBe("offline");
  env.strip = null;
  env.work = {};
  await again();
  expect(container.querySelector('[data-testid="opening"]')).toBeNull();
});

it("does not call a server that fails No internet", async () => {
  env.go = true;
  env.strip = { state: "off", server: true };
  const { default: Layout } = await import("./app/_layout");
  const container = await render(Layout);
  expect(env.opening).toMatchObject({ offline: false, noServer: true });
  expect(container.querySelector('[data-testid="opening"]')?.textContent).toBe("noServer");
  // Without a strip yet, for example a failure 500 of the first reading
  env.strip = null;
  env.error = "Internal error.";
  await again();
  expect(env.opening).toMatchObject({ offline: false, noServer: true });
});

it("opens with the saved data of the phone while the server does not answer", async () => {
  env.go = true;
  env.strip = { state: "off" };
  env.error = "No answer.";
  env.client.token = "token";
  env.saved = {};
  const { default: Layout } = await import("./app/_layout");
  const container = await render(Layout);
  expect(env.opening).toMatchObject({ signedIn: true, ready: true });
  expect(container.querySelector('[data-testid="opening"]')).toBeNull();
});

it("waits for a session that got no answer, but opens Sign in after a refused one", async () => {
  env.go = true;
  env.signedIn = false;
  env.error = "No answer.";
  env.client.token = "token";
  const { default: Layout } = await import("./app/_layout");
  const container = await render(Layout);
  // The phone has not said that it is without internet: then it is the server
  expect(env.opening).toMatchObject({ signedIn: null, offline: false, noServer: true });
  expect(container.querySelector('[data-testid="opening"]')?.textContent).toBe("noServer");
  env.client.token = ""; // the workspace forgets it with 401, 403 and 404
  await again();
  expect(env.opening).toMatchObject({ signedIn: null });
  env.path = "/login"; // where the app goes without a session
  await again();
  expect(env.opening).toMatchObject({ signedIn: false });
  expect(container.querySelector('[data-testid="opening"]')).toBeNull();
});

it("opens Home and says once that the access changed", async () => {
  env.go = true;
  env.accessChange = 1;
  const { default: Layout } = await import("./app/_layout");
  await render(Layout);
  expect(env.say).not.toHaveBeenCalled(); // the new access is not confirmed yet
  env.foreground = true;
  await again();
  await again();
  expect(env.dismissTo.mock.calls).toEqual([["/(tabs)/home"]]);
  expect(env.say.mock.calls).toEqual([[{ kind: "info", title: "Your access changed" }]]);
});
