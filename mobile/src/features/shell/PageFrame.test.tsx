// @vitest-environment happy-dom
// C-SHELL-01: the frame of the new pages, and the tab bar under inner pages.
import { act, createElement, useEffect, useState, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Text, type ViewProps } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { icons } from "../../ui/icons";
import { PageFrame, PageWithTabs, type PageFrameProps } from "./PageFrame";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  strip: null as object | null,
  retry: vi.fn(async () => {}),
  say: vi.fn(),
  ai: {} as { capabilities?: object; error?: string },
  state: undefined as object | undefined,
  router: { push: vi.fn(), back: vi.fn(), dismissTo: vi.fn() },
  back: [] as (() => boolean)[],
}));
vi.mock("./WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("./useConnection", () => ({
  useConnection: () => ({ strip: env.strip, retry: env.retry }),
  openNetworkSettings: async () => {},
}));
// The number has its own tests in features/inbox
vi.mock("../inbox/useInboxCount", () => ({ useInboxCount: () => 8 }));
vi.mock("../../useReportQuestionCapabilities", () => ({
  useReportQuestionCapabilities: (enabled: boolean) => (enabled ? env.ai : {}),
}));
vi.mock("./SwitchCompanySheet", () => ({
  SwitchCompanySheet: ({ open }: { open: boolean }) => (open ? createElement("dialog", {}, "Choose a company") : null),
}));
vi.mock("./WaitingItemsSheet", () => ({ WaitingItemsSheet: () => createElement("dialog", {}, "What waits") }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) =>
        (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-router", () => ({
  router: env.router,
  useIsFocused: () => true,
  useNavigation: () => ({ getState: () => env.state }),
  useFocusEffect: (effect: () => void | (() => void)) => useEffect(effect, [effect]),
}));
vi.mock("react-native-safe-area-context", async () => {
  const { createContext } = await import("react");
  return {
    useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
    SafeAreaProvider: ({ children }: { children: ReactNode }) => children,
    SafeAreaInsetsContext: createContext(null),
  };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    // The classes of the web build do not say what they hide
    View: (props: ViewProps) =>
      createElement(
        web.View,
        web.StyleSheet.flatten(props.style)?.display === "none"
          ? ({ ...props, dataSet: { hidden: "yes" } } as ViewProps)
          : props,
      ),
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    BackHandler: {
      addEventListener: (_name: string, listener: () => boolean) => {
        env.back.push(listener);
        return { remove: () => void env.back.splice(env.back.indexOf(listener), 1) };
      },
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const one = [{ id: "c_1", name: "First Works" }];
const two = [...one, { id: "c_2", name: "Second Works" }];
const workspace = (more: Record<string, unknown> = {}) => ({
  company: "c_1",
  foreground: true,
  saved: null,
  actionError: "",
  clearActionError: () => {},
  policyEpoch: 1,
  session: { user: { id: "u_1" }, companies: two },
  work: { company: { id: "c_1" }, tasks: [{ id: "t_1" }], notificationUnread: 8 },
  ...more,
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  Object.assign(env, { w: workspace(), strip: null, state: undefined, back: [], ai: { capabilities: { enabled: true, workspaceChat: true } } });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const show = (element: ReactElement) => act(async () => root.render(element));
const frame = (props: Partial<PageFrameProps> = {}) =>
  show(
    <PageFrame page="/work" title="Tasks" {...props}>
      {props.children ?? <Text>The list</Text>}
    </PageFrame>,
  );
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const isHidden = (label: string) => !!find(label)?.closest("[data-hidden]");

describe("top bar", () => {
  it("shows the company with a switch to a person in two companies", async () => {
    await frame();
    await press("First Works. Switch company");
    expect(host.querySelector("dialog")?.textContent).toBe("Choose a company");
  });

  it("shows the name with one company, without a switch icon and without a button", async () => {
    env.w = workspace({ session: { user: { id: "u_1" }, companies: one } });
    await frame();
    expect(find("First Works. Switch company")).toBeNull();
    expect(host.querySelector('[data-icon="chooseOne"]')).toBeNull();
    expect(host.textContent).toContain("First Works");
    expect([...host.querySelectorAll('[role="button"], button')].some((one) => one.textContent?.includes("First Works"))).toBe(false);
  });

  it("opens Search for the open company", async () => {
    await frame();
    await press("Search");
    expect(env.router.push.mock.calls).toEqual([[{ pathname: "/search", params: { company: "c_1" } }]]);
  });

  it("opens Ask AI", async () => {
    await frame();
    await press("Ask AI");
    expect(env.router.push).toHaveBeenCalledWith({ pathname: "/ai-chat", params: { company: "c_1" } });
  });

  it.each([
    ["switched off on the server", { capabilities: { enabled: false, workspaceChat: true } }, false],
    ["not known yet", {}, false],
    ["on, but the server did not answer", { error: "Could not check availability. Try again." }, true],
  ])("Ask AI is %s", async (_name, ai, shown) => {
    env.ai = ai;
    await frame();
    expect(!!host.querySelector('[aria-label="Ask AI"]')).toBe(shown);
  });

  it("gives an inner page only its own icons and its second line", async () => {
    const onPress = vi.fn();
    await frame({
      page: "/task/[id]", id: "t_1", title: "Check the panels", subtitle: "Task, T-1",
      actions: [{ icon: icons.chat, label: "Discuss", onPress }],
    });
    expect(host.textContent).toContain("Task, T-1");
    expect(find("Search")).toBeNull();
    expect(find("First Works. Switch company")).toBeNull();
    await press("Discuss");
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe("back", () => {
  const stack = (...routes: object[]) => ({ type: "stack", index: routes.length - 1, routes });
  const tabs = (name: string) => ({ name: "(tabs)", state: { type: "tab", index: 0, routes: [{ name }] } });

  it("has no arrow on Home", async () => {
    await frame({ page: "/home", title: "Good morning" });
    expect(host.querySelector('[data-icon="back"]')).toBeNull();
    expect(env.back).toHaveLength(0);
  });

  it("goes from a main page to Home; the tab layout has the Android key", async () => {
    await frame();
    await press("Back to Home");
    expect(env.router.dismissTo).toHaveBeenCalledWith({ pathname: "/(tabs)/home", params: { company: "c_1" } });
    expect(env.back).toHaveLength(0);
  });

  it("names the page before and goes back to it, with the arrow and the Android key", async () => {
    env.state = stack(tabs("home"), { name: "task/[id]", params: { id: "t_1" } });
    await frame({ page: "/task/[id]", id: "t_1", title: "Check the panels" });
    await press("Back to Home");
    expect(env.back[0]()).toBe(true);
    expect(env.router.back).toHaveBeenCalledTimes(2);
  });

  it("goes back from one record to another of the same kind", async () => {
    env.state = stack({ name: "task/[id]", params: { id: "t_2" } }, { name: "task/[id]", params: { id: "t_1" } });
    await frame({ page: "/task/[id]", id: "t_1", title: "Check the panels" });
    await press("Back to task");
    expect(env.router.back).toHaveBeenCalledTimes(1);
  });

  it("opens the page above when a link opened this one", async () => {
    env.state = stack({ name: "task/[id]", params: { id: "t_1" } });
    await frame({ page: "/task/[id]", id: "t_1", title: "Check the panels" });
    await press("Back to Tasks");
    expect(env.router.dismissTo).toHaveBeenCalledWith({ pathname: "/(tabs)/work", params: { company: "c_1" } });
    expect(env.router.back).not.toHaveBeenCalled();
  });

  it("goes from Projects to the tab that was open before", async () => {
    env.state = {
      type: "tab", index: 1,
      routes: [{ name: "home", key: "h" }, { name: "project-list", key: "p" }],
      history: [{ type: "route", key: "h" }, { type: "route", key: "p" }],
    };
    await frame({ page: "/project-list", title: "Projects" });
    await press("Back to Home");
    expect(env.router.back).toHaveBeenCalledTimes(1);
  });

  it("lets a form ask first, with the arrow and the Android key", async () => {
    const onBack = vi.fn();
    await frame({ page: "/task/new", title: "New task", onBack });
    await press("Go back without saving");
    expect(env.back[0]()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(2);
    expect(env.router.dismissTo).not.toHaveBeenCalled();
  });
});

describe("connection and access", () => {
  it("shows the strip under the top bar", async () => {
    env.strip = { state: "slow" };
    await frame();
    expect(host.textContent).toContain("Slow network");
    expect(host.textContent).toContain("The list");
  });

  it("opens what waits on this phone with a tap on the strip, only when something waits", async () => {
    env.strip = { state: "noSignal", workKept: false };
    await frame();
    const words = () => [...host.querySelectorAll<HTMLElement>("button,[role=button]")].find((one) => one.textContent?.startsWith("No signal here"));
    expect(words()).toBeUndefined();
    env.strip = { state: "noSignal", workKept: true };
    await frame({ subtitle: "again" });
    await act(async () => words()!.click());
    expect(host.textContent).toContain("What waits");
  });

  it("hides the page while the access is checked and keeps what was typed", async () => {
    function Form() {
      const [count, setCount] = useState(0);
      return <button aria-label="Count" onClick={() => setCount(count + 1)}>{`typed ${count}`}</button>;
    }
    const strip = <Text aria-label="Unsaved words">Asha is typing</Text>;
    await frame({ children: <Form />, strip });
    await press("Count");
    expect([isHidden("Count"), isHidden("Unsaved words")]).toEqual([false, false]);
    env.w = workspace({ foreground: false, work: null });
    await frame({ children: <Form />, strip });
    expect(find("Count")).not.toBeNull();
    expect([isHidden("Count"), isHidden("Unsaved words")]).toEqual([true, true]);
    expect(find("Checking your access")).not.toBeNull();
    env.w = workspace();
    await frame({ children: <Form />, strip });
    expect(isHidden("Count")).toBe(false);
    expect(find("Count")?.textContent).toBe("typed 1");
  });

  it("does not build a page before the access is sure", async () => {
    env.w = workspace({ foreground: false, work: null });
    await frame();
    expect(host.textContent).not.toContain("The list");
  });

  it("shows saved data only on a page that has it", async () => {
    env.w = workspace({ foreground: false, work: null, saved: { tasks: { data: {}, savedAt: 1 }, inbox: null } });
    env.strip = { state: "off" };
    await frame({ saved: "tasks" });
    expect(host.textContent).toContain("The list");
    expect(host.textContent).not.toContain("needs internet");
  });

  it("shows a page that has nothing of the company also without internet", async () => {
    env.w = workspace({ foreground: false, work: null });
    env.strip = { state: "off" };
    await frame({ page: "/help", title: "Help", always: true });
    expect(host.textContent).toContain("The list");
    expect(host.textContent).not.toContain("needs internet");
  });

  it("asks for internet on a page without saved data", async () => {
    env.w = workspace({ foreground: false, work: null, saved: { tasks: { data: {}, savedAt: 1 }, inbox: null } });
    env.strip = { state: "off" };
    await frame({ page: "/inbox", title: "Inbox", saved: "inbox" });
    expect(host.textContent).toContain("Inbox needs internet");
    expect(host.textContent).not.toContain("The list");
    await press("Try again");
    expect(env.retry).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["failed", "We could not load your work"],
    ["denied", "You cannot open this"],
  ])("says that the first reading %s and does not wait forever", async (accessFailure, title) => {
    env.w = workspace({ foreground: false, work: null, accessFailure });
    await frame();
    expect(host.textContent).toContain(title);
    expect(find("Checking your access")).toBeNull();
    expect(host.textContent).not.toContain("The list");
    await press("Try again");
    expect(env.retry).toHaveBeenCalledTimes(1);
  });

  it("speaks of the internet first when that is away too", async () => {
    env.w = workspace({ foreground: false, work: null, accessFailure: "failed" });
    env.strip = { state: "off" };
    await frame();
    expect(host.textContent).toContain("Tasks needs internet");
    expect(host.textContent).not.toContain("We could not load your work");
  });
});

describe("errors", () => {
  it("turns an error of an action into the red card, once", async () => {
    const clearActionError = vi.fn();
    env.w = workspace({ actionError: "Company unavailable. Ask your admin.", clearActionError });
    await frame();
    expect(env.say.mock.calls).toEqual([
      [{ kind: "failed", title: "Company unavailable", detail: "Ask your admin." }],
    ]);
    expect(clearActionError).toHaveBeenCalledTimes(1);
  });

  it("shows no card for an error of the background reading", async () => {
    env.w = workspace({ error: "Company access is unavailable." });
    await frame();
    expect(env.say).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("Company access is unavailable");
  });
});

describe("tab bar under inner pages", () => {
  const under = (name: string) => show(<PageWithTabs name={name}><Text>An old page</Text></PageWithTabs>);
  const bars = () => host.querySelectorAll('[role="tablist"]').length;

  it.each([
    ["calendar", "home"],
    ["task/[id]", "work"],
    ["goals/index", "home"],
    ["people/[id]", "more"],
  ])("shows on %s and opens a tab", async (name, active) => {
    await under(name);
    expect(bars()).toBe(1);
    expect(host.textContent).toContain("An old page");
    expect(host.querySelector('[aria-selected="true"]')?.getAttribute("data-testid")).toBe("workspace-tab-" + active);
    expect(find("Inbox, 8 unread")).not.toBeNull();
    await press("Tasks");
    expect(env.router.dismissTo).toHaveBeenCalledWith("/(tabs)/work");
  });

  // The tab layout draws its own bar; forms, chats and calls have none
  it.each(["(tabs)", "index", "login", "chat/[id]", "calls", "ai-chat", "task/new", "+not-found"])(
    "does not show on %s", async (name) => {
      await under(name);
      expect(bars()).toBe(0);
      expect(host.textContent).toBe("An old page");
    });

  it("never shows two bars or two top bars with a new page inside", async () => {
    await show(
      <PageWithTabs name="calendar">
        <PageFrame page="/calendar" title="Calendar"><Text>Days</Text></PageFrame>
      </PageWithTabs>,
    );
    expect(bars()).toBe(1);
    expect(host.querySelectorAll('[role="heading"]')).toHaveLength(1);
  });

  it("does not show to a person who is not signed in", async () => {
    env.w = workspace({ session: null, work: null });
    await under("calendar");
    expect(bars()).toBe(0);
  });
});
