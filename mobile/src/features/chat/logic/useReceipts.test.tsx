// @vitest-environment happy-dom
// M7-T01.5, with the part of U-CHAT-04 about reading: a message counts as read only when the newest one is
// on the screen.
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { FlatList } from "react-native";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { messageReceipt } from "../../../../../shared/communication/receipts";
import type { Conversation, Message } from "../../shell/workspaceTypes";
import type { ConversationMember } from "./conversationRights";
import { useReadPosition, useReceipts, type ListEntry } from "./useReceipts";
import type { OpenChat } from "./useSourceGuard";

const env = vi.hoisted(() => ({ client: { request: vi.fn(), requestReceipt: vi.fn() }, badge: vi.fn() }));
vi.mock("../../../client", () => ({ client: env.client }));
vi.mock("../../../notifications", () => ({ notificationsChanged: env.badge }));

const row = (sequence: number, senderId = "other"): Message => ({
  id: "m" + sequence, conversationId: "chat", body: "Message", sequence, revision: 1, removed: false,
  senderId, mediaIds: [], replyToId: "", createdAt: "2026-10-10T12:00:00Z",
});
const room: Conversation = {
  id: "chat", title: "Dev", kind: "dm", public: false, archived: false, version: 1, forwarding: "deny",
};
const CHAT: OpenChat = { company: "c", conversation: "chat", userId: "me", foreground: true, policyEpoch: 1 };
const scrollToOffset = vi.fn();
const scrollToIndex = vi.fn();
const history = {
  conversation: room as Conversation | null,
  members: [] as ConversationMember[],
  mine: undefined as ConversationMember | undefined,
  messages: [] as Message[],
  hasMore: false,
  olderBusy: false,
  accessKey: "key",
  reload: vi.fn(),
  failed: vi.fn(),
  older: vi.fn(async () => {}),
  olderFailed: vi.fn(),
};
type Position = ReturnType<typeof useReadPosition<ListEntry>>;
type Receipts = ReturnType<typeof useReceipts<ListEntry>>;
let position: Position;
let receipts: Receipts;
let root: Root;
interface Props {
  chat: OpenChat;
  device: string;
  target?: string;
  tell: (p: Position, r: Receipts) => void;
}
function Probe({ chat, device, target, tell }: Props) {
  const p = useReadPosition<ListEntry>(chat, target);
  const r = useReceipts<ListEntry>({
    chat, device, isAlive: () => true, history: { ...history }, position: p, hasEntries: history.messages.length > 0,
  });
  useEffect(() => void tell(p, r));
  return null;
}
const show = (over: Partial<OpenChat> = {}, device = "", target?: string) =>
  act(async () =>
    root.render(
      <Probe
        chat={{ ...CHAT, ...over }}
        device={device}
        target={target}
        tell={(p, r) => {
          position = p;
          receipts = r;
          p.listRef.current = { scrollToOffset, scrollToIndex } as unknown as FlatList<ListEntry>;
        }}
      />,
    ),
  );
const reads = () => env.client.request.mock.calls.map(([, , body]) => (body as { sequence: number }).sequence);
const seenByReads = () => env.client.requestReceipt.mock.calls.filter(([path]) => path.endsWith("/chat/receipts")).length;
/** Does it and waits for the answer of the server. */
const and = (what: () => void) =>
  act(async () => {
    what();
    await vi.advanceTimersByTimeAsync(0);
  });
const scroll = (y: number) => and(() => receipts.list.onScroll({ nativeEvent: { contentOffset: { y } } }));
const see = (...entries: ListEntry[]) =>
  and(() => receipts.list.onViewableItemsChanged({ viewableItems: entries.map((item) => ({ item })) }));
const layOut = () =>
  act(async () => {
    receipts.list.onLayout({ nativeEvent: { layout: { height: 400 } } });
    receipts.list.onContentSizeChange(320, 2000);
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(history, {
    conversation: room, members: [], mine: undefined, messages: [row(1), row(2)], hasMore: false, olderBusy: false,
    accessKey: "key",
  });
  env.client.request.mockResolvedValue({});
  env.client.requestReceipt.mockResolvedValue({ available: true, members: [{ userId: "dev", read: 1, delivered: 1 }] });
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

it("sends the read position only when the newest message is on the screen", async () => {
  await show();
  await scroll(900);
  await see(row(1));
  expect(reads()).toEqual([]);
  await scroll(0);
  expect(reads()).toEqual([1]);
  await see(row(2), { id: "call" });
  expect(reads()).toEqual([1, 2]);
  // The same position is not sent again.
  await scroll(10);
  expect(reads()).toEqual([1, 2]);
  expect(env.client.request).toHaveBeenLastCalledWith("/companies/c/conversations/chat/read", "POST", { sequence: 2 });
  expect(env.badge).toHaveBeenCalledTimes(2);
});

it("sends nothing in the background, and nothing that is read already", async () => {
  await show({ foreground: false });
  await see(row(2));
  await scroll(0);
  expect(reads()).toEqual([]);
  history.mine = { userId: "me", role: "member", epoch: 1, readSequence: 2 };
  await show();
  await see(row(2));
  await scroll(0);
  expect(reads()).toEqual([]);
});

it("marks what came during a short absence as read on the return, not before", async () => {
  await show();
  await show({ onScreen: false });
  await see(row(2));
  await scroll(0);
  expect(reads()).toEqual([]);
  await show({ onScreen: true });
  expect(reads()).toEqual([2]);
});

it("tries again after a failure, and asks for the chat when the mark is refused", async () => {
  await show();
  env.client.request.mockRejectedValueOnce(Object.assign(Error("Refused."), { status: 403 }));
  await see(row(2));
  await scroll(0);
  expect(history.reload).toHaveBeenCalledOnce();
  expect(history.failed).not.toHaveBeenCalled();
  env.client.request.mockRejectedValueOnce(Error("No answer"));
  await scroll(0);
  expect(history.failed).toHaveBeenCalledOnce();
  await scroll(0);
  expect(reads()).toEqual([2, 2, 2]);
});

it("opens at the newest message and stays there until the reader scrolls up", async () => {
  await show();
  await layOut();
  expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
  scrollToOffset.mockClear();
  await act(async () => receipts.list.onScrollBeginDrag());
  await scroll(350);
  await layOut();
  expect(scrollToOffset).not.toHaveBeenCalled();
});

it("does not jump to the end when a link opened one message", async () => {
  await show({}, "", "m1");
  await layOut();
  expect(scrollToOffset).not.toHaveBeenCalled();
});

it("counts new messages while the reader looks at older ones", async () => {
  await show();
  act(() => position.arrived(2));
  expect(position.newCount).toBe(0);
  await act(async () => receipts.list.onScrollBeginDrag());
  await scroll(500);
  act(() => {
    position.arrived(4);
    position.arrived(5);
  });
  expect(position.newCount).toBe(3);
  await layOut();
  await act(async () => receipts.showNewest());
  expect(position.newCount).toBe(0);
  expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
});

it("goes to my own new message, also when I read older ones", async () => {
  await show();
  act(() => position.arrived(2));
  await layOut();
  await act(async () => receipts.list.onScrollBeginDrag());
  await scroll(500);
  act(() => position.arrived(3)); // from somebody else: stays here
  expect(position.newCount).toBe(1);
  scrollToOffset.mockClear();
  await act(async () => position.arrived(4, true));
  expect(position.newCount).toBe(0);
  await layOut();
  expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
});

it("stays with a message from a link when the first read ends with my own message", async () => {
  await show({}, "", "m1");
  act(() => position.arrived(4, true));
  await layOut();
  expect(scrollToOffset).not.toHaveBeenCalled();
});

it("asks for older messages once for each oldest message, and only while scrolling up", async () => {
  history.hasMore = true;
  await show();
  await act(async () => receipts.list.onEndReached());
  expect(history.older).not.toHaveBeenCalled();
  await act(async () => receipts.list.onScrollBeginDrag());
  await scroll(250);
  await act(async () => {
    receipts.list.onEndReached();
    receipts.list.onEndReached();
  });
  expect(history.older).toHaveBeenCalledOnce();
});

it("goes near a line that is not measured yet, and to it only if nothing else was opened", async () => {
  await show();
  act(() => position.showLater({ index: 5, averageItemLength: 40 }, () => true));
  expect(scrollToOffset).toHaveBeenCalledWith({ offset: 200, animated: false });
  await act(async () => vi.advanceTimersByTimeAsync(200));
  expect(scrollToIndex).toHaveBeenCalledWith({ index: 5, viewPosition: 0.5 });
  act(() => position.showLater({ index: 6, averageItemLength: 40 }, () => false));
  await act(async () => vi.advanceTimersByTimeAsync(200));
  expect(scrollToIndex).toHaveBeenCalledOnce();
});

it("tells the server what this phone has received, but only a registered phone", async () => {
  await show();
  receipts.applied(2);
  await act(async () => vi.advanceTimersByTimeAsync(1100));
  const sent = () => env.client.requestReceipt.mock.calls.filter(([, method]) => method === "POST");
  expect(sent()).toEqual([]);
  await show({}, "phone-1");
  receipts.applied(3);
  await act(async () => vi.advanceTimersByTimeAsync(1100));
  expect(sent()).toEqual([
    ["/companies/c/connect/v2/receipts", "POST", { deviceId: "phone-1", conversationId: "chat", applied: 3 }],
  ]);
});

it("reads who has seen the own messages, and again when it changed", async () => {
  history.messages = [row(1, "me")];
  await show();
  expect(receipts.receiptView).toMatchObject({ available: true, members: [{ userId: "dev", read: 1 }] });
  expect(receipts.lastOwnSequence).toBe(1);
  await act(async () => receipts.refresh());
  expect(seenByReads()).toBe(2);
  act(() => receipts.forget());
  expect(receipts.receiptView).toBeNull();
});

it("hides who has seen what after the access changed, until the server says it again", async () => {
  history.messages = [row(1, "me")];
  await show();
  expect(receipts.receiptView).not.toBeNull();
  let answer!: (view: object) => void;
  env.client.requestReceipt.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  history.accessKey = "newer key";
  await show();
  expect(receipts.receiptView).toBeNull();
  await act(async () => answer({ available: true, members: [{ userId: "dev", read: 0, delivered: 1 }] }));
  expect(receipts.receiptView).toMatchObject({ members: [{ userId: "dev", read: 0 }] });
  // Blocked meanwhile: the old state does not stay
  history.conversation = { ...room, postingBlocked: true };
  await show();
  expect(receipts.receiptView).toBeNull();
});

it("shows no state when the server says that nobody may see it", async () => {
  history.messages = [row(1, "me")];
  env.client.requestReceipt.mockResolvedValue({ available: false, reason: "opted_out", members: [] });
  await show();
  expect(seenByReads()).toBe(1);
  expect(messageReceipt(receipts.receiptView, 1)).toBeNull();
});

it("never asks in a channel, a public or a blocked chat, or without own messages", async () => {
  await show();
  history.messages = [row(1, "me")];
  for (const over of [{ kind: "channel" }, { public: true }, { postingBlocked: true }]) {
    history.conversation = { ...room, ...over };
    await show();
    expect(receipts.receiptView).toBeNull();
  }
  expect(seenByReads()).toBe(0);
});
