// @vitest-environment happy-dom
// M9-T12.3, M9-T12.4: two chats that nobody can mix up, guests with their mark, copy and remove.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GroupChatReturn } from "./GroupChatReturn";
import { MeetingChatScreen, type MeetingChatScreenProps } from "./MeetingChatScreen";
import { useMeetingLive } from "./useMeetingLive";

const env = vi.hoisted(() => ({ request: vi.fn(), say: vi.fn(), copy: vi.fn() }));
vi.mock("../../../client", () => {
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
vi.mock("../../../realtime", () => ({ acquireRealtime: () => null }));
vi.mock("../../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../../chat/logic/useComposer", () => ({ COMPOSER_MAX_LENGTH: 20_000 }));
vi.mock("../../../ui/copyText", () => ({ copyText: env.copy }));
vi.mock("../../../ui/Message", () => ({
  useMessage: () => env.say, useMessageSpace: () => {}, MessageLayer: () => null,
}));
vi.mock("../../../ui/icons", () => {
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
    // Everything is drawn, in the order of the data
    FlatList: ({ data, renderItem, ListHeaderComponent, ListEmptyComponent }: {
      data: { id: string }[];
      renderItem: (row: { item: { id: string }; index: number }) => ReactNode;
      ListHeaderComponent?: ReactNode;
      ListEmptyComponent?: ReactNode;
    }) =>
      createElement(
        "main", {}, ListHeaderComponent,
        data.length
          ? data.map((item, index) => createElement("article", { key: item.id }, renderItem({ item, index })))
          : ListEmptyComponent,
      ),
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const guest = {
  id: "l1", seq: 1, authorKind: "guest", authorName: "Sam", mine: false, body: "Hello", createdAt: "2026-12-24T09:59:00Z",
};
const view = (more: Record<string, unknown> = {}) => ({
  occurrenceId: "o", state: "live", live: true, admitted: true, canHost: true, me: { kind: "member", key: "m:me" },
  chat: [guest], chatCursor: 1, chatMore: false, hands: [], polls: [], reactions: [], reactionCursor: 0,
  retentionDays: 365, pollAfterMs: 60_000, ...more,
});

let root: Root;
let host: HTMLElement;
function Page(props: Partial<MeetingChatScreenProps>) {
  const live = useMeetingLive({ company: "c", meetingId: "m", occurrenceId: "o", reading: true });
  return <MeetingChatScreen live={live} title="Drawings review" onBack={() => {}} {...props} />;
}
const show = (props: Partial<MeetingChatScreenProps> = {}) =>
  act(async () => {
    root.render(<Page {...props} />);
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
const write = (label: string, words: string) =>
  act(async () => {
    const field = all(label).at(-1) as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST");

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T10:00:00Z") });
  vi.resetAllMocks();
  env.copy.mockResolvedValue(true);
  env.request.mockImplementation(async (_path: string, method?: string) => (method === "POST" ? {} : view()));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("says who reads this chat and marks a guest", async () => {
  await show();
  expect(host.textContent).toContain("Everyone in the meeting can read this, also guests.");
  expect(host.textContent).toContain("Messages are kept for 365 days.");
  expect(all("Sam, Guest: Hello")).toHaveLength(1);
});

it("sends to the meeting, never to the group", async () => {
  await show({ onGroupChat: () => {} });
  env.request.mockImplementation(async (_path: string, method?: string) =>
    method === "POST"
      ? { message: { ...guest, id: "l2", seq: 2, authorKind: "member", mine: true, body: "Welcome" } }
      : view());
  await write("Message to everyone in the meeting", "Welcome");
  await press("Send");
  expect(posts()).toEqual([
    ["/companies/c/meetings/m/occurrences/o/chat", "POST", { clientMessageId: expect.any(String), body: "Welcome" }],
  ]);
  expect(all("You: Welcome")).toHaveLength(1);
});

it("opens the group chat only when this person is in the group", async () => {
  await show();
  expect(all("Group chat")).toHaveLength(0);
  const onGroupChat = vi.fn();
  await show({ onGroupChat });
  await press("Group chat");
  expect(onGroupChat).toHaveBeenCalledOnce();
});

it("warns in the group chat that guests do not see it, and brings the person back", async () => {
  const onReturn = vi.fn();
  await act(async () => root.render(<GroupChatReturn of="meeting" title="Drawings review" onReturn={onReturn} />));
  expect(host.textContent).toContain("You are still in this meeting");
  expect(host.textContent).toContain("Guests of the meeting do not see it.");
  await press("Return");
  expect(onReturn).toHaveBeenCalledOnce();
  await act(async () => root.render(<GroupChatReturn of="call" title="Call with Aditi" onReturn={onReturn} />));
  expect(host.textContent).toContain("You are still in this call");
  expect(host.textContent).not.toContain("Guests");
});

it("copies a message, and asks before the host removes it for everyone", async () => {
  await show();
  await press("Sam, Guest: Hello");
  await press("Copy");
  expect(env.copy).toHaveBeenCalledWith("Hello", "Message", env.say);
  await press("Sam, Guest: Hello");
  await press("Remove for everyone");
  expect(posts()).toEqual([]);
  expect(host.textContent).toContain("Remove this message?");
  await press("Remove for everyone");
  expect(posts()[0][0]).toBe("/companies/c/meetings/m/occurrences/o/chat/l1/remove");
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ title: "Message removed" }));
});

it("offers a participant no Remove", async () => {
  env.request.mockResolvedValue(view({ canHost: false }));
  await show();
  await press("Sam, Guest: Hello");
  expect(all("Copy")).toHaveLength(1);
  expect(all("Remove for everyone")).toHaveLength(0);
});

it("can only be read after the meeting", async () => {
  env.request.mockResolvedValue(view({ state: "ended", live: false, admitted: false, canHost: false, pollAfterMs: 0 }));
  await show();
  expect(host.textContent).toContain("The meeting is over. You can read the chat.");
  expect(all("Send")).toHaveLength(0);
});

it("says when it did not open, and tries again", async () => {
  env.request.mockRejectedValue(new Error("No connection"));
  await show();
  expect(host.textContent).toContain("The chat did not open");
  env.request.mockResolvedValue(view({ chat: [], chatCursor: 0 }));
  await press("Try again");
  expect(host.textContent).toContain("No messages yet");
});
