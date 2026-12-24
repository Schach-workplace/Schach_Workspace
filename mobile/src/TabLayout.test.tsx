// @vitest-environment happy-dom
// C-SHELL-01, the tabs: five of them, the count on Inbox, large text, and the Android back key.
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { PressableProps, ViewStyle } from "react-native";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Layout from "./app/(tabs)/_layout";

const workspace = vi.hoisted(() => ({
  company: "fixture",
  foreground: true,
  work: { company: { id: "fixture" }, me: { id: "member" }, notificationUnread: 8 },
  policyEpoch: 1,
  attentionEpoch: 0,
  recordEpoch: 0,
  restoring: false,
  session: { user: { id: "member" }, companies: [{ id: "fixture" }] },
}));
const phone = vi.hoisted(() => ({
  os: "android",
  fontScale: 1,
  back: [] as (() => boolean)[],
  exit: vi.fn(),
  keyboard: new Map<string, () => void>(),
  styles: {} as Record<string, ViewStyle>,
}));
const nav = vi.hoisted(() => ({
  page: "home",
  names: [] as string[],
  canGoBack: true,
  prevented: false,
  emit: vi.fn(),
  go: vi.fn(),
}));

vi.mock("./Workspace", () => ({ useWorkspace: () => workspace }));
// The number on the Inbox (useInboxCount) reads the real workspace and asks the server. Here the server
// never answers, so the bar shows the number that came with the work.
vi.mock("./features/shell/WorkspaceProvider", () => ({ useWorkspace: () => workspace }));
vi.mock("./features/shell/savedData", () => ({ savedData: { save: async () => {}, remove: async () => {} } }));
vi.mock("./client", () => ({
  client: { endpoint: "https://fixture.test", generation: 1, request: () => new Promise(() => {}) },
  NativeApiError: class extends Error {},
}));
vi.mock("./notifications", () => ({
  loadNotificationCenter: () => new Promise(() => {}),
  markNotificationsRead: async () => {},
}));
vi.mock("./realtime", () => ({ setRealtimeDnd: () => {} }));
vi.mock("./appBadge", () => ({ applyAppBadge: () => {} }));
vi.mock("./meetingLobbyNotice", () => ({ openActiveMeetingLobby: () => false }));
vi.mock("./features/auth/NoCompanyScreen", () => ({ NoCompanyScreen: () => null }));
vi.mock("./ui/icons", () => ({
  icons: new Proxy({}, {
    get: (_target, name) => ({ size }: { size: number }) =>
      createElement("i", { "data-icon": String(name), "data-size": size }),
  }),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 24 }) }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    // Writes down the size of each tab: the classes of the web build do not say it
    Pressable: (props: PressableProps) => {
      const style = typeof props.style === "function" ? props.style({ pressed: false }) : props.style;
      if (props.testID) phone.styles[props.testID] = web.StyleSheet.flatten(style) ?? {};
      return createElement(web.Pressable, props);
    },
    Platform: {
      ...web.Platform,
      get OS() {
        return phone.os;
      },
    },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: phone.fontScale }),
    BackHandler: {
      exitApp: phone.exit,
      addEventListener: (_name: string, listener: () => boolean) => {
        phone.back.push(listener);
        return { remove: () => void phone.back.splice(phone.back.indexOf(listener), 1) };
      },
    },
    Keyboard: {
      isVisible: () => false,
      addListener: (name: string, listener: () => void) => {
        phone.keyboard.set(name, listener);
        return { remove() {} };
      },
    },
  };
});
vi.mock("expo-router", () => {
  const Tabs = Object.assign(
    ({ children, tabBar }: { children: ReactNode; tabBar: (props: object) => ReactNode }) => {
      const routes = nav.names.map((name) => ({ name, key: name + "-key" }));
      return createElement("div", {}, children, tabBar({
        state: { index: nav.names.indexOf(nav.page), routes },
        emitter: {
          emit: (event: object) => {
            nav.emit(event);
            return { defaultPrevented: nav.prevented };
          },
        },
        navigateToTab: nav.go,
      }));
    },
    {
      Screen: ({ name }: { name: string }) => createElement("span", { "data-page": name }),
    },
  );
  return {
    Tabs,
    Redirect: ({ href }: { href: string }) => createElement("a", { href }),
    router: { canGoBack: () => nav.canGoBack },
    useFocusEffect: (effect: () => void | (() => void)) => useEffect(effect, [effect]),
  };
});

let root: Root;
let container: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(phone, { os: "android", fontScale: 1, back: [], styles: {} });
  phone.keyboard.clear();
  Object.assign(nav, {
    page: "home",
    names: ["home", "work", "chats", "inbox", "more", "project-list", "my-work"],
    canGoBack: true,
    prevented: false,
  });
  Object.assign(workspace, { restoring: false, foreground: true });
  workspace.work.notificationUnread = 8;
  vi.clearAllMocks();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const open = (page = "home") => {
  nav.page = page;
  return act(async () => root.render(<Layout />));
};
const tabs = () => [...container.querySelectorAll<HTMLElement>('[role="tab"]')];
const tab = (id: string) => container.querySelector<HTMLElement>(`[data-testid="workspace-tab-${id}"]`)!;
const chosen = () => tabs().filter((one) => one.getAttribute("aria-selected") === "true").map((one) => one.dataset.testid);

it("keeps Connect in the five-tab navigation with distinct icons and scalable labels", async () => {
  await open();
  expect(tabs().map((one) => one.dataset.testid)).toEqual([
    "workspace-tab-home",
    "workspace-tab-work",
    "workspace-tab-connect",
    "workspace-tab-inbox",
    "workspace-tab-more",
  ]);
  expect(tabs().map((one) => one.lastElementChild?.textContent)).toEqual(["Home", "Tasks", "Chat", "Inbox", "More"]);
  const icons = [...container.querySelectorAll<HTMLElement>("[data-icon]")];
  expect(new Set(icons.map((icon) => icon.dataset.icon)).size).toBe(5);
  for (const icon of icons) expect(icon.dataset.size).toBe("26");
  // A tab is at least 44 high and has no fixed height, so that 200% words make the bar higher
  for (const fontScale of [1, 2]) {
    Object.assign(phone, { fontScale, styles: {} });
    await open();
    expect(Object.keys(phone.styles)).toHaveLength(5);
    for (const style of Object.values(phone.styles)) {
      expect(style.minHeight).toBeGreaterThanOrEqual(44);
      expect(style.height).toBeUndefined();
      expect(style.maxHeight).toBeUndefined();
    }
  }
});

it.each([
  [0, "Inbox", ""],
  [8, "Inbox, 8 unread", "8"],
  [120, "Inbox, 120 unread", "99+"],
])("shows and says %i unread on the Inbox", async (unread, spoken, seen) => {
  workspace.work.notificationUnread = unread;
  await open();
  expect(tab("inbox").getAttribute("aria-label")).toBe(spoken);
  expect(tab("inbox").textContent).toBe(seen + "Inbox");
});

it("shows no count while the access is not sure", async () => {
  workspace.foreground = false;
  await open();
  expect(tab("inbox").getAttribute("aria-label")).toBe("Inbox");
});

it("keeps My tasks and Projects as pages without a tab and marks the tab they belong to", async () => {
  await open("my-work");
  const pages = [...container.querySelectorAll<HTMLElement>("[data-page]")].map((page) => page.dataset.page);
  expect(pages).toEqual(expect.arrayContaining(["my-work", "project-list"]));
  expect(tabs()).toHaveLength(5);
  expect(chosen()).toEqual(["workspace-tab-work"]);
  await open("project-list");
  expect(chosen()).toEqual(["workspace-tab-more"]);
});

it("opens a tab, tells the page about the tap, and goes from My tasks to Tasks", async () => {
  await open("home");
  await act(async () => tab("work").click());
  expect(nav.emit).toHaveBeenCalledWith({ type: "tabPress", target: "work-key", canPreventDefault: true });
  expect(nav.go.mock.calls).toEqual([["work-key"]]);
  await open("work");
  await act(async () => tab("work").click()); // already there
  expect(nav.go).toHaveBeenCalledTimes(1);
  await open("my-work");
  await act(async () => tab("work").click());
  expect(nav.go).toHaveBeenCalledTimes(2);
  nav.prevented = true; // the page took the tap itself
  await act(async () => tab("more").click());
  expect(nav.go).toHaveBeenCalledTimes(2);
});

it("takes the bar away while the keyboard is up", async () => {
  await open("chats");
  await act(async () => phone.keyboard.get("keyboardDidShow")!());
  expect(tabs()).toHaveLength(0);
  await act(async () => phone.keyboard.get("keyboardDidHide")!());
  expect(tabs()).toHaveLength(5);
});

it.each(["work", "chats", "inbox", "more"])("goes from %s to Home with the Android back key", async (page) => {
  await open(page);
  expect(phone.back).toHaveLength(1);
  expect(phone.back[0]()).toBe(true);
  expect(nav.go.mock.calls).toEqual([["home-key"]]);
  expect(phone.exit).not.toHaveBeenCalled();
});

it("leaves the app from Home", async () => {
  await open("home");
  expect(phone.back[0]()).toBe(true);
  expect(phone.exit).toHaveBeenCalledTimes(1);
  expect(nav.go).not.toHaveBeenCalled();
});

it("goes from Projects to the page before, or to More when a link opened it", async () => {
  await open("project-list");
  expect(phone.back[0]()).toBe(false); // the navigator goes back
  expect(nav.go).not.toHaveBeenCalled();
  nav.canGoBack = false;
  expect(phone.back[0]()).toBe(true);
  expect(nav.go.mock.calls).toEqual([["more-key"]]);
});

it("says that the session is checked while it is restored", async () => {
  workspace.restoring = true;
  await open();
  expect(container.querySelector('[role="progressbar"]')?.getAttribute("aria-label")).toBe("Checking your session…");
  expect(tabs()).toHaveLength(0);
});
