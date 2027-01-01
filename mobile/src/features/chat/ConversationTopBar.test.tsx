// @vitest-environment happy-dom
// C-CHAT-08: the second line for every status, and no call icons without the right.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationTopBar, statusLine, type ConversationTopBarProps } from "./ConversationTopBar";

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

const base: ConversationTopBarProps = {
  name: "Aditi Rao", peerId: "aditi", direct: true, people: 2, offline: false, typists: [],
  onBack: vi.fn(), backLabel: "Back to chats",
};

describe("the second line", () => {
  it.each<[string, Partial<ConversationTopBarProps>, string]>([
    ["online", { presence: { status: "online" } }, "Online"],
    ["in a call", { presence: { status: "in_call" } }, "In a call"],
    ["not to be disturbed", { presence: { status: "dnd" } }, "Do not disturb"],
    ["a person who never came, or whose time is not shown", { presence: { status: "offline" } }, "Offline"],
    ["not known", {}, ""],
    ["typing", { typists: ["Aditi Rao"], presence: { status: "online" } }, "typing…"],
    ["without internet", { offline: true, typists: ["Aditi Rao"], presence: { status: "online" } }, "Not connected"],
    ["a group", { direct: false, people: 6 }, "6 people"],
    ["one person in a group", { direct: false, people: 1 }, "1 person"],
    ["typing in a group", { direct: false, people: 6, typists: ["Aditi Rao"] }, "Aditi Rao is typing…"],
    ["people from outside", { direct: false, people: 6, outside: true }, "6 people, With people from outside"],
  ])("says it for %s", (_name, props, words) => {
    expect(statusLine({ ...base, ...props })).toBe(words);
  });

  it("says when the person was there", () => {
    const at = new Date();
    at.setHours(16, 2, 0, 0);
    // Also with the app open in the background, and with "Do not disturb"
    for (const status of ["offline", "away", "dnd"] as const)
      expect(statusLine({ ...base, presence: { status, lastSeenAt: at.toISOString() } })).toBe("Last seen today at 4:02 pm");
  });
});

describe("the bar", () => {
  let root: Root;
  let host: HTMLElement;
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const show = (more: Partial<ConversationTopBarProps>) =>
    act(async () => root.render(<ConversationTopBar {...base} {...more} />));
  const byLabel = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);

  it("has no call icons without the right to call", async () => {
    await show({ onMenu: vi.fn() });
    expect(byLabel("Video call")).toBeNull();
    expect(byLabel("Audio call")).toBeNull();
    expect(byLabel("More")).toBeTruthy();
  });

  it("has the same picture for a group, a project and a channel as the list", async () => {
    const icon = () => host.querySelector("[data-testid^='chat-mark'] [data-icon]")?.getAttribute("data-icon");
    await show({ direct: false });
    expect(icon()).toBe("people");
    await show({ direct: false, picture: { type: "project" } });
    expect(icon()).toBe("place");
    await show({ direct: false, picture: { type: "channel" } });
    expect(host.querySelector("[data-testid='chat-mark-channel']")?.textContent).toBe("#");
  });

  it("calls, and opens the details from the name", async () => {
    const onCall = vi.fn();
    const onDetails = vi.fn();
    await show({ onCall, onDetails });
    await act(async () => byLabel("Video call")!.click());
    await act(async () => byLabel("Audio call")!.click());
    expect(onCall.mock.calls).toEqual([["video"], ["audio"]]);
    await act(async () => byLabel("Aditi Rao. Open chat details")!.click());
    expect(onDetails).toHaveBeenCalledTimes(1);
    await act(async () => byLabel("Back to chats")!.click());
    expect(base.onBack).toHaveBeenCalledTimes(1);
  });
});
