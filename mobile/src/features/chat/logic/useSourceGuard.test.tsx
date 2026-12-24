// @vitest-environment happy-dom
// M7-T01.2: late answers and changed messages.
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllDrafts, readDraft, writeDraft } from "../../../conversationDrafts";
import type { Message } from "../../shell/workspaceTypes";
import { useSourceGuard, type OpenChat, type SourceGuard } from "./useSourceGuard";

const env = vi.hoisted(() => ({ client: { generation: 1 } }));
vi.mock("../../../client", () => ({ client: env.client }));

const message = (id: string, over: Partial<Message> = {}): Message => ({
  id, conversationId: "chat", body: id, sequence: 1, revision: 1, removed: false, senderId: "other",
  mediaIds: [], replyToId: "", createdAt: "2026-10-10T12:00:00Z", ...over,
});
const CHAT: OpenChat = { company: "c", conversation: "chat", userId: "me", foreground: true };
let guard: SourceGuard;
let root: Root;
function Probe({ chat, tell }: { chat: OpenChat; tell: (value: SourceGuard) => void }) {
  const value = useSourceGuard(chat);
  useEffect(() => void tell(value));
  return null;
}
const show = (over: Partial<OpenChat> = {}) =>
  act(async () => root.render(<Probe chat={{ ...CHAT, ...over }} tell={(value) => (guard = value)} />));
const loaded = (...messages: Message[]) => {
  guard.engineRef.current = { messages } as unknown as SourceGuard["engineRef"]["current"];
};
const reset = (ids: string[], created?: string[], thread: Message[] = []) => {
  let result!: ReturnType<SourceGuard["resetSources"]>;
  act(() => {
    result = guard.resetSources(ids, created && new Set(created), thread);
  });
  return result;
};

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.client.generation = 1;
  root = createRoot(document.createElement("div"));
  await show();
});
afterEach(() => {
  act(() => root.unmount());
  clearAllDrafts();
});

it("takes an answer only while the same chat is open in the foreground with the same sign-in", async () => {
  const same = guard.sameOpening();
  expect(same()).toBe(true);
  env.client.generation = 2;
  expect(same()).toBe(false);
  env.client.generation = 1;
  await show({ foreground: false });
  expect(same()).toBe(false);
  await show();
  // Opened again: the old answer stays out.
  expect(same()).toBe(false);
  const again = guard.sameOpening();
  await show({ conversation: "other" });
  expect(again()).toBe(false);
});

it("knows if the page is still there", async () => {
  const last = guard;
  await show({ conversation: "other" });
  expect([last.isAlive(), last.isSameChat(), guard.isSameChat()]).toEqual([true, false, true]);
  await act(async () => root.render(null));
  expect([guard.isAlive(), guard.isSameChat()]).toEqual([false, false]);
});

it("throws an answer away when another message was opened, or it was closed", () => {
  const first = guard.beginSource("a");
  const second = guard.beginSource("b");
  expect([first(), second()]).toEqual([false, true]);
  guard.cancelSource();
  expect(second()).toBe(false);
});

it("throws an answer away when the history was loaded new", () => {
  const valid = guard.beginSource("a");
  loaded();
  expect(valid()).toBe(false);
});

it("throws an answer away when a message inside it changed meanwhile", () => {
  const valid = guard.beginSource("a");
  reset(["reply"]);
  expect(valid()).toBe(true);
  expect(valid({ root: message("a"), messages: [message("reply")] })).toBe(false);
  expect(valid({ root: message("a"), messages: [message("other")] })).toBe(true);
  reset(["a"]);
  expect(valid()).toBe(false);
});

it("lets go of a picked message that was removed, and keeps the others", () => {
  act(() => {
    guard.pick("reply", message("a"));
    guard.pick("actions", message("b"));
  });
  const before = guard.sourceEpoch;
  expect(reset(["a"])).toEqual({ ids: ["a"], untouched: false });
  expect(guard.picked.reply).toBeNull();
  expect(guard.picked.actions?.id).toBe("b");
  expect(guard.sourceEpoch).toBe(before + 1);
});

it("lets a new message close nothing, unless the picked one is out of date", () => {
  act(() => guard.pick("controls", message("a")));
  loaded(message("a"), message("new"));
  expect(reset(["new"], ["new"])).toEqual({ ids: [], untouched: true });
  expect(guard.picked.controls?.id).toBe("a");
  loaded(message("a", { revision: 2 }));
  expect(reset(["a"], ["a"])).toEqual({ ids: ["a"], untouched: false });
  expect(guard.picked.controls).toBeNull();
});

it("checks the messages of the open thread too", () => {
  loaded(message("reply", { removed: true }));
  expect(reset(["new"], ["new"], [message("first"), message("reply")])).toEqual({ ids: ["reply"], untouched: false });
});

it("takes the changed message out of the draft and keeps the words", () => {
  const scope = { serverOrigin: "s", companyId: "c", userId: "me", conversationId: "chat" };
  writeDraft(scope, { body: "My words", replyToId: "a" });
  reset(["a"]);
  expect(readDraft(scope)).toMatchObject({ body: "My words", replyToId: "" });
});

it("drops everything of a refused chat", () => {
  act(() => guard.pick("publication", message("a")));
  const valid = guard.beginSource("a");
  act(() => guard.dropSources());
  expect(guard.picked.publication).toBeNull();
  expect(valid()).toBe(false);
});
