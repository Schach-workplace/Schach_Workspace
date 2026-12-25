// @vitest-environment happy-dom
// C-INBOX-02: who sees which action, required reasons, and a clear text for each result.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { keptForms } from "../shell/keepForm";
import { InboxItemSheet } from "./InboxItemSheet";

const env = vi.hoisted(() => ({
  w: {} as any,
  say: vi.fn(),
  request: vi.fn(),
  open: vi.fn(),
  close: vi.fn(),
  changed: vi.fn(),
  client: { generation: 1, request: (..._all: unknown[]): unknown => undefined },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("../../client", () => ({
  client: env.client,
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const NOW = new Date("2026-12-24T12:00:00Z"); // 5:30 pm in India
const item = {
  id: "a", version: 1, state: "open", sourceKind: "expense", title: "Blue Orbit Travels", snoozedUntil: null as string | null,
  actions: ["resolve", "snooze", "unsnooze", "route"], canRoute: true,
  routePeople: [{ id: "aditi", name: "Aditi Rao", active: true, role: "admin" }],
};
let served: typeof item;
let answer: () => unknown;

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: NOW });
  vi.clearAllMocks();
  keptForms.clear();
  env.client.request = env.request;
  env.w = {
    company: "c", policyEpoch: 1, session: { user: { id: "me" } }, foreground: true, saved: null,
    work: { company: { id: "c", timezone: "Asia/Kolkata" }, me: { id: "me", name: "Rohan Mehta", role: "founder" }, people: [], tasks: [], expenses: [] },
  };
  served = item;
  answer = () => ({});
  env.request.mockImplementation(async (_path: string, method = "GET") => (method === "POST" ? answer() : { item: served }));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const wait = () => act(async () => void (await vi.advanceTimersByTimeAsync(500)));
async function show(onOpen: (() => void) | undefined = env.open) {
  await act(async () =>
    root.render(
      <InboxItemSheet
        item={{ id: "a", title: "Blue Orbit Travels", lines: [{ icon: "expense", text: "₹12,500.00" }, { icon: "person", text: "Ananya Nair" }] }}
        now={NOW}
        onOpen={onOpen}
        onClose={env.close}
        onChanged={env.changed}
      />,
    ),
  );
  await wait();
}
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label") === label).at(-1);
async function press(label: string) {
  const button = find(label);
  if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
  await act(async () => button.click());
  await wait();
}
async function write(label: string, words: string) {
  const field = host.querySelector<HTMLTextAreaElement>(`textarea[aria-label^="${label}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST").map(([, , body]) => body);
const dialog = () => [...host.querySelectorAll('[role="dialog"]')].map((one) => one.textContent).join(" ");

const OPEN = "Open";
const LATER = "Remind me later, It leaves the list until then";
const HAND = "Hand over, Someone else takes care of it";
const REMOVE = "Remove from my Inbox, The work itself does not change";
const SHOW = "Show now, Set to later, until tomorrow, 9:00 am";
const offered = () => [OPEN, SHOW, LATER, HAND, REMOVE].filter((label) => find(label));

describe("the menu", () => {
  it("says what the item is and has every action", async () => {
    await show();
    for (const words of ["Blue Orbit Travels", "₹12,500.00", "Ananya Nair"]) expect(dialog()).toContain(words);
    expect(offered()).toEqual([OPEN, LATER, HAND, REMOVE]);
    await press(OPEN);
    expect(env.open).toHaveBeenCalledTimes(1);
    expect(env.close).toHaveBeenCalledTimes(1);
  });

  it("has no Hand over when the server does not allow it, and never for a saved reminder", async () => {
    served = { ...item, canRoute: false, actions: ["resolve", "snooze", "unsnooze"] };
    await show();
    expect(offered()).toEqual([OPEN, LATER, REMOVE]);
    await act(async () => root.render(null));
    served = { ...item, sourceKind: "bookmark" };
    await show();
    expect(offered()).toEqual([OPEN, LATER, REMOVE]);
  });

  it("has Show now for an item that is set to later", async () => {
    served = { ...item, snoozedUntil: "2026-12-25T03:30:00Z" };
    await show();
    expect(offered()).toEqual([OPEN, SHOW, HAND, REMOVE]);
    await press(SHOW);
    expect(posts()).toEqual([{ expectedVersion: 1, retryKey: "key", action: "unsnooze" }]);
    expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Back in your Inbox" });
  });

  it("offers Try again when it cannot load", async () => {
    env.request.mockRejectedValueOnce(new NativeApiError(500, "internal", "Broken"));
    await show();
    expect(dialog()).toContain("Nothing was changed.");
    await press("Try again");
    expect(offered()).toEqual([OPEN, LATER, HAND, REMOVE]);
  });

  it("closes when the item is not in the Inbox any more", async () => {
    env.request.mockRejectedValue(new NativeApiError(404, "not_found", "Not found"));
    await show();
    expect(env.say).toHaveBeenCalledWith({ kind: "info", title: "This is not in your Inbox any more" });
    expect(env.close).toHaveBeenCalled();
    expect(env.changed).toHaveBeenCalledWith();
  });
});

describe("Remind me later", () => {
  it("takes tomorrow morning with one tap", async () => {
    await show();
    await press(LATER);
    await press("Tomorrow morning, 9:00 am");
    expect(posts()).toEqual([
      { expectedVersion: 1, retryKey: "key", action: "snooze", snoozedUntil: "2026-12-25T03:30:00.000Z" },
    ]);
    expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Set to later", detail: "Until tomorrow, 9:00 am." });
    expect(env.changed).toHaveBeenCalledWith("snooze");
    expect(env.close).toHaveBeenCalled();
  });

  it("keeps the sheet open when no answer came, and tries the same again", async () => {
    answer = () => Promise.reject(new NativeApiError(0, "network", "No answer"));
    await show();
    await press(LATER);
    await press("In 1 hour");
    expect(dialog()).toContain("Check your internet, then try again.");
    answer = () => ({});
    await press("Try again");
    expect(posts()[1]).toEqual(posts()[0]);
    expect(env.close).toHaveBeenCalledTimes(1);
  });

  it("says what is missing for a picked date", async () => {
    await show();
    await press(LATER);
    await press("Pick a date");
    await press("Save");
    expect(dialog()).toContain("Pick a day.");
    expect(dialog()).toContain("Pick a time.");
    expect(posts()).toEqual([]);
  });
});

describe("Hand over", () => {
  it("needs a person of the list and a reason", async () => {
    await show();
    await press(HAND);
    await press("Hand over");
    expect(dialog()).toContain("Choose a person.");
    expect(dialog()).toContain("Write a reason.");
    expect(posts()).toEqual([]);

    await act(async () => host.querySelector<HTMLElement>('[aria-label^="Hand over to"]')!.click());
    await wait();
    await press("Aditi Rao");
    await write("Why do you hand it over?", "  I am on leave ");
    await press("Hand over");
    expect(posts()).toEqual([
      { expectedVersion: 1, retryKey: "key", action: "route", recipientId: "aditi", reason: "I am on leave" },
    ]);
    expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Handed over to Aditi Rao" });
  });

  it("keeps the person and the typed reason after closing", async () => {
    const to = () => host.querySelector<HTMLElement>('[aria-label^="Hand over to"]')!;
    await show();
    await press(HAND);
    await act(async () => to().click());
    await wait();
    await press("Aditi Rao");
    await write("Why do you hand it over?", "Half a sentence");
    await act(async () => root.render(null));
    await show();
    await press(HAND);
    expect(to().getAttribute("aria-label")).toContain("Aditi Rao");
    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label^="Why do you hand it over?"]')!.value).toBe(
      "Half a sentence",
    );
    expect(posts()).toEqual([]);
  });

  it("says when nobody can take it over", async () => {
    served = { ...item, routePeople: [] };
    await show();
    await press(HAND);
    expect(dialog()).toContain("Nobody else can take this over now.");
    await press("Go back");
    expect(offered()).toContain(HAND);
  });
});

describe("Remove", () => {
  it("says that nothing is approved or rejected, and needs a reason", async () => {
    await show();
    await press(REMOVE);
    expect(dialog()).toContain("This does not approve or reject anything.");
    await press("Remove");
    expect(dialog()).toContain("Write a reason.");
    expect(posts()).toEqual([]);

    await write("Why?", "Solved on site");
    await press("Remove");
    expect(posts()).toEqual([{ expectedVersion: 1, retryKey: "key", action: "resolve", reason: "Solved on site" }]);
    expect(env.changed).toHaveBeenCalledWith("resolve");
    expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Removed from your Inbox" });
  });

  it("keeps the typed reason after closing", async () => {
    await show();
    await press(REMOVE);
    await write("Why?", "Half a sentence");
    await act(async () => root.render(null));
    await show();
    await press(REMOVE);
    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label^="Why?"]')!.value).toBe("Half a sentence");
  });

  it("goes back to the menu when somebody else was faster", async () => {
    answer = () => Promise.reject(new NativeApiError(409, "version_conflict", "Changed"));
    await show();
    await press(REMOVE);
    await write("Why?", "Solved on site");
    await press("Remove");
    expect(dialog()).toContain("This was changed by someone else.");
    expect(offered()).toEqual([OPEN, LATER, HAND, REMOVE]);
    expect(env.changed).toHaveBeenCalledWith();
    expect(env.close).not.toHaveBeenCalled();
  });
});
