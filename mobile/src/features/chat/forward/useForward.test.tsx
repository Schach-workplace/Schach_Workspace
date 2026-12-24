// @vitest-environment happy-dom
// U-CHAT-15: the order stays, a second try sends only what is missing, and outside people need the tick.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ForwardPreview } from "../../../../../shared/communication/scheduling";
import type { Message } from "../../shell/workspaceTypes";
import { useForward, type ForwardChat, type ForwardResult } from "./useForward";

type Post = {
  clientMessageId: string; sourceConversationId: string; sourceMessageId: string;
  includeFiles?: true; confirmExternal?: true;
};
const env = vi.hoisted(() => ({ request: vi.fn(), key: 0 }));
vi.mock("expo-crypto", () => ({ randomUUID: () => `key-${++env.key}` }));
vi.mock("../../../client", () => ({ client: { request: env.request } }));

const message = (id: string, more: Partial<Message> = {}): Message => ({
  id, conversationId: "r", body: `Words of ${id}`, sequence: 1, revision: 1, removed: false, senderId: "aditi",
  mediaIds: [], replyToId: "", createdAt: "2026-12-24T06:00:00Z", ...more,
});
const chat = (id: string, outside = false): ForwardChat => ({ id, name: `Chat ${id}`, outside });
const allowed: ForwardPreview = { allowed: true, omittedAttachments: 0, sourceVisibility: "members", body: "" };

let preview: (path: string) => ForwardPreview;
let post: (chatId: string, body: Post) => unknown;
let sent: { chat: string; body: Post }[];
type Hook = ReturnType<typeof useForward>;
let hook: Hook;
let root: Root;

function Probe({ messages, tell }: { messages: Message[]; tell: (hook: Hook) => void }) {
  tell(useForward({ company: "c", conversation: "r", messages }));
  return null;
}
const open = (messages: Message[]) =>
  act(async () => root.render(<Probe messages={messages} tell={(now) => (hook = now)} />));
async function send(chats: ForwardChat[], agreed = false) {
  let result: ForwardResult | null = null;
  await act(async () => {
    result = await hook.send(chats, agreed);
  });
  return result as ForwardResult | null;
}
const pairs = () => sent.map(({ chat: to, body }) => `${body.sourceMessageId}>${to}`);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.key = 0;
  sent = [];
  preview = () => allowed;
  post = () => ({});
  env.request.mockReset().mockImplementation(async (path: string, method = "GET", body?: Post) => {
    const chatId = /conversations\/([^/]+)\/forwards/.exec(path)![1];
    if (method === "GET") return preview(path);
    sent.push({ chat: chatId, body: body! });
    return post(chatId, body!);
  });
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

it("sends every message to every chat, in the order of the chat", async () => {
  await open([message("m1"), message("m2")]);
  expect(await send([chat("a"), chat("b")])).toMatchObject({ kind: "sent", leftOut: 0 });
  expect(pairs()).toEqual(["m1>a", "m2>a", "m1>b", "m2>b"]);
  expect(new Set(sent.map(({ body }) => body.clientMessageId)).size).toBe(4);
  // Nothing that an older server does not know
  expect(sent[0].body).toEqual({ clientMessageId: "key-1", sourceConversationId: "r", sourceMessageId: "m1" });
});

it("sends only the missing ones again, with the same number", async () => {
  await open([message("m1"), message("m2"), message("m3")]);
  post = (to, body) => {
    if (to === "a" && body.sourceMessageId === "m2") throw Object.assign(new Error("Busy."), { status: 503 });
  };
  expect(await send([chat("a"), chat("b")])).toMatchObject({ kind: "failed", chats: [{ id: "a" }] });
  // m3 waits for m2 in chat a
  expect(pairs()).toEqual(["m1>a", "m2>a", "m1>b", "m2>b", "m3>b"]);
  const first = sent[1].body.clientMessageId;
  sent = [];
  post = () => ({});
  expect(await send([chat("a"), chat("b")])).toMatchObject({ kind: "sent", chats: [{ id: "a" }, { id: "b" }] });
  expect(pairs()).toEqual(["m2>a", "m3>a"]);
  expect(sent[0].body.clientMessageId).toBe(first);
});

it("stops when there is no internet, and names every chat that is left", async () => {
  await open([message("m1")]);
  post = () => {
    throw Object.assign(new Error("No answer."), { status: 0 });
  };
  expect(await send([chat("a"), chat("b"), chat("c")])).toMatchObject({
    kind: "failed", chats: [{ id: "a" }, { id: "b" }, { id: "c" }],
  });
  expect(pairs()).toEqual(["m1>a"]);
});

it("needs the tick for people outside the company, also when only the server knows of them", async () => {
  await open([message("m1")]);
  expect(await send([chat("a", true)])).toEqual({ kind: "tick" });
  preview = () => ({ ...allowed, destinationExternal: true });
  expect(await send([chat("b")])).toEqual({ kind: "tick" });
  expect(sent).toEqual([]);
  expect(hook.isOutside(chat("b"))).toBe(true);
  expect(await send([chat("b")], true)).toMatchObject({ kind: "sent" });
  expect(sent[0].body.confirmExternal).toBe(true);
});

it("asks for the tick when the chat was shared with outside people a moment ago", async () => {
  await open([message("m1")]);
  post = (_to, body) => {
    if (!body.confirmExternal) throw Object.assign(new Error("Confirm."), { status: 409, code: "external_confirmation_required" });
  };
  expect(await send([chat("a")])).toEqual({ kind: "tick" });
  expect(await send([chat("a")], true)).toMatchObject({ kind: "sent" });
  expect(sent[1].body.clientMessageId).toBe(sent[0].body.clientMessageId);
});

it("sends nothing at all when one chat refuses", async () => {
  await open([message("m1")]);
  preview = (path) => (path.includes("/b/") ? { ...allowed, allowed: false, reason: "cannot_post" } : allowed);
  expect(await send([chat("a"), chat("b")])).toMatchObject({ kind: "refused", chat: { id: "b" }, refusal: "cannot_post" });
  expect(sent).toEqual([]);
});

it("takes the files with it, and counts a file that stays behind only once", async () => {
  const pictures = message("m1", { mediaIds: ["f1", "f2"] });
  await open([pictures, message("m2")]);
  preview = (path) => ({ ...allowed, omittedAttachments: path.includes("sourceMessageId=m1") ? 1 : 0 });
  expect(await send([chat("a"), chat("b")])).toMatchObject({ kind: "sent", leftOut: 1 });
  expect(sent.map(({ body }) => body.includeFiles)).toEqual([true, undefined, true, undefined]);
});

it("does not send a file alone to a server that leaves files behind", async () => {
  const file = message("m1", { body: "drawings.pdf", mediaIds: ["f1"] });
  preview = (path) => ({ ...allowed, omittedAttachments: path.includes("sourceMessageId=m1") ? 1 : 0 });
  await open([file]);
  expect(await send([chat("a")])).toEqual({ kind: "filesOnly" });
  expect(sent).toEqual([]);
  await act(async () => root.unmount());
  root = createRoot(document.createElement("div"));
  // With words beside it the words go, and the file is told
  await open([file, message("m2")]);
  expect(await send([chat("a")])).toMatchObject({ kind: "sent", leftOut: 1 });
  expect(pairs()).toEqual(["m2>a"]);
});

it("ignores a second tap while it sends", async () => {
  await open([message("m1")]);
  await act(async () => {
    const [first, second] = await Promise.all([hook.send([chat("a")], false), hook.send([chat("a")], false)]);
    expect(first).toMatchObject({ kind: "sent" });
    expect(second).toBeNull();
  });
  expect(pairs()).toEqual(["m1>a"]);
});
