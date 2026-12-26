// @vitest-environment happy-dom
// U-CHAT-02: loading and recovery of the messages of a chat.
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllDrafts, readDraft, writeDraft } from "../../../conversationDrafts";
import type { Message } from "../../shell/workspaceTypes";
import { watchChatStep } from "./ownChatSteps";
import { useConversationHistory, useHistoryEvents, type LoadedHistory } from "./useConversationHistory";
import { useSourceGuard, type OpenChat, type SourceGuard } from "./useSourceGuard";

const env = vi.hoisted(() => ({
  client: { endpoint: "https://fixture.test", generation: 1, request: vi.fn(), requestThread: vi.fn() },
}));
vi.mock("../../../client", () => ({ client: env.client }));

const row = (sequence: number, over: Partial<Message> = {}): Message => ({
  id: "m" + sequence, conversationId: "chat", body: "Message " + sequence, sequence, revision: 1, removed: false,
  senderId: "other", mediaIds: [], replyToId: "", createdAt: "2026-10-10T12:00:00Z", ...over,
});
const CHAT: OpenChat = { company: "c", conversation: "chat", userId: "me", foreground: true, policyEpoch: 1 };
const scope = { serverOrigin: "https://fixture.test", companyId: "c", userId: "me", conversationId: "chat" };
const position = { lookBack: vi.fn(), arrived: vi.fn(), reset: vi.fn() };
const onBoundary = vi.fn();
const events = { sourcesChanged: vi.fn(), applied: vi.fn(), roomClosed: vi.fn() };
const server = {
  epoch: 1,
  version: 1,
  permissions: undefined as object | undefined,
  rows: [] as Message[],
  older: [] as Message[],
  events: [] as { kind: string; messageId: string }[],
  resolved: [] as Message[],
  failures: { room: [] as unknown[], sync: [] as unknown[] },
};
let history: LoadedHistory;
let guard: SourceGuard;
let root: Root;

function Probe({ chat, tell }: { chat: OpenChat; tell: (h: LoadedHistory, g: SourceGuard) => void }) {
  const g = useSourceGuard(chat);
  const h = useConversationHistory({ chat, guard: g, position, onBoundary });
  useHistoryEvents(h, events);
  useEffect(() => void tell(h, g));
  return null;
}
const show = (over: Partial<OpenChat> = {}) =>
  act(async () =>
    root.render(
      <Probe
        chat={{ ...CHAT, ...over }}
        tell={(h, g) => {
          history = h;
          guard = g;
        }}
      />,
    ),
  );
const reload = async () => {
  await act(async () => {
    history.reload();
    await vi.advanceTimersByTimeAsync(1);
  });
  // The one new snapshot after a refused position.
  await act(async () => vi.advanceTimersByTimeAsync(1));
};
const ids = () => history.messages.map((m) => m.id);
const asked = (part: string) => env.client.request.mock.calls.filter(([path]) => String(path).includes(part)).length;
const refused = (reason: string) =>
  Object.assign(Error("Replay position is no longer valid."), { status: 409, code: "refetch_required", reason });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(server, {
    epoch: 1, version: 1, permissions: undefined, rows: [row(9), row(10)], older: [row(7), row(8)], events: [], resolved: [],
    failures: { room: [], sync: [] },
  });
  env.client.request.mockImplementation(async (path: string) => {
    if (path.includes("/calls"))
      return { calls: [{ id: "call", kind: "audio", state: "ended", createdBy: "me", createdAt: "2026-10-10T12:00:00Z" }] };
    if (path.includes("/sync")) {
      if (server.failures.sync.length) throw server.failures.sync.shift();
      return { events: server.events, messages: server.resolved, cursor: "events", hasMore: false };
    }
    if (path.includes("/messages?cursor=")) return { messages: server.older, cursor: "end", hasMore: false };
    if (path.endsWith("/messages"))
      return { messages: server.rows, cursor: "older", eventsCursor: "events", hasMore: server.older.length > 0 };
    if (server.failures.room.length) throw server.failures.room.shift();
    return {
      conversation: { id: path.split("/").at(-1), title: "Site", kind: "group", public: false, archived: false, version: server.version, forwarding: "deny" },
      members: [{ userId: "me", role: "member", epoch: server.epoch }],
      ...(server.permissions && { permissions: server.permissions }),
    };
  });
  root = createRoot(document.createElement("div"));
  await show();
});
afterEach(() => {
  act(() => root.unmount());
  clearAllDrafts();
  vi.useRealTimers();
});

it("loads the chat with its people, rights and calls", async () => {
  server.permissions = { post: false };
  await reload();
  expect(ids()).toEqual(["m9", "m10"]);
  expect(history.conversation).toMatchObject({ id: "chat", permissions: { post: false } });
  expect(history.mine).toMatchObject({ userId: "me", role: "member" });
  expect(history.calls).toHaveLength(1);
  expect(history.hasMore).toBe(true);
  expect(events.applied).toHaveBeenCalledWith(10);
  expect(position.arrived).toHaveBeenLastCalledWith(10, false);
});

it("tells the list when the newest message is my own", async () => {
  server.rows = [...server.rows.slice(0, -1), { ...server.rows.at(-1)!, senderId: "me" }];
  await reload();
  expect(position.arrived).toHaveBeenLastCalledWith(10, true);
});

it("adds older pages and new messages without doubles", async () => {
  await reload();
  await act(async () => history.older());
  expect(position.lookBack).toHaveBeenCalledOnce();
  expect(ids()).toEqual(["m7", "m8", "m9", "m10"]);
  expect(history.hasMore).toBe(false);
  server.events = [{ kind: "message_created", messageId: "m11" }, { kind: "message_edited", messageId: "m10" }];
  server.resolved = [row(11), row(10, { revision: 2, body: "Edited" })];
  await reload();
  expect(ids()).toEqual(["m7", "m8", "m9", "m10", "m11"]);
  expect(history.messages.at(-2)?.body).toBe("Edited");
  expect(events.sourcesChanged).toHaveBeenCalledWith(["m11", "m10"], new Set(["m11"]));
  // Only the changes were read, not the whole page again.
  expect(asked("/messages")).toBe(2);
});

it("shares one read between several callers", async () => {
  await act(async () => {
    history.reload();
    history.reload();
    await history.load();
  });
  expect(asked("/calls")).toBe(1);
});

it("throws away the late answer of another chat", async () => {
  let answer!: (value: unknown) => void;
  env.client.request.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  await act(async () => history.reload());
  await show({ conversation: "other" });
  await act(async () => answer({ conversation: { id: "chat", version: 1 }, members: [{ userId: "me", role: "owner", epoch: 1 }] }));
  expect(history.conversation).toBeNull();
  expect(ids()).toEqual([]);
});

it("loads again after an outdated position and keeps the draft", async () => {
  await reload();
  writeDraft(scope, { body: "keep me" });
  server.rows = [row(10), row(11)];
  // The first one is answered inside the history, the second one reaches the page.
  server.failures.sync = [refused("cursor_invalid"), refused("cursor_invalid")];
  await reload();
  expect(ids()).toEqual(["m10", "m11"]);
  expect(history.error).toBe("");
  expect(readDraft(scope).body).toBe("keep me");
  expect(onBoundary).not.toHaveBeenCalled();
});

// Found on the emulator (26 December 2026): "Moderator" was chosen, and the page of the chat's people closed
it("keeps the page and the typed text after a change that this person made", async () => {
  await reload();
  writeDraft(scope, { body: "keep me" });
  await watchChatStep("/companies/c/conversations/chat:me", 1, Promise.resolve());
  server.version = 2;
  server.rows = [row(10), row(11)];
  await reload();
  expect(onBoundary).not.toHaveBeenCalled();
  expect(readDraft(scope).body).toBe("keep me");
  expect(ids()).toEqual(["m10", "m11"]);
  // The next change is not from this person
  server.version = 3;
  await reload();
  expect(onBoundary).toHaveBeenCalledOnce();
  expect(readDraft(scope).body).toBe("");
});

it("starts again when the own rights changed, whoever changed the chat", async () => {
  await reload();
  await watchChatStep("/companies/c/conversations/chat:me", 1, Promise.resolve());
  Object.assign(server, { version: 2, epoch: 2 });
  await reload();
  expect(onBoundary).toHaveBeenCalledOnce();
});

it("clears the chat when the access changed, loads it once more, and does not loop", async () => {
  await reload();
  writeDraft(scope, { body: "old access" });
  server.failures.sync = [refused("membership_changed")];
  await reload();
  expect(onBoundary).toHaveBeenCalledOnce();
  expect(readDraft(scope).body).toBe("");
  expect(ids()).toEqual(["m9", "m10"]);
  server.failures.sync = [refused("policy_changed"), refused("policy_changed"), refused("policy_changed")];
  await reload();
  expect(server.failures.sync).toHaveLength(1);
  expect(history.error).toContain("no longer valid");
});

it("clears the chat when the own role or access number is new", async () => {
  await reload();
  writeDraft(scope, { body: "old access" });
  server.epoch = 2;
  await reload();
  expect(onBoundary).toHaveBeenCalledOnce();
  expect(history.conversation).toBeNull();
  expect(ids()).toEqual([]);
  expect(readDraft(scope).body).toBe("");
});

it.each([403, 404])("shows nothing of a chat that is refused with %i", async (status) => {
  await reload();
  writeDraft(scope, { body: "Unsent secret" });
  server.failures.room = [Object.assign(Error("Refused."), { status })];
  await reload();
  expect(history).toMatchObject({ conversation: null, messages: [], members: [], calls: [], hasMore: false });
  expect(history.error).toBe("This is not available any more.");
  expect(readDraft(scope).body).toBe("");
  expect(events.roomClosed).toHaveBeenCalled();
  expect(position.reset).toHaveBeenCalled();
});

it("keeps messages and draft when the server fails, or refuses only one thread", async () => {
  await reload();
  writeDraft(scope, { body: "Unsent text" });
  server.failures.room = [Object.assign(Error("Company server is unavailable."), { status: 503 })];
  await reload();
  expect(history.error).toBe("Company server is unavailable.");
  await act(async () => history.sourceFailed(Object.assign(Error("No access to this thread."), { status: 403 })));
  expect(history.error).toBe("No access to this thread.");
  expect(ids()).toEqual(["m9", "m10"]);
  expect(readDraft(scope).body).toBe("Unsent text");
  expect(events.roomClosed).not.toHaveBeenCalled();
  await reload();
  expect(history.error).toBe("");
});

it("brings back the message that the draft answers", async () => {
  writeDraft(scope, { replyToId: "m9" });
  await reload();
  expect(guard.picked.reply?.id).toBe("m9");
});

it("knows if a sheet was opened with the rights of now", async () => {
  await reload();
  expect(history.isStill(1, "member", 1)).toBe(true);
  expect(history.isStill(1, "owner", 1)).toBe(false);
  expect(history.isStill(2, "member", 1)).toBe(false);
  act(() => history.leave());
  expect(history.isStill(1, "member", 1)).toBe(false);
});

it("starts from what it had when the chat is opened again", async () => {
  await reload();
  await act(async () => root.render(null));
  env.client.request.mockClear();
  await show();
  await reload();
  expect(ids()).toEqual(["m9", "m10"]);
  expect(asked("/messages")).toBe(0);
});
