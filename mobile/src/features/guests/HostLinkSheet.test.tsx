// @vitest-environment happy-dom
// C-GUEST-03: make, copy, share and stop a link. The address is never lost without a word.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { clearAllDrafts } from "../../../../shared/communication/drafts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stopWords } from "./guestWords";
import { HostLinkSheet, type HostLinkSheetProps } from "./HostLinkSheet";

const env = vi.hoisted(() => ({ request: vi.fn(), say: vi.fn(), copy: vi.fn(), openURL: vi.fn(), share: vi.fn() }));
vi.mock("../../client", () => {
  class NativeApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { NativeApiError, client: { request: env.request } };
});
vi.mock("../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../meetings/useMeetingCalendar", () => ({ deviceTimeZone: () => "Asia/Kolkata" }));
vi.mock("../../ui/copyText", () => ({ copyText: env.copy }));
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
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    Platform: { ...web.Platform, OS: "android" },
    Linking: { openURL: env.openURL },
    Share: { share: env.share },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const INVITE = "cmg_" + "ab".repeat(32);
const address = `https://app.example/#/meet?invite=${INVITE}`;
const link = {
  id: "new", occurrenceId: "o", label: "", state: "active" as const, maxUses: 1, useCount: 0,
  expiresAt: "2026-12-24T12:00:00Z", createdAt: "2026-12-24T10:00:00Z",
};
const old = { ...link, id: "old", label: "Supplier", maxUses: 5, useCount: 2 };
const kiran = {
  id: "g", occurrenceId: "o", displayName: "Kiran", guest: true as const, state: "admitted" as const, version: 1,
  createdAt: "2026-12-24T10:00:00Z",
};

let links: unknown[];
let guests: unknown[];
let root: Root;
let host: HTMLElement;
const onClose = vi.fn();
const show = (more: Partial<HostLinkSheetProps> = {}) =>
  act(async () => {
    root.render(
      <HostLinkSheet company="co" meetingId="m" occurrenceId="o" title="Review" endAt="2026-12-24T12:00:00Z"
        onClose={onClose} {...more} />,
    );
    await vi.advanceTimersByTimeAsync(10);
  });
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label));
const press = (label: string) =>
  act(async () => {
    const button = all(label).at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(500);
  });
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST");

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T10:00:00Z") });
  vi.resetAllMocks();
  links = [];
  guests = [];
  env.copy.mockResolvedValue(true);
  env.openURL.mockResolvedValue(undefined);
  env.request.mockImplementation(async (path: string, method?: string) => {
    if (method === "POST" && path.endsWith("/guest-links")) {
      links = [link, ...links];
      return { link, token: INVITE, url: address };
    }
    if (method === "POST") return {};
    return path.includes("/guest-links") ? { links } : { guests };
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearAllDrafts();
  host.remove();
  vi.useRealTimers();
});

it("makes a link and shows its address with the real end", async () => {
  await show();
  await press("5 people");
  await press("1 hour");
  await press("Make a link");
  expect(posts()[0][2]).toEqual({ occurrenceId: "o", maxUses: 5, expiresInMinutes: 60 });
  expect(host.textContent).toContain(address);
  expect(host.textContent).toContain("Copy it now, you cannot see it again.");
  expect(host.textContent).toContain("Until the meeting ends: Today, 5:30 pm");
  expect(host.textContent).toContain("0 of 1 used");
  await press("Copy");
  expect(env.copy).toHaveBeenCalledWith(address, "Link", env.say);
  await press("Close");
  expect(onClose).toHaveBeenCalledOnce();
});

it("offers no time that is longer than the meeting", async () => {
  await show();
  expect(all("1 hour")).toHaveLength(1);
  expect(all("1 day")).toHaveLength(0);
});

it("asks before an address that nobody has goes away", async () => {
  await show();
  await press("Make a link");
  await press("Close");
  expect(onClose).not.toHaveBeenCalled();
  expect(host.textContent).toContain("You did not copy or share the link.");
  await press("Go back");
  expect(host.textContent).toContain(address);
  await press("Email");
  expect(env.openURL).toHaveBeenCalledWith(expect.stringContaining("mailto:?subject=Review"));
  await press("Close");
  expect(onClose).toHaveBeenCalledOnce();
});

// Found on the emulator (26 December 2026): the share page of the phone is another app. The page of the meeting went
// and came back, and the address of the new link was lost
it("still has the address after the page went and came back, until the sheet is closed", async () => {
  const again = async () => {
    await act(async () => root.unmount());
    root = createRoot(host);
    await show();
  };
  await show();
  await press("Make a link");
  await again();
  expect(host.textContent).toContain(address);
  await press("Copy");
  await press("Close");
  expect(onClose).toHaveBeenCalledOnce();
  await again();
  expect(host.textContent).not.toContain(address);
  expect(all("Make a link")).toHaveLength(1);
});

it("refuses a long name before sending", async () => {
  await show();
  await press("More, write for whom the link is");
  await act(async () => {
    const field = all("For whom? (optional)").at(-1) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, "a".repeat(81));
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.textContent).toContain("Use at most 80 characters.");
  await press("Make a link");
  expect(posts()).toEqual([]);
});

it("names who will be put out before a link stops", async () => {
  links = [old];
  guests = [kiran];
  await show();
  await press("Links (1)");
  expect(host.textContent).toContain("Works, 2 of 5 used");
  await press("Stop this link: Supplier");
  expect(posts()).toEqual([]);
  expect(host.textContent).toContain("Kiran is in the meeting with this link and will be put out.");
  await press("Stop this link");
  expect(posts()[0][0]).toBe("/companies/co/meetings/m/guest-links/old/revoke");
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ title: "Link stopped" }));
});

it("shows inviting people only when the page gives it", async () => {
  await show();
  expect(all("Invite people")).toHaveLength(0);
  const invite = vi.fn();
  await show({ onInvitePeople: invite });
  await press("Invite people");
  expect(invite).toHaveBeenCalledOnce();
  await show({ onInvitePeople: invite, reconnecting: true });
  expect(all("Invite people")).toHaveLength(0);
  expect(all("Make a link")).toHaveLength(0);
});

describe("the question before a link stops", () => {
  it("does not name people who can have come with another link", () => {
    const words = stopWords(old, [old, { ...old, id: "third", useCount: 1 }], [kiran]);
    expect(words).toContain("2 people used this link.");
    expect(words).not.toContain("Kiran");
  });
  it("names people who wait, and says when nobody used it", () => {
    expect(stopWords(old, [old], [{ ...kiran, state: "waiting" }])).toContain("Kiran waits to join");
    expect(stopWords(link, [link], [kiran])).toContain("Nobody used this link yet.");
  });
});
