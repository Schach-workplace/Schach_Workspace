// @vitest-environment happy-dom
// M7-T01.6: the way to one message.
import { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Message } from "../../shell/workspaceTypes";
import { useMessageJump } from "./useMessageJump";
import { useSourceGuard, type OpenChat } from "./useSourceGuard";

const env = vi.hoisted(() => ({ client: { generation: 1, request: vi.fn() } }));
vi.mock("../../../client", () => ({ client: env.client }));

const row = (sequence: number): Message => ({
  id: "m" + sequence, conversationId: "chat", body: "Message", sequence, revision: 1, removed: false,
  senderId: "other", mediaIds: [], replyToId: "", createdAt: "2026-10-10T12:00:00Z",
});
const CHAT: OpenChat = { company: "c", conversation: "chat", userId: "me", foreground: true };
const position = { show: vi.fn(), showLater: vi.fn() };
const thread = { read: vi.fn(), adopt: vi.fn() };
const sourceFailed = vi.fn();
/** The older pages of the server, newest page first. */
let pages: Message[][] = [];
type Hook = ReturnType<typeof useMessageJump>;
let hook: Hook;
let root: Root;

function Probe({ chat, target, loaded, tell }: { chat: OpenChat; target?: string; loaded: Message[]; tell: (h: Hook) => void }) {
  const guard = useSourceGuard(chat);
  const [messages, setMessages] = useState(loaded);
  const [left, setLeft] = useState(pages);
  const [olderBusy, setOlderBusy] = useState(false);
  const value = useMessageJump({
    guard,
    selected: chat.conversation,
    target,
    indexOf: (id) => messages.findIndex((m) => m.id === id),
    history: {
      conversation: { id: chat.conversation },
      messages,
      hasMore: left.length > 0,
      olderBusy,
      sourceFailed,
      async older() {
        setOlderBusy(true);
        await Promise.resolve();
        setMessages([...left[0], ...messages]);
        setLeft(left.slice(1));
        setOlderBusy(false);
      },
    },
    position,
    thread,
  });
  useEffect(() => void tell(value));
  return null;
}
const show = (target?: string, over: Partial<OpenChat> = {}) =>
  act(async () =>
    root.render(<Probe chat={{ ...CHAT, ...over }} target={target} loaded={[row(9), row(10)]} tell={(h) => (hook = h)} />),
  );
/** Does it and waits until nothing more happens. */
const and = async (what: () => void) => {
  await act(async () => {
    what();
    await vi.advanceTimersByTimeAsync(0);
  });
  for (let i = 0; i < 4; i++) await act(async () => vi.advanceTimersByTimeAsync(0));
};
const anchor = (sequence: number, conversationId = "chat") => ({
  anchor: { messageId: "m" + sequence, conversationId, sequence, removed: false },
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  pages = [];
  thread.read.mockResolvedValue({ root: row(5), messages: [] });
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

it("shows a loaded message at once, without a question to the server", async () => {
  await show();
  await and(() => hook.start("m9"));
  expect(position.show).toHaveBeenCalledWith(0);
  expect(env.client.request).not.toHaveBeenCalled();
});

it("loads older pages until the message is there", async () => {
  pages = [[row(7), row(8)], [row(5), row(6)], [row(4)]];
  await show();
  env.client.request.mockResolvedValue(anchor(5));
  await and(() => hook.start("m5"));
  expect(env.client.request).toHaveBeenCalledWith("/companies/c/conversations/chat/messages/m5/anchor");
  expect(position.show).toHaveBeenCalledOnce();
  expect(position.show).toHaveBeenCalledWith(0);
  expect([hook.searching, hook.notice]).toEqual([false, ""]);
});

it("says plainly when the message is not available", async () => {
  await show();
  for (const answer of [
    () => Promise.reject(Object.assign(Error("Not found."), { status: 404 })),
    () => Promise.resolve(anchor(5, "other")),
    // In this chat, but outside of what this person can load.
    () => Promise.resolve(anchor(5)),
  ]) {
    env.client.request.mockImplementationOnce(answer);
    await and(() => hook.start("m5"));
    expect(hook.notice).toContain("This message is not available.");
    expect(hook.searching).toBe(false);
    act(() => hook.dismissNotice());
    expect(hook.notice).toBe("");
  }
  expect(position.show).not.toHaveBeenCalled();
});

it("stops when a page brings nothing older", async () => {
  pages = [[], [row(5)]];
  await show();
  env.client.request.mockResolvedValue(anchor(5));
  await and(() => hook.start("m5"));
  expect(hook.notice).toContain("This message is not available.");
  expect(position.show).not.toHaveBeenCalled();
});

it("opens nothing from a late answer after the chat was refused", async () => {
  pages = [[row(5)]];
  await show();
  let late!: (value: unknown) => void;
  env.client.request.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)));
  await and(() => hook.start("m5"));
  act(() => hook.drop());
  await and(() => late(anchor(5)));
  expect([hook.searching, hook.notice]).toEqual([false, ""]);
  expect(position.show).not.toHaveBeenCalled();
});

it("opens the message of a link: in the list, or as a thread when it is not loaded", async () => {
  await show("m10");
  expect(position.show).toHaveBeenCalledWith(1);
  expect(thread.read).not.toHaveBeenCalled();
  await show("m5");
  await and(() => {});
  expect(thread.read).toHaveBeenCalledWith("m5");
  expect(thread.adopt).toHaveBeenCalledWith({ root: row(5), messages: [] });
});

it("hands over the failure of a link", async () => {
  thread.read.mockRejectedValue(Error("No access"));
  await show("m5");
  await and(() => {});
  expect(sourceFailed).toHaveBeenCalledWith(Error("No access"));
  expect(thread.adopt).not.toHaveBeenCalled();
});

it("tries once more for a line that the list has not measured, unless another message was opened", async () => {
  await show();
  hook.onScrollToIndexFailed({ index: 3, averageItemLength: 40 });
  const [info, valid] = position.showLater.mock.calls[0];
  expect(info).toEqual({ index: 3, averageItemLength: 40 });
  expect(valid()).toBe(true);
  await show("m9");
  expect(valid()).toBe(false);
});

it("starts clean in another chat", async () => {
  await show();
  env.client.request.mockRejectedValueOnce(Error("No answer"));
  await and(() => hook.start("m5"));
  expect(hook.notice).not.toBe("");
  await show(undefined, { conversation: "other" });
  expect(hook.notice).toBe("");
});
