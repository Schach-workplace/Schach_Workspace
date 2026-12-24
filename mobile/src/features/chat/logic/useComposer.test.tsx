// @vitest-environment happy-dom
// U-CHAT-05: the text of a message, its draft, mentions and formats, the waiting queue and sending later.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { offlineStore } from "../../../../../shared/communication/offline";
import { RICH_TEXT_FORMAT } from "../../../../../shared/communication/richText";
import { clearAllDrafts, readDraft } from "../../../conversationDrafts";
import { COMPOSER_MAX_LENGTH, useComposer, type ComposerInput, type ComposerOptions } from "./useComposer";

vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));

const owner = { serverOrigin: "https://one.test", companyId: "c", userId: "me" };
const room = { ...owner, conversationId: "room" };
const other = { ...owner, conversationId: "other" };
type Options = ComposerOptions<string>;
let state: ReturnType<typeof useComposer<string>>;
let root: Root;
let onSend: ReturnType<typeof vi.fn<(input: ComposerInput) => Promise<unknown>>>;

function Probe(props: Options) {
  const composer = useComposer<string>(props);
  useLayoutEffect(() => {
    state = composer;
  });
  return null;
}
const render = (props: Partial<Options> = {}) =>
  act(async () => {
    const scope = props.scope ?? room;
    root.render(
      createElement(Probe, {
        key: scope.conversationId,
        scope,
        disabled: false,
        reply: null,
        onSend,
        members: [{ userId: "me", active: true }, { userId: "alex", active: true }],
        names: { me: "Me", alex: "Alex Roy" },
        canMentionAll: false,
        ...props,
      }),
    );
  });
const type = (text: string) => act(async () => state.setBody(text));
const send = () => act(async () => state.send());

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  offlineStore.configure(null);
  await offlineStore.attach(owner);
  onSend = vi.fn<(input: ComposerInput) => Promise<unknown>>(async () => ({}));
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  offlineStore.reset("logout");
  offlineStore.setOffline(false);
  clearAllDrafts();
});

it("keeps a draft for each chat, also after the page closed, and removes it after sending", async () => {
  await render();
  await type("Half a thought");
  await render({ scope: other });
  expect(state.body).toBe("");
  await type("Something else");
  await act(async () => root.unmount());
  root = createRoot(document.createElement("div"));
  await render();
  expect(state.body).toBe("Half a thought");
  await send();
  expect(onSend).toHaveBeenCalledOnce();
  expect(onSend.mock.calls[0][0]).toMatchObject({ body: "Half a thought", replyToId: "", mentionIds: [] });
  expect(state.body).toBe("");
  expect(readDraft(room).body).toBe("");
  expect(readDraft(other).body).toBe("Something else");
});

it("suggests people after @ and deletes the mention with the name", async () => {
  await render();
  await act(async () => state.onFocus());
  await type("Hi @al");
  expect(state.suggestions).toEqual([{ id: "alex", name: "Alex Roy" }]);
  await act(async () => state.chooseMention("Alex Roy", "alex"));
  expect(state.body).toBe("Hi @Alex Roy ");
  await type("Hi @Alex Roy and all");
  expect(readDraft(room).mentionIds).toEqual(["alex"]);
  await type("Hi all");
  expect(readDraft(room).mentionIds).toEqual([]);
  await send();
  expect(onSend.mock.calls[0][0]).toMatchObject({ body: "Hi all", mentionIds: [], mentionAll: false });
});

it("offers everyone only to people who may call everyone", async () => {
  await render();
  await act(async () => state.onFocus());
  await type("@ev");
  expect(state.suggestEveryone).toBe(false);
  await render({ canMentionAll: true });
  expect(state.suggestEveryone).toBe(true);
  await act(async () => state.chooseMention("everyone"));
  await send();
  expect(onSend.mock.calls[0][0]).toMatchObject({ mentionAll: true });
});

it("formats the chosen words and puts an emoji at the caret", async () => {
  await render({ format: RICH_TEXT_FORMAT });
  await type("Hello team");
  await act(async () => state.onSelectionChange({ start: 0, end: 5 }));
  await act(async () => state.applyFormat("bold"));
  expect(state.body).toMatch(/^(\*+)Hello\1 team$/);
  expect(state.selection).toBeDefined();
  await act(async () => state.onSelectionChange({ start: 0, end: 0 }));
  expect(state.selection).toBeUndefined();
  await act(async () => state.insertEmoji("👍"));
  expect(state.body.startsWith("👍")).toBe(true);
  // A button never makes the text longer than the field allows.
  const full = "a".repeat(COMPOSER_MAX_LENGTH);
  await type(full);
  await act(async () => state.insertEmoji("👍"));
  expect(state.body).toBe(full);
});

it("sends one message for two presses, and nothing where writing is not allowed", async () => {
  let answer!: () => void;
  onSend.mockImplementation(() => new Promise<void>((resolve) => (answer = resolve)));
  await render();
  await type("Once");
  await act(async () => {
    void state.send();
    void state.send();
  });
  expect(onSend).toHaveBeenCalledOnce();
  expect(state.busy).toBe(true);
  await act(async () => answer());
  expect(state.busy).toBe(false);
  await render({ disabled: true });
  await type("Not allowed");
  await send();
  expect(onSend).toHaveBeenCalledOnce();
});

it("tries again with the same message, or gives its text back", async () => {
  onSend.mockRejectedValue(new Error("Something went wrong."));
  await render();
  await type("Try me");
  await send();
  expect(state).toMatchObject({ body: "Try me", error: "Something went wrong.", pending: true, busy: false });
  await send();
  const [first, second] = onSend.mock.calls.map(([input]) => input);
  expect(second.clientMessageId).toBe(first.clientMessageId);
  await act(async () => state.returnToDraft());
  expect(state).toMatchObject({ body: "Try me", error: "", pending: false });
  await send();
  expect(onSend.mock.calls[2][0].clientMessageId).not.toBe(first.clientMessageId);
});

it("keeps a failed message with its answer and names while another chat is open", async () => {
  onSend.mockRejectedValueOnce(new Error("Something went wrong."));
  await render({ reply: { id: "m1" } });
  await act(async () => state.onFocus());
  await type("Hi @al");
  await act(async () => state.chooseMention("Alex Roy", "alex"));
  await send();
  await render({ scope: other });
  expect(state).toMatchObject({ body: "", pending: false });
  // The answer was closed meanwhile: the failed message still belongs to it
  await render();
  expect(state).toMatchObject({ body: "Hi @Alex Roy ", pending: true, error: "Something went wrong." });
  await send();
  const [first, second] = onSend.mock.calls.map(([input]) => input);
  expect(first).toMatchObject({ replyToId: "m1", mentionIds: ["alex"] });
  expect(second).toEqual(first);
});

it("takes hidden signs out of a formatted message, and says when it has too many lines", async () => {
  await render({ format: RICH_TEXT_FORMAT });
  await type("ok \u202Eexe");
  await send();
  expect(onSend.mock.calls[0][0]).toMatchObject({ body: "ok exe", format: RICH_TEXT_FORMAT });
  await type("a\n".repeat(1001));
  await send();
  expect(onSend).toHaveBeenCalledOnce();
  expect(state.error).toContain("Messages can have at most 1,000 lines.");
  expect(state).toMatchObject({ pending: false, busy: false });
});

it("sends plain words without a format to an older server", async () => {
  await render();
  await type("**as typed**");
  await send();
  expect(onSend.mock.calls[0][0].body).toBe("**as typed**");
  expect(onSend.mock.calls[0][0]).not.toHaveProperty("format");
});

it("does not suggest people who left the chat, and takes the call to everyone back with its word", async () => {
  await render({ canMentionAll: true, members: [{ userId: "me", active: true }, { userId: "alex", active: false }] });
  await act(async () => state.onFocus());
  await type("@al");
  expect(state.suggestions).toEqual([]);
  await type("@ev");
  await act(async () => state.chooseMention("everyone"));
  expect(readDraft(room).mentionAll).toBe(true);
  await type("Only you");
  await send();
  expect(onSend.mock.calls[0][0]).toMatchObject({ body: "Only you", mentionAll: false });
});

it("lets a message wait without internet and sends nothing", async () => {
  const onClearReply = vi.fn();
  offlineStore.setOffline(true);
  await render({ durable: true, reply: { id: "m1" }, onClearReply });
  expect(state.offline).toBe(true);
  await type("From the ferry");
  await send();
  expect(onSend).not.toHaveBeenCalled();
  expect(offlineStore.items("room").map((item) => item.payload)).toMatchObject([
    { body: "From the ferry", replyToId: "m1" },
  ]);
  expect(state.body).toBe("");
  expect(onClearReply).toHaveBeenCalledOnce();
});

it("moves a message without an answer into the queue with the same key", async () => {
  onSend.mockRejectedValue(Object.assign(new Error("Cannot reach the server."), { status: 0, code: "network" }));
  await render({ durable: true });
  await type("Lost on the way");
  await send();
  const [item] = offlineStore.items("room");
  expect(item).toMatchObject({ id: onSend.mock.calls[0][0].clientMessageId, attempts: 1 });
  expect(state).toMatchObject({ body: "", pending: false });
});

it("keeps the draft until the server took the message for later", async () => {
  const onSchedule = vi.fn<NonNullable<Options["onSchedule"]>>().mockRejectedValueOnce(new Error("That time is over."));
  await render({ onSchedule });
  await act(async () => state.prepareSchedule());
  expect(state.scheduling).toBeNull();
  expect(state.error).not.toBe("");
  await type("Good morning");
  await act(async () => state.prepareSchedule());
  expect(state.scheduling).toMatchObject({ body: "Good morning" });
  await act(async () => {
    await expect(state.schedule("yesterday")).rejects.toThrow("That time is over.");
  });
  expect(state.scheduling).not.toBeNull();
  expect(state.body).toBe("Good morning");
  await act(async () => state.schedule("tomorrow"));
  expect(onSchedule.mock.calls[1]).toEqual([onSchedule.mock.calls[0][0], "tomorrow"]);
  expect(state.scheduling).toBeNull();
  expect(state.body).toBe("");
  expect(onSend).not.toHaveBeenCalled();
});
