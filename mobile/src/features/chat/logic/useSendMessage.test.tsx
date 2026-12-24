// @vitest-environment happy-dom
// U-CHAT-04: a second try is the same message. (When a message counts as read: useReceipts.test.tsx.)
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { scheduledStore, type ScheduledMessage } from "../../../../../shared/communication/scheduling";
import { clearAllDrafts, readDraft, type SendInput } from "../../../conversationDrafts";
import type { Message } from "../../shell/workspaceTypes";
import { useSendMessage } from "./useSendMessage";
import { useSourceGuard, type OpenChat, type SourceGuard } from "./useSourceGuard";

const env = vi.hoisted(() => ({ client: { generation: 1, request: vi.fn() } }));
vi.mock("../../../client", () => ({ client: env.client }));

const row = (id: string, over: Partial<Message> = {}): Message => ({
  id, conversationId: "chat", body: id, sequence: 1, revision: 1, removed: false, senderId: "me",
  mediaIds: [], replyToId: "", createdAt: "2026-10-10T12:00:00Z", ...over,
});
const input: SendInput = Object.freeze({ clientMessageId: "key-1", body: "Hello", replyToId: "" });
const CHAT: OpenChat = { company: "c", conversation: "chat", userId: "me", foreground: true };
const draftScope = { serverOrigin: "s", companyId: "c", userId: "me", conversationId: "chat" };
const KEY = scheduledStore.key("c", "me");
const history = { draftScope, messages: [] as Message[], load: vi.fn(), failed: vi.fn(), sourceFailed: vi.fn() };
const thread = {
  thread: null as { root: Message; messages: Message[]; olderCursor: string; hasOlder: boolean } | null,
  read: vi.fn(),
  adopt: vi.fn(),
};
const merge = vi.fn(async () => {});
type Hook = ReturnType<typeof useSendMessage>;
let hook: Hook;
let guard: SourceGuard;
let root: Root;
function Probe({ chat, tell }: { chat: OpenChat; tell: (h: Hook, g: SourceGuard) => void }) {
  const g = useSourceGuard(chat);
  const h = useSendMessage({ chat, guard: g, history: { ...history }, thread: { ...thread }, scheduleKey: KEY });
  useEffect(() => void tell(h, g));
  return null;
}
const show = (over: Partial<OpenChat> = {}) =>
  act(async () =>
    root.render(
      <Probe
        chat={{ ...CHAT, ...over }}
        tell={(h, g) => {
          hook = h;
          guard = g;
        }}
      />,
    ),
  );
const posts = () => env.client.request.mock.calls.filter(([, method]) => method === "POST");
const planned = (over: Partial<ScheduledMessage> = {}): ScheduledMessage => ({
  id: "plan", conversationId: "chat", clientMessageId: "key-1", body: "Hello", mentionIds: [], mentionAll: false,
  replyToId: "", sendAt: "2027-01-01T08:00:00Z", timeZone: "Asia/Kolkata", localTime: "2027-01-01T13:30",
  status: "scheduled", version: 1, createdAt: "", updatedAt: "", ...over,
});

beforeEach(async () => {
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  history.messages = [];
  history.load.mockResolvedValue(undefined);
  thread.thread = null;
  thread.read.mockResolvedValue({ root: row("first"), messages: [row("sent")] });
  env.client.request.mockResolvedValue({ message: row("sent") });
  root = createRoot(document.createElement("div"));
  await show();
  guard.engineRef.current = { merge } as unknown as SourceGuard["engineRef"]["current"];
});
afterEach(() => {
  act(() => root.unmount());
  clearAllDrafts();
  scheduledStore.clear();
});

it("sends again with the same number after a lost answer, and shows the message once", async () => {
  env.client.request.mockRejectedValueOnce(Error("Response lost"));
  await expect(hook.send(input)).rejects.toThrow("Response lost");
  expect(merge).not.toHaveBeenCalled();
  await act(async () => hook.send(input));
  expect(posts()).toHaveLength(2);
  expect(posts()[0]).toEqual(["/companies/c/conversations/chat/messages", "POST", input]);
  expect(posts()[1]).toEqual(posts()[0]);
  expect(merge).toHaveBeenCalledOnce();
  expect(merge).toHaveBeenCalledWith([row("sent")]);
  expect(history.load).toHaveBeenCalledOnce();
});

it("shows nothing of a late answer in another chat", async () => {
  let late!: (value: unknown) => void;
  env.client.request.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)));
  const sent = hook.send(input);
  await show({ conversation: "other" });
  await act(async () => {
    late({ message: row("sent") });
    await sent;
  });
  expect(merge).not.toHaveBeenCalled();
  expect(history.load).not.toHaveBeenCalled();
});

it("counts an answer in a thread as sent also when the thread cannot be read after it", async () => {
  thread.thread = { root: row("first"), messages: [], olderCursor: "", hasOlder: false };
  await show();
  await act(async () => hook.sendReply(input));
  expect(thread.adopt).toHaveBeenCalledWith({ root: row("first"), messages: [row("sent")] }, true);
  thread.read.mockRejectedValue(Error("Thread is unavailable"));
  history.load.mockRejectedValue(Error("Chat is unavailable"));
  await act(async () => hook.sendReply({ ...input, clientMessageId: "key-2" }));
  expect(posts().map(([, , body]) => body.clientMessageId)).toEqual(["key-1", "key-2"]);
  expect(history.sourceFailed).toHaveBeenCalledWith(Error("Thread is unavailable"));
  expect(history.failed).toHaveBeenCalledWith(Error("Chat is unavailable"));
});

it("never loses the words of an answer that was not sent", async () => {
  await expect(hook.sendReply(input)).rejects.toThrow("closed");
  thread.thread = { root: row("first"), messages: [], olderCursor: "", hasOlder: false };
  await show();
  env.client.request.mockRejectedValueOnce(Error("Response lost"));
  await expect(hook.sendReply(input)).rejects.toThrow("Response lost");
  expect(thread.read).not.toHaveBeenCalled();
});

it("remembers in the draft which message is answered", async () => {
  await act(async () => hook.chooseReply(row("question")));
  expect(guard.picked.reply?.id).toBe("question");
  expect(readDraft(draftScope).replyToId).toBe("question");
  await act(async () => hook.chooseReply(null));
  expect(guard.picked.reply).toBeNull();
  expect(readDraft(draftScope).replyToId).toBe("");
});

it("plans a message with the same number, and forgets the plan when the message arrives", async () => {
  env.client.request.mockResolvedValue({ scheduledMessage: planned() });
  await act(async () =>
    hook.schedule(input, { local: "2027-01-01T13:30", zone: "Asia/Kolkata", choice: { candidates: ["2027-01-01T08:00:00Z"] } }),
  );
  expect(posts()[0][2]).toMatchObject({
    clientMessageId: "key-1", body: "Hello", localTime: "2027-01-01T13:30", timeZone: "Asia/Kolkata",
  });
  expect(hook.notice).toBe("Message scheduled.");
  expect(scheduledStore.get(KEY)).toHaveLength(1);
  // The same number from another person is another message.
  history.messages = [row("x", { senderId: "other", clientMessageId: "key-1" })];
  await show();
  expect(scheduledStore.get(KEY)).toHaveLength(1);
  history.messages = [row("sent", { clientMessageId: "key-1" })];
  await show();
  expect(scheduledStore.get(KEY)).toHaveLength(0);
});
