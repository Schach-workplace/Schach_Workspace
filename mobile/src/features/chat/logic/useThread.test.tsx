// @vitest-environment happy-dom
// M7-T01.6: one open thread.
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Message } from "../../shell/workspaceTypes";
import { useSourceGuard, type OpenChat, type SourceGuard } from "./useSourceGuard";
import { useThread, type ThreadAnswer } from "./useThread";

const env = vi.hoisted(() => ({ client: { generation: 1, request: vi.fn(), requestThread: vi.fn() } }));
vi.mock("../../../client", () => ({ client: env.client }));

const message = (id: string, sequence: number, over: Partial<Message> = {}): Message => ({
  id, conversationId: "chat", body: id, sequence, revision: 1, removed: false, senderId: "other",
  mediaIds: [], replyToId: id === "root" ? "" : "root", createdAt: "2026-10-10T12:00:00Z", ...over,
});
const first = message("root", 1);
const summary = (over: object = {}) => ({ rootId: "root", readSequence: 0, following: true, followState: "following", ...over });
const answer = (messages: Message[], over: Partial<ThreadAnswer> = {}): ThreadAnswer => ({ root: first, messages, ...over });
const gone = () => Object.assign(Error("Not found."), { status: 404 });

type Hook = ReturnType<typeof useThread>;
let hook: Hook;
let guard: SourceGuard;
let root: Root;
const onFailed = vi.fn();
const CHAT: OpenChat = { company: "c", conversation: "chat", userId: "me", foreground: true };
function Probe({ chat, tell }: { chat: OpenChat; tell: (t: Hook, g: SourceGuard) => void }) {
  const g = useSourceGuard(chat);
  const t = useThread({ guard: g, foreground: chat.foreground, onFailed });
  useEffect(() => void tell(t, g));
  return null;
}
const show = (over: Partial<OpenChat> = {}) =>
  act(async () =>
    root.render(
      <Probe
        chat={{ ...CHAT, ...over }}
        tell={(t, g) => {
          hook = t;
          guard = g;
        }}
      />,
    ),
  );
/** Does it and waits for the answers of the server. */
const and = (what: () => unknown) =>
  act(async () => {
    void what();
    await vi.advanceTimersByTimeAsync(0);
  });
const replies = () => hook.thread?.messages.map((m) => m.id);
const reads = () =>
  env.client.request.mock.calls.filter(([path]) => path.endsWith("/thread/read")).map(([, , body]) => body.sequence);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.client.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/anchor")) throw gone();
    return {};
  });
  env.client.requestThread.mockResolvedValue(answer([message("r2", 3), message("r1", 2)]));
  root = createRoot(document.createElement("div"));
  await show();
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

it("opens the thread of a reply with the oldest answer first", async () => {
  await and(() => hook.open(message("r1", 2)));
  expect(env.client.requestThread).toHaveBeenCalledWith("/companies/c/conversations/chat/messages/root/thread");
  expect(hook.thread?.root.id).toBe("root");
  expect(replies()).toEqual(["r1", "r2"]);
  expect(hook.sources.map((m) => m.id)).toEqual(["root", "r1", "r2"]);
  act(() => hook.close());
  expect(hook.thread).toBeNull();
  expect(hook.sources).toEqual([]);
});

it("opens nothing from a late answer after the person closed or opened something else", async () => {
  let late!: (value: ThreadAnswer) => void;
  env.client.requestThread.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)));
  await and(() => hook.open(first));
  act(() => hook.close());
  await and(() => late(answer([message("r1", 2)])));
  expect(hook.thread).toBeNull();
});

it("says why a thread is closed: removed, or not available", async () => {
  env.client.requestThread.mockRejectedValue(gone());
  await and(() => hook.open(first));
  expect([hook.thread, hook.closed]).toEqual([null, "unavailable"]);
  act(() => hook.dismissClosed());
  env.client.request.mockResolvedValue({ anchor: { messageId: "root", conversationId: "chat", sequence: 1, removed: true } });
  await and(() => hook.open(first));
  expect(hook.closed).toBe("removed");
  expect(onFailed).not.toHaveBeenCalled();
  env.client.requestThread.mockResolvedValue(answer([], { root: { ...first, removed: true } }));
  act(() => hook.dismissClosed());
  await and(() => hook.open(first));
  expect([hook.thread, hook.closed]).toEqual([null, "removed"]);
});

it("hands over any other failure", async () => {
  env.client.requestThread.mockRejectedValueOnce(Error("No answer"));
  await and(() => hook.open(first));
  expect(onFailed).toHaveBeenCalledWith(Error("No answer"));
  expect([hook.thread, hook.closed]).toEqual([null, null]);
});

it("reads the open thread again every 15 seconds, and closes it when it is lost", async () => {
  await and(() => hook.open(first));
  env.client.requestThread.mockResolvedValue(answer([message("r1", 2), message("r2", 3), message("r3", 4)]));
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect(replies()).toEqual(["r1", "r2", "r3"]);
  env.client.requestThread.mockRejectedValue(gone());
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect([hook.thread, hook.closed]).toEqual([null, "unavailable"]);
  env.client.requestThread.mockClear();
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  expect(env.client.requestThread).not.toHaveBeenCalled();
});

it("tells the server up to which answer the person has read, once", async () => {
  env.client.requestThread.mockResolvedValue(answer([message("r1", 2), message("r2", 3)], { thread: summary() }));
  await and(() => hook.open(first));
  expect(hook.summary).toMatchObject({ rootId: "root", following: true });
  expect(reads()).toEqual([3]);
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect(reads()).toEqual([3]);
});

it("loads older answers with the mark of the server", async () => {
  env.client.requestThread.mockResolvedValue(answer([message("r2", 3)], { cursor: "older key", hasMore: true }));
  await and(() => hook.open(first));
  env.client.requestThread.mockResolvedValue(answer([message("r1", 2)], { cursor: "end", hasMore: false }));
  await and(() => hook.loadOlder());
  expect(env.client.requestThread).toHaveBeenLastCalledWith(
    "/companies/c/conversations/chat/messages/root/thread?cursor=older%20key",
  );
  expect(replies()).toEqual(["r1", "r2"]);
  expect(hook.thread?.hasOlder).toBe(false);
  expect(hook.olderBusy).toBe(false);
});

it("closes the thread when the mark for older answers is refused", async () => {
  env.client.requestThread.mockResolvedValue(answer([message("r2", 3)], { cursor: "k", hasMore: true }));
  await and(() => hook.open(first));
  env.client.requestThread.mockRejectedValue(Object.assign(Error("Changed."), { status: 409 }));
  await and(() => hook.loadOlder());
  expect(hook.thread).toBeNull();
  expect(onFailed).toHaveBeenCalledOnce();
});

it("adds a new answer of the chat, and closes when a message inside changed", async () => {
  await and(() => hook.open(first));
  guard.engineRef.current = {
    messages: [first, message("r3", 4), message("x", 5, { replyToId: "other" })],
  } as unknown as SourceGuard["engineRef"]["current"];
  await and(() => hook.sourcesChanged([], true));
  expect(replies()).toEqual(["r1", "r2", "r3"]);
  await and(() => hook.sourcesChanged(["x"], false));
  expect(hook.thread).not.toBeNull();
  await and(() => hook.sourcesChanged(["r2"], false));
  expect(hook.thread).toBeNull();
});

it("closes at once when the first message changed, and says so only after the server confirmed it", async () => {
  await and(() => hook.open(first));
  let confirm!: (value: ThreadAnswer) => void;
  env.client.requestThread.mockImplementationOnce(() => new Promise((resolve) => (confirm = resolve)));
  await and(() => hook.sourcesChanged(["root"], false));
  expect([hook.thread, hook.closed]).toEqual([null, null]);
  await and(() => confirm(answer([], { root: { ...first, removed: true } })));
  expect(hook.closed).toBe("removed");
});

it("keeps nothing of a refused chat, and starts clean in another one", async () => {
  await and(() => hook.open(first));
  act(() => hook.setListOpen(true));
  act(() => hook.drop());
  expect(hook).toMatchObject({ thread: null, summary: null, closed: null, listOpen: false });
  act(() => hook.setListOpen(true));
  await show({ conversation: "other" });
  expect(hook.listOpen).toBe(false);
});
