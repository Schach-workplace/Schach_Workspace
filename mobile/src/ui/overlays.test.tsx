// @vitest-environment happy-dom
// C-UI-05: sheets, messages and states: closing, focus, Undo, Try again, required reason.
import { act, createElement, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { HostInstance, ViewProps } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmSheet } from "./ConfirmSheet";
import { icons } from "./icons";
import { Loading } from "./Loading";
import { MessageProvider, useMessage, type SayMessage } from "./Message";
import { Notice } from "./Notice";
import { PermissionCard } from "./PermissionCard";
import { ReasonSheet } from "./ReasonSheet";
import { ScreenState } from "./ScreenState";
import { Sheet } from "./Sheet";

const phone = vi.hoisted(() => ({
  os: "android",
  reader: false,
  announce: vi.fn(),
  focus: vi.fn(),
  noCursor: vi.fn(),
  back: undefined as (() => void) | undefined,
  views: {} as Record<string, unknown>,
}));

// Every icon becomes <i data-icon="its name">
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
// The web build has no back button, no screen reader and no fingers.
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  type ModalProps = { visible?: boolean; onShow?: () => void; onRequestClose?: () => void; children?: ReactNode };
  function Modal({ visible, onShow, onRequestClose, children }: ModalProps) {
    const shown = useRef(onShow);
    useEffect(() => {
      if (visible) shown.current?.();
    }, [visible]);
    phone.back = visible ? onRequestClose : undefined;
    return visible ? createElement("section", { role: "dialog" }, children) : null;
  }
  function View(props: ViewProps) {
    if (props.testID) phone.views[props.testID] = props;
    return createElement(web.View, props);
  }
  return {
    ...web,
    Modal,
    View,
    Keyboard: { ...web.Keyboard, dismiss: phone.noCursor },
    Platform: {
      ...web.Platform,
      get OS() {
        return phone.os;
      },
    },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      isScreenReaderEnabled: async () => phone.reader,
      getRecommendedTimeoutMillis: async (time: number) => time,
      announceForAccessibility: phone.announce,
      announceForAccessibilityWithOptions: phone.announce,
      sendAccessibilityEvent: phone.focus,
    },
  };
});

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  Object.assign(phone, { os: "android", reader: false, back: undefined, views: {} });
  phone.announce.mockClear();
  phone.focus.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = (element: ReactElement) => act(async () => root.render(element));
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const dialog = () => host.querySelector('[role="dialog"]');
const alerts = () => [...host.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent ?? "");
const said = (words: string) =>
  alerts().some((alert) => alert.includes(words)) ||
  phone.announce.mock.calls.some(([spoken]) => String(spoken).includes(words));

const write = (words: string) =>
  act(async () => {
    const field = host.querySelector("textarea");
    if (!field) throw new Error("No field to write in");
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

// Text of 200% needs room: no box around the words has a fixed height.
function expectRoomFor(words: string) {
  let box: HTMLElement | null =
    [...host.querySelectorAll<HTMLElement>("*")].find((one) => !one.children.length && one.textContent === words) ?? null;
  expect(box, `"${words}" is not shown`).not.toBeNull();
  for (; box && box !== host; box = box.parentElement) {
    expect(box.className).not.toMatch(/\br-height-/);
    expect(box.style.height).toBe("");
  }
}

describe("Sheet", () => {
  const sheet = (onClose: () => void, open = true) => (
    <Sheet open={open} title="Filters" onClose={onClose}>
      <p>Content</p>
    </Sheet>
  );

  it("shows nothing while it is closed", async () => {
    await show(sheet(() => {}, false));
    expect(dialog()).toBeNull();
  });

  it("closes with Close, with the dark layer and with the back button of Android", async () => {
    const onClose = vi.fn();
    await show(sheet(onClose));
    expect(host.querySelector('[role="heading"]')?.textContent).toBe("Filters");
    await press("Close");
    expect(onClose).toHaveBeenCalledTimes(1);
    await wait(1000);
    await act(async () => host.querySelector<HTMLElement>('[data-testid="sheet-shade"]')?.click());
    expect(onClose).toHaveBeenCalledTimes(2);
    await wait(1000);
    await act(async () => phone.back?.());
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  // Found on the emulator: the keyboard came back over the person who was just chosen
  it("takes the cursor out of the field behind it when it opens, and only then", async () => {
    phone.noCursor.mockClear();
    await show(<Sheet open={false} title="Reviewer" onClose={vi.fn()} />);
    expect(phone.noCursor).not.toHaveBeenCalled();
    await show(<Sheet open title="Reviewer" onClose={vi.fn()} />);
    await show(<Sheet open title="Reviewer" onClose={vi.fn()} />);
    expect(phone.noCursor).toHaveBeenCalledTimes(1);
  });

  it("closes once, also when two ways come together", async () => {
    const onClose = vi.fn();
    await show(sheet(onClose));
    await press("Close");
    await act(async () => phone.back?.());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on a swipe down, not on a small one and not sideways", async () => {
    const onClose = vi.fn();
    await show(sheet(onClose));
    const at = (pageX: number, pageY: number) => ({ nativeEvent: { pageX, pageY } }) as never;
    const head = () => phone.views["sheet-head"] as ViewProps;
    const swipe = (x: number, y: number) =>
      act(async () => {
        head().onStartShouldSetResponderCapture?.(at(100, 300));
        await vi.advanceTimersByTimeAsync(600);
        if (!head().onMoveShouldSetResponder?.(at(100 + x, 300 + y))) return;
        head().onResponderMove?.(at(100 + x, 300 + y));
        head().onResponderRelease?.(at(100 + x, 300 + y));
      });
    await swipe(0, 30);
    await swipe(200, 120);
    expect(onClose).not.toHaveBeenCalled();
    await swipe(5, 160);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("moves the screen reader to the title and back to the button that opened it", async () => {
    function Page() {
      const [open, setOpen] = useState(true);
      const opener = useRef<HostInstance>(null);
      return (
        <>
          <button ref={opener as never}>Open filters</button>
          <Sheet open={open} title="Filters" onClose={() => setOpen(false)} returnFocusTo={opener} />
        </>
      );
    }
    await show(<Page />);
    expect(phone.focus).toHaveBeenCalledTimes(1);
    expect(phone.focus.mock.calls[0]?.[0].textContent).toBe("Filters");
    await press("Close");
    await wait(1000);
    expect(dialog()).toBeNull();
    expect(phone.focus).toHaveBeenCalledTimes(2);
    expect(phone.focus.mock.calls[1]?.[0].textContent).toBe("Open filters");
  });
});

describe("ConfirmSheet", () => {
  const confirm = (props: Partial<Parameters<typeof ConfirmSheet>[0]> = {}) => (
    <ConfirmSheet
      open
      title="Approve this expense?"
      detail="Finance can pay it after you approve."
      final
      confirmLabel="Approve"
      onConfirm={() => {}}
      onClose={() => {}}
      {...props}
    />
  );

  it("says what happens and that it is final, and acts only on its own button", async () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    await show(confirm({ onConfirm, onClose }));
    expect(dialog()?.textContent).toContain("Finance can pay it after you approve.");
    expect(dialog()?.textContent).toContain("You cannot undo this.");
    await press("Go back");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    await press("Approve");
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("cannot be sent twice or closed while the answer is on its way", async () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    await show(confirm({ onConfirm, onClose, busy: true, busyLabel: "Approving…" }));
    expect(find("Approving…")?.getAttribute("aria-busy")).toBe("true");
    await press("Approving…");
    await act(async () => phone.back?.());
    expect(find("Close")).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("stays open and says why it did not work", async () => {
    await show(confirm({ error: "Could not approve. Check your connection." }));
    expect(alerts()).toContain("Could not approve. Check your connection.");
    expect(find("Approve")).not.toBeNull();
  });
});

describe("ReasonSheet", () => {
  const reason = (props: Partial<Parameters<typeof ReasonSheet>[0]> = {}) => (
    <ReasonSheet
      open
      title="Reject this expense?"
      label="Tell Ananya why"
      minLength={10}
      confirmLabel="Reject expense"
      onConfirm={() => {}}
      onClose={() => {}}
      {...props}
    />
  );

  it("starts with the words that the page kept, and gives each change back", async () => {
    const onConfirm = vi.fn();
    await show(reason({ draft: "The invoice is not readable", onDraft: vi.fn(), onConfirm }));
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("The invoice is not readable");
    await press("Reject expense");
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("The invoice is not readable");
  });

  it("is never grey: without a reason it says what is missing", async () => {
    const onConfirm = vi.fn();
    await show(reason({ onConfirm }));
    expect(alerts()).toEqual([]);
    expect(find("Reject expense")?.getAttribute("aria-disabled")).not.toBe("true");
    await press("Reject expense");
    expect(host.textContent).toContain("Write a reason of 10 characters or more.");
    expect(said("Write a reason of 10 characters or more.")).toBe(true);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("does not take spaces or a short reason, and sends a good one without the spaces around it", async () => {
    const onConfirm = vi.fn();
    await show(reason({ onConfirm }));
    await write("  no        ");
    await press("Reject expense");
    expect(host.textContent).toContain("Write 10 characters or more. You have 2.");
    await write(" The receipt date is missing. ");
    expect(host.textContent).not.toContain("Write 10 characters or more.");
    await wait(1000);
    await press("Reject expense");
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("The receipt date is missing.");
  });

  it("keeps the words when sending fails, and starts empty for the next thing", async () => {
    await show(reason());
    await write("The receipt date is missing.");
    await show(reason({ busy: true }));
    await show(reason({ error: "Could not reject. Check your connection." }));
    expect(host.querySelector("textarea")?.value).toBe("The receipt date is missing.");
    expect(alerts()).toContain("Could not reject. Check your connection.");
    await show(reason({ open: false }));
    await show(reason());
    expect(host.querySelector("textarea")?.value).toBe("");
  });
});

describe("Message", () => {
  let say: SayMessage;
  function Page({ children }: { children?: ReactNode }) {
    const now = useMessage();
    useEffect(() => {
      say = now;
    }, [now]);
    return <main>{children}</main>;
  }
  const app = (scope = "company one", children?: ReactNode) => (
    <MessageProvider scope={scope}>
      <Page>{children}</Page>
    </MessageProvider>
  );
  const tell: SayMessage = (message) => void act(() => say(message));

  it("says what happened in the live region and leaves after 4 seconds", async () => {
    await show(app());
    const live = host.querySelector('[aria-live="polite"]');
    tell({ kind: "done", title: "Expense approved", detail: "Finance can pay it now." });
    expect(live?.textContent).toBe("Expense approvedFinance can pay it now.");
    expect(live?.querySelector('[role="status"]')).not.toBeNull();
    expectRoomFor("Expense approved");
    await wait(3900);
    expect(host.textContent).toContain("Expense approved");
    await wait(200);
    expect(host.textContent).not.toContain("Expense approved");
  });

  it("gives 7 seconds for Undo, and Undo works once", async () => {
    const undo = vi.fn();
    await show(app());
    tell({ kind: "refused", title: "Kiran was not let in", action: { label: "Undo", onPress: undo } });
    await wait(6900);
    await press("Undo");
    expect(undo).toHaveBeenCalledTimes(1);
    expect(host.textContent).not.toContain("Kiran was not let in");
  });

  it("keeps Undo and the cross in one line", async () => {
    phone.reader = true;
    await show(app());
    tell({ kind: "refused", title: "Kiran was not let in", action: { label: "Undo", onPress: () => {} } });
    await wait(0);
    expect(find("Close message")).not.toBeNull();
    expect(find("Close message")?.parentElement).toBe(find("Undo")?.parentElement);
  });

  it("keeps a failure until the person acts, with Try again", async () => {
    const again = vi.fn();
    await show(app());
    tell({ kind: "failed", title: "Message not sent", action: { label: "Try again", onPress: again } });
    expect(alerts()).toEqual([expect.stringContaining("Message not sent")]);
    expect(host.querySelector('[aria-live="assertive"]')).not.toBeNull();
    await wait(60_000);
    expect(host.textContent).toContain("Message not sent");
    await press("Try again");
    expect(again).toHaveBeenCalledTimes(1);
    expect(host.textContent).not.toContain("Message not sent");
  });

  it("closes a failure without an action with the cross", async () => {
    await show(app());
    tell({ kind: "failed", title: "You are offline" });
    await press("Close message");
    expect(host.textContent).not.toContain("You are offline");
  });

  it("shows the newest message and brings an open failure back", async () => {
    await show(app());
    tell({ kind: "done", title: "Task created" });
    tell({ kind: "failed", title: "Photo not sent", action: { label: "Try again", onPress: () => {} } });
    expect(host.textContent).not.toContain("Task created");
    tell({ kind: "done", title: "Status changed" });
    expect(host.textContent).toContain("Status changed");
    expect(host.textContent).not.toContain("Photo not sent");
    await wait(4100);
    expect(host.textContent).not.toContain("Status changed");
    expect(host.textContent).toContain("Photo not sent");
    await press("Not now");
    expect(host.textContent).not.toContain("Photo not sent");
  });

  it("shows the same failure once", async () => {
    await show(app());
    tell({ kind: "failed", title: "Photo not sent" });
    tell({ kind: "failed", title: "Photo not sent" });
    await press("Close message");
    expect(host.textContent).not.toContain("Photo not sent");
  });

  it("does not leave while a screen reader is on, and can then be closed", async () => {
    phone.reader = true;
    await show(app());
    tell({ kind: "done", title: "Task created" });
    await wait(60_000);
    expect(host.textContent).toContain("Task created");
    await press("Close message");
    expect(host.textContent).not.toContain("Task created");
  });

  it("speaks on the iPhone, where no live region exists", async () => {
    phone.os = "ios";
    await show(app());
    tell({ kind: "done", title: "Saved", detail: "Everyone can see it." });
    expect(phone.announce).toHaveBeenCalledExactlyOnceWith("Saved. Everyone can see it.");
  });

  it("does not show a message of the old company in the new one", async () => {
    await show(app("company one"));
    tell({ kind: "failed", title: "Old failure" });
    const old = say;
    await show(app("company two"));
    expect(host.textContent).not.toContain("Old failure");
    act(() => old({ kind: "done", title: "Late answer" }));
    expect(host.textContent).not.toContain("Late answer");
    tell({ kind: "done", title: "New answer" });
    expect(host.textContent).toContain("New answer");
  });

  it("is seen over an open sheet, and on the page after the sheet has closed", async () => {
    const sheet = (open: boolean) =>
      app("company one", <Sheet open={open} title="Share" onClose={() => {}} />);
    await show(sheet(true));
    tell({ kind: "failed", title: "Not shared" });
    expect(dialog()?.textContent).toContain("Not shared");
    await show(sheet(false));
    expect(dialog()).toBeNull();
    expect(host.textContent).toContain("Not shared");
  });
});

describe("Notice, PermissionCard, ScreenState, Loading", () => {
  it("reads a red notice at once and offers its action", async () => {
    const onPress = vi.fn();
    await show(
      <Notice kind="red" text="The photo did not upload." action={{ label: "Try again", onPress }} />,
    );
    expect(alerts()).toEqual([expect.stringContaining("The photo did not upload.")]);
    expectRoomFor("The photo did not upload.");
    await press("Try again");
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("does not make an alert of a grey notice", async () => {
    await show(<Notice text="You are offline." />);
    expect(alerts()).toEqual([]);
    expect(host.textContent).toBe("You are offline.");
  });

  it("opens the settings of the phone", async () => {
    const onOpenSettings = vi.fn();
    await show(
      <PermissionCard
        icon={icons.micOff}
        title="Microphone is off for this app"
        detail="Turn it on in Settings to speak in calls."
        onOpenSettings={onOpenSettings}
      />,
    );
    expect(host.querySelector('[role="heading"]')?.textContent).toBe("Microphone is off for this app");
    await press("Open Settings");
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("says what to do on an empty page", async () => {
    const again = vi.fn();
    const settings = vi.fn();
    await show(
      <ScreenState
        icon={icons.offline}
        title="KPIs need internet"
        detail="Turn on mobile data or Wi-Fi, then try again."
        action={{ label: "Try again", onPress: again }}
        secondAction={{ label: "Open phone settings", onPress: settings }}
      />,
    );
    expect(host.querySelector('[role="heading"]')?.textContent).toBe("KPIs need internet");
    expectRoomFor("KPIs need internet");
    await press("Try again");
    await press("Open phone settings");
    expect(again).toHaveBeenCalledTimes(1);
    expect(settings).toHaveBeenCalledTimes(1);
  });

  it("says what is loading", async () => {
    await show(<Loading label="Loading your tasks" />);
    expect(find("Loading your tasks")?.getAttribute("role")).toBe("progressbar");
    expect(find("Loading your tasks")?.getAttribute("aria-live")).toBe("polite");
  });
});
