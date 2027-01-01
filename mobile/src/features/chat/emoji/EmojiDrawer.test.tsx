// @vitest-environment happy-dom
// C-CHAT-11: the emoji drawer and the reactions of a message.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { isReactionEmoji } from "../../../../../shared/communication/reactions";
import { MessageProvider } from "../../../ui/Message";
import { EmojiDrawer } from "./EmojiDrawer";
import { MessageReactions, ReactionDrawer } from "./MessageReactions";
import { emojiMemory } from "./useRecentEmoji";

const env = vi.hoisted(() => ({ request: vi.fn(), clock: 1_000_000 }));
vi.mock("../../../client", () => ({ client: { request: env.request, endpoint: "https://one.test" } }));
vi.mock("expo-secure-store", () => ({ getItemAsync: async () => null, setItemAsync: async () => {} }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, right: 0, bottom: 26, left: 0 }),
}));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    // The drawer counts its columns from the width, which is 0 in the test page
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      isScreenReaderEnabled: async () => false,
      getRecommendedTimeoutMillis: async (time: number) => time,
      announceForAccessibility: () => {},
    },
  };
});

let root: Root;
let host: HTMLElement;
const show = (children: ReactNode) =>
  act(async () => root.render(<MessageProvider>{children}</MessageProvider>));
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const press = (label: string) =>
  act(async () => {
    const found = find(label);
    if (!found) throw new Error(`Nothing is called ${label} in ${host.innerHTML}`);
    found.click();
  });
const type = (words: string) =>
  act(async () => {
    const field = find("Search emoji") as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockImplementation(() => (env.clock += 1000));
  await emojiMemory.forget();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

it("shows Site work first, finds by a word and says when there is nothing", async () => {
  const onEmoji = vi.fn();
  const onErase = vi.fn();
  await show(<EmojiDrawer onEmoji={onEmoji} onErase={onErase} />);
  // Nothing was used yet, so there is no kind Recent
  expect([...host.querySelectorAll('[role="tab"]')].map((tab) => tab.getAttribute("aria-label"))).toEqual([
    "Site work", "Smileys", "Hands and people", "Nature", "Food", "Travel and activities", "Objects", "Symbols",
  ]);
  await press("site worker");
  expect(onEmoji).toHaveBeenCalledWith("👷");
  await press("Delete last");
  expect(onErase).toHaveBeenCalledOnce();

  await type("crane");
  expect(host.textContent).toContain("Results");
  expect(host.querySelector('[role="tab"]')).toBeNull();
  await press("site crane");
  expect(onEmoji).toHaveBeenLastCalledWith("🏗️");
  await type("xyz");
  expect(host.textContent).toContain("Nothing found");
  await press("Clear search");
  expect(find("site worker")).not.toBeNull();
});

it("keeps the skin colour for all hands and people", async () => {
  const onEmoji = vi.fn();
  await show(<EmojiDrawer onEmoji={onEmoji} />);
  await type("thumbs up");
  await press("thumbs up");
  expect(onEmoji).toHaveBeenLastCalledWith("👍");
  await act(async () => void emojiMemory.chooseSkin("\u{1F3FD}"));
  await press("thumbs up, medium");
  expect(onEmoji).toHaveBeenLastCalledWith("👍🏽");
  expect(emojiMemory.read().recent).toEqual(["👍🏽", "👍"]);
});

const answer = (count: number, reacted: boolean) => ({
  messageId: "m",
  revision: 1,
  pinned: false,
  reactions: count ? [{ emoji: "👍", count, reacted }] : [],
});
const onDone = vi.fn();
const onMore = vi.fn();
const chat = { root: "/companies/c/conversations/r", message: { id: "m", revision: 1 }, onDone };
const reactions = <MessageReactions {...chat} onMore={onMore} />;

it("offers only reactions the server takes", async () => {
  env.request.mockResolvedValue(answer(0, false));
  await show(<MessageReactions {...chat} onMore={onMore} anyEmoji={false} />);
  const offered = [...host.querySelectorAll('[aria-label^="React with"]')].map((key) => key.textContent);
  expect(offered).toEqual(["👍", "👎", "❤️", "🎉", "✅", "👀", "❓"]);
  expect(find("More emoji")).toBeNull();

  await show(reactions);
  expect([...host.querySelectorAll('[aria-label^="React with"]')].map((key) => key.textContent)).toEqual(["👍", "❤️", "😂", "😮", "😢", "🙏"]);
  await press("More emoji");
  expect(onMore).toHaveBeenCalledOnce();
  const onClose = vi.fn();
  await show(<ReactionDrawer {...chat} onClose={onClose} />);
  const keys = [...host.querySelectorAll('[data-testid="emoji-drawer-react"] [role="button"]')]
    .map((key) => key.textContent ?? "")
    .filter((words) => words && !/[a-z]/i.test(words));
  expect(keys.length).toBeGreaterThan(20);
  expect(keys.every(isReactionEmoji)).toBe(true);
  await press("Close");
  expect(onClose).toHaveBeenCalledOnce();
});

it("is away at once, and comes back after a failure and says why", async () => {
  env.request.mockResolvedValue(answer(1, false));
  await show(reactions);

  let refuse: (error: Error) => void = () => {};
  env.request.mockImplementation((_path: string, method?: string) =>
    method === "POST"
      ? new Promise((_resolve, reject) => {
          refuse = reject;
        })
      : Promise.resolve(answer(1, false)),
  );
  await press("React with thumbs up");
  expect(env.request).toHaveBeenLastCalledWith(expect.stringContaining("/messages/m/reactions"), "POST", {
    emoji: "👍",
    active: true,
  });
  expect(find("React with heart")).toBeNull();
  expect(find("React with thumbs up")).toBeNull();
  await act(async () => refuse(new Error("You cannot react here. Ask the owner.")));
  expect(find("React with thumbs up")).not.toBeNull();
  expect(onDone).not.toHaveBeenCalled();
  expect(host.textContent).toContain("You cannot react here");
});

it("takes the own reaction away with the second tap", async () => {
  env.request.mockResolvedValue(answer(2, true));
  await show(reactions);
  env.request.mockImplementation(async (_path: string, method?: string) =>
    method === "POST" ? {} : answer(1, false),
  );
  await press("Take away your thumbs up");
  expect(env.request).toHaveBeenCalledWith(expect.stringContaining("/reactions"), "POST", { emoji: "👍", active: false });
  expect(onDone).toHaveBeenCalledOnce();
});

it("knows my own reaction before the server answered", async () => {
  env.request.mockReturnValue(new Promise(() => {}));
  await show(<MessageReactions {...chat} message={{ ...chat.message, reactions: [{ emoji: "🙏", count: 1, reacted: true }] }} onMore={onMore} />);
  await press("Take away your folded hands");
  expect(env.request).toHaveBeenLastCalledWith(expect.stringContaining("/reactions"), "POST", { emoji: "🙏", active: false });
});
