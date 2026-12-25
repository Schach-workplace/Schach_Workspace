// @vitest-environment happy-dom
// C-UI-02: the frame of a page: back label, count on Inbox, keyboard, connection strip.
import { act, createElement, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Text } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActionStrip } from "./ActionStrip";
import { Button } from "./Button";
import { ConnectionStrip } from "./ConnectionStrip";
import { FloatingButton } from "./FloatingButton";
import { Screen } from "./Screen";
import { TabBar } from "./TabBar";
import { TopBar } from "./TopBar";
import { icons } from "./icons";

type KeyboardListener = (event: { endCoordinates: { screenY: number } }) => void;

const phone = vi.hoisted(() => ({
  os: "android",
  fontScale: 1,
  announce: vi.fn(),
  keyboard: new Map<string, Set<unknown>>(),
}));

vi.mock("./icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) =>
        (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
// The web build has no keyboard events, no announcements and no pull to refresh.
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: {
      ...web.Platform,
      get OS() {
        return phone.os;
      },
    },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: phone.announce,
    },
    Keyboard: { dismiss: () => {},
      isVisible: () => false,
      metrics: () => undefined,
      addListener: (name: string, listener: unknown) => {
        const all = phone.keyboard.get(name) ?? new Set();
        phone.keyboard.set(name, all.add(listener));
        return { remove: () => all.delete(listener) };
      },
    },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: phone.fontScale }),
    RefreshControl: ({ children, onRefresh, refreshing }: {
      children?: ReactNode;
      onRefresh?: () => void;
      refreshing: boolean;
    }) =>
      createElement("section", { "data-refreshing": String(refreshing) },
        createElement("button", { "aria-label": "Pull down", onClick: onRefresh }), children),
  };
});

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  phone.os = "android";
  phone.fontScale = 1;
  phone.keyboard.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  // The strip remembers what it said last, also after its page is gone
  await show(<ConnectionStrip state="none" />);
  await act(async () => root.unmount());
  host.remove();
  phone.announce.mockClear();
  vi.restoreAllMocks();
});

const show = (element: ReactElement) => act(async () => root.render(element));
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
function byLabel(label: string): HTMLElement {
  const found = find(label);
  if (!found) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
  return found;
}
const press = (label: string) => act(async () => byLabel(label).click());
const iconNames = () => [...host.querySelectorAll("[data-icon]")].map((icon) => icon.getAttribute("data-icon"));

// The measured answer of a view comes one timer later
const keyboard = (name: string, screenY = 0) =>
  act(async () => {
    for (const listener of phone.keyboard.get(name) ?? [])
      (listener as KeyboardListener)({ endCoordinates: { screenY } });
    await new Promise((done) => setTimeout(done, 5));
  });

describe("TopBar", () => {
  it("says where the arrow goes and has a spoken name for each icon", async () => {
    const onBack = vi.fn();
    const onShare = vi.fn();
    await show(
      <TopBar
        title="Reconcile October receivables"
        subtitle="Task, SCH-1005"
        onBack={onBack}
        backLabel="Back to Tasks"
        actions={[{ icon: icons.share, label: "Share", onPress: onShare }]}
      />,
    );
    expect(host.querySelector('[role="heading"]')?.textContent).toBe("Reconcile October receivables");
    expect(host.textContent).toContain("Task, SCH-1005");
    expect(byLabel("Back to Tasks").getAttribute("role")).toBe("button");
    await act(async () => {
      byLabel("Back to Tasks").click();
      byLabel("Back to Tasks").click();
    });
    expect(onBack).toHaveBeenCalledTimes(1);
    await press("Share");
    expect(onShare).toHaveBeenCalledTimes(1);
  });

  it("has no arrow on Home and opens Switch company from the company name", async () => {
    const onCompany = vi.fn();
    await show(<TopBar title="Tasks" large company={{ name: "Schach Engineers", onPress: onCompany }} />);
    expect(iconNames()).toEqual(["chooseOne"]);
    await press("Schach Engineers. Switch company");
    expect(onCompany).toHaveBeenCalledTimes(1);
  });

  it("opens the details of a chat from the picture and the name", async () => {
    const onTitle = vi.fn();
    await show(
      <TopBar
        title="Aditi Rao"
        subtitle="Online"
        before={<Text>AR</Text>}
        onTitle={onTitle}
        titleLabel="Aditi Rao. Open chat details"
      />,
    );
    expect(byLabel("Aditi Rao. Open chat details").textContent).toBe("ARAditi RaoOnline");
    await press("Aditi Rao. Open chat details");
    expect(onTitle).toHaveBeenCalledTimes(1);
  });
});

describe("TabBar", () => {
  it("shows the five tabs in the order of the design and says which one is chosen", async () => {
    const onSelect = vi.fn();
    await show(<TabBar active="work" onSelect={onSelect} />);
    const tabs = [...host.querySelectorAll('[role="tab"]')];
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Home", "Tasks", "Chat", "Inbox", "More"]);
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual(["false", "true", "false", "false", "false"]);
    await press("Chat");
    await press("Tasks"); // the active tab goes to its first page
    expect(onSelect.mock.calls).toEqual([["chats"], ["work"]]);
  });

  it.each([
    [0, "Inbox", "Inbox"],
    [8, "Inbox, 8 unread", "8Inbox"],
    [99, "Inbox, 99 unread", "99Inbox"],
    [120, "Inbox, 120 unread", "99+Inbox"],
  ])("counts %i unread", async (inboxCount, spoken, seen) => {
    await show(<TabBar active="home" inboxCount={inboxCount} onSelect={() => {}} />);
    expect(byLabel(spoken).textContent).toBe(seen);
  });

  it("stops the words at 1.5 times and the number at 1 time, also in a browser, which draws them at 2 times", async () => {
    phone.os = "web";
    phone.fontScale = 2;
    await show(<TabBar active="home" inboxCount={8} onSelect={() => {}} />);
    const sizeOf = (words: string) =>
      [...byLabel("Inbox, 8 unread").querySelectorAll<HTMLElement>("*")].find(
        (one) => !one.children.length && one.textContent === words,
      )?.style.fontSize;
    expect(sizeOf("Inbox")).toBe("10.5px");
    expect(sizeOf("8")).toBe("7px");
  });
});

describe("ConnectionStrip", () => {
  const savedAt = new Date().setHours(16, 5, 0, 0);

  it.each([
    ["off", "No internet", "Showing 4:05 pm data.", "Settings", "offline"],
    ["noSignal", "No signal here", "Your work is kept on this phone.", "Try again", "noSignal"],
    ["wifiNoInternet", "Wi-Fi has no internet", "Try mobile data.", "Settings", "wifiNoInternet"],
    ["slow", "Slow network", "Photos may take longer.", "", "approval"],
    ["trying", "Connecting again…", "", "", "working"],
    ["back", "Back online", "Everything is up to date.", "", "online"],
  ] as const)("draws %s with the words of the design", async (state, title, detail, action, icon) => {
    await show(<ConnectionStrip state={state} savedAt={savedAt} workKept onAction={() => {}} />);
    expect(host.textContent).toBe(title + detail + action);
    expect(iconNames()).toEqual([icon]);
  });

  it("shows nothing while everything works", async () => {
    await show(<ConnectionStrip state="none" savedAt={savedAt} />);
    expect(host.textContent).toBe("");
    expect(phone.announce).not.toHaveBeenCalled();
  });

  it("tells the page which button was pressed", async () => {
    const onAction = vi.fn();
    await show(<ConnectionStrip state="off" onAction={onAction} />);
    await press("Open internet settings");
    await show(<ConnectionStrip state="off" server onAction={onAction} />);
    expect(host.textContent).toContain("We cannot reach Workplace");
    await press("Try again");
    expect(onAction.mock.calls).toEqual([["settings"], ["tryAgain"]]);
  });

  it("has no Settings button on an iPhone", async () => {
    phone.os = "ios";
    await show(<ConnectionStrip state="off" onAction={() => {}} />);
    expect(host.textContent).toBe("No internet");
  });

  it("says a change once, also with several pages open", async () => {
    await show(<ConnectionStrip state="off" savedAt={savedAt} />);
    expect(phone.announce.mock.calls).toEqual([["No internet. Showing 4:05 pm data."]]);
    await show(
      <>
        <ConnectionStrip state="off" savedAt={savedAt + 60_000} />
        <ConnectionStrip state="off" />
      </>,
    );
    expect(phone.announce).toHaveBeenCalledTimes(1);
    await show(
      <>
        <ConnectionStrip state="back" />
        <ConnectionStrip state="back" />
      </>,
    );
    expect(phone.announce.mock.calls.slice(1)).toEqual([["Back online. Everything is up to date."]]);
  });
});

describe("Screen", () => {
  const strip = (
    <ActionStrip note="1 check left">
      <Button label="Approve" kind="primary" onPress={() => {}} />
    </ActionStrip>
  );

  it("puts the top bar, the connection, the content, the button and the tabs in their order", async () => {
    await show(
      <Screen
        title="Tasks"
        topBar={{ onBack: () => {}, backLabel: "Back to Home" }}
        offlineAware={{ state: "slow" }}
        floating={<FloatingButton main={{ label: "New task", icon: icons.add, onPress: () => {} }} />}
        tabBar={<TabBar active="work" onSelect={() => {}} />}
      >
        <Text>The list</Text>
      </Screen>,
    );
    expect(find("Back to Home")).not.toBeNull();
    expect(host.textContent).toBe("TasksSlow networkPhotos may take longer.The listNew taskHomeTasksChatInboxMore");
  });

  it.each([
    [1, 80],
    [2, 131], // a button with two lines
  ])("leaves room under the list for the floating button at text size %i", async (fontScale, room) => {
    phone.fontScale = fontScale;
    await show(
      <Screen title="Goals" floating={<FloatingButton main={{ label: "New goal", icon: icons.add, onPress: () => {} }} />}>
        <Text>The list</Text>
      </Screen>,
    );
    const heights = [...host.querySelectorAll<HTMLElement>("*")].map((one) => one.style.height);
    expect(heights).toContain(`${34 + room}px`); // 34: the home bar
  });

  it("takes an own top bar", async () => {
    await show(<Screen title="Home" topBar={<Text>Good afternoon, Rohan</Text>} />);
    expect(host.textContent).toBe("Good afternoon, Rohan");
  });

  it("refreshes when the page is pulled down", async () => {
    const onRefresh = vi.fn();
    await show(
      <Screen title="Inbox" onRefresh={onRefresh} refreshing>
        <Text>Rows</Text>
      </Screen>,
    );
    expect(host.querySelector('[data-refreshing="true"]')?.textContent).toContain("Rows");
    await press("Pull down");
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("leaves scrolling to a page with its own list", async () => {
    await show(
      <Screen title="Chat" scroll={false} onRefresh={() => {}}>
        <Text>Own list</Text>
      </Screen>,
    );
    expect(host.textContent).toContain("Own list");
    expect(find("Pull down")).toBeNull();
  });

  it("lifts the content and the strip above the keyboard and takes the tab bar away meanwhile", async () => {
    // The frame is 680 high from the top; the keyboard begins at 548
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(680);
    await show(
      <Screen title="Reject expense" strip={strip} tabBar={<TabBar active="inbox" onSelect={() => {}} />}>
        <Text>Reason</Text>
      </Screen>,
    );
    const lifted = () => host.querySelector<HTMLElement>('[style*="padding-bottom: 132px"]');
    expect(lifted()).toBeNull();
    await keyboard("keyboardDidShow", 548);
    expect(lifted()?.textContent).toContain("Reason");
    expect(lifted()?.textContent).toContain("Approve");
    expect(host.querySelector('[role="tablist"]')).toBeNull();
    await keyboard("keyboardDidHide");
    expect(lifted()).toBeNull();
    expect(host.querySelector('[role="tablist"]')).not.toBeNull();
  });
});
