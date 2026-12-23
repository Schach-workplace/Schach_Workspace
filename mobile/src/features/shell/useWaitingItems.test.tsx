// @vitest-environment happy-dom
// C-SHELL-05 (M2-T06.1, .4): messages that wait, and what a person can do.
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Share } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllDrafts, readDraft, writeDraft } from "../../conversationDrafts";
import {
  OFFLINE_MAX_QUEUED_PER_ROOM,
  offlineStore,
  type FlushDeps,
  type OfflineFailure,
  type QueuedSend,
} from "../../../../shared/communication/offline";
import { tooManyWaiting, useOfflineStatus, useWaitingCount, useWaitingItems, waitingWords } from "./useWaitingItems";

vi.mock("react-native", () => ({ Share: { share: vi.fn(async () => ({})) } }));

const ns = { serverOrigin: "https://fixture.test", companyId: "c", userId: "u" };
const room = { ...ns, conversationId: "room" };

let waiting: ReturnType<typeof useWaitingItems>;
let thread: ReturnType<typeof useWaitingItems>;
let count: number;
let offline: boolean;
function Chat() {
  const items = useWaitingItems("room");
  const inThread = useWaitingItems("room", "root");
  const all = useWaitingCount();
  const isOffline = useOfflineStatus();
  useLayoutEffect(() => {
    waiting = items;
    thread = inThread;
    count = all;
    offline = isOffline;
  });
  return null;
}

let root: Root;
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  offlineStore.configure(null);
  await offlineStore.attach(ns);
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Chat />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  offlineStore.reset("logout");
  offlineStore.setOffline(false);
  clearAllDrafts();
  vi.mocked(Share.share).mockReset().mockResolvedValue({ action: "sharedAction", activityType: undefined });
});

const write = (id: string, body = "Text " + id, scope: typeof room & { threadRootId?: string } = room) =>
  act(async () => {
    await offlineStore.enqueue(scope, { clientMessageId: id, body, replyToId: scope.threadRootId ?? "" });
  });
/** One try to send, with the answer of the server. */
const flush = (send: FlushDeps["send"]) =>
  act(async () => {
    await offlineStore.flush({ scope: ns, checkRoom: async () => ({ access: "ok", canPost: true }), send });
  });

it("shows a message that waits, and says when there is no internet", async () => {
  await write("a");
  expect(waiting.items).toMatchObject([{ id: "a", text: "Text a", words: "Waiting to be sent", clock: true, canCancel: true }]);
  expect(count).toBe(1);
  await act(async () => offlineStore.setOffline(true));
  expect(offline).toBe(true);
  expect(waiting.items[0].words).toBe("Waiting for internet");
});

it("keeps the messages of a thread out of the chat", async () => {
  await write("a", "In the thread", { ...room, threadRootId: "root" });
  expect(waiting.items).toEqual([]);
  expect(thread.items.map((item) => item.id)).toEqual(["a"]);
  expect(count).toBe(1);
});

it("gives the same list again while nothing changed", async () => {
  await write("a");
  const before = waiting.items;
  await act(async () => root.render(<Chat />));
  expect(waiting.items).toBe(before);
});

it("cancels, and puts the text back only into an empty message field", async () => {
  await write("a");
  await write("b");
  await act(async () => waiting.cancel("a"));
  expect(waiting.items.map((item) => item.id)).toEqual(["b"]);

  writeDraft(room, { body: "Half a sentence" });
  await act(async () => waiting.edit("b"));
  expect(waiting.problem).toContain("Send or clear the message you are writing");
  expect(readDraft(room).body).toBe("Half a sentence");
  expect(waiting.items).toHaveLength(1);

  writeDraft(room, { body: "" });
  await act(async () => waiting.edit("b"));
  expect(waiting.problem).toBe("");
  expect(readDraft(room).body).toBe("Text b");
  expect(waiting.items).toEqual([]);
});

it("says when sharing is not possible", async () => {
  await write("a", "Written on site");
  await act(async () => waiting.share("Written on site"));
  expect(Share.share).toHaveBeenCalledWith({ message: "Written on site" });
  expect(waiting.problem).toBe("");
  vi.mocked(Share.share).mockRejectedValueOnce(new Error("no"));
  await act(async () => waiting.share("Written on site"));
  expect(waiting.problem).toBe("Sharing is not available.");
});

it("leaves the list when the message was sent", async () => {
  await write("a");
  await flush(async () => ({}));
  expect(waiting.items).toEqual([]);
  expect(count).toBe(0);
});

it("explains the full list and no other error", async () => {
  for (let i = 0; i < OFFLINE_MAX_QUEUED_PER_ROOM; i++) await write("m" + i);
  const error: unknown = await offlineStore
    .enqueue(room, { clientMessageId: "one-more", body: "One more", replyToId: "" })
    .catch((e: unknown) => e);
  expect(tooManyWaiting(error)).toMatchObject({ kind: "info", title: "Too many messages are waiting" });
  expect(tooManyWaiting(new Error("other"))).toBeNull();
});

describe("waitingWords", () => {
  const send = (part: Partial<QueuedSend>): QueuedSend => ({
    ...room, id: "a", threadRootId: "", createdAt: 0, order: 1, state: "queued", attempts: 0,
    payload: { clientMessageId: "a", body: "Text", replyToId: "" }, ...part,
  });
  const now = { held: false, offline: false };

  it("has a clock until the message is sent or refused", () => {
    expect(waitingWords(send({ state: "sending" }), now)).toEqual({ words: "Sending…", clock: true });
    expect(waitingWords(send({}), { held: true, offline: true }))
      .toEqual({ words: "Waiting for the message before it", clock: true });
    expect(waitingWords(send({ state: "failed", failure: "expired" }), now).clock).toBe(false);
  });

  it("gives every failure its own reason", () => {
    const failures: OfflineFailure[] = ["not_allowed", "invalid", "conflict", "source_missing", "format_unsupported", "expired"];
    const words = failures.map((failure) => waitingWords(send({ state: "failed", failure }), now).words);
    expect(new Set(words).size).toBe(failures.length);
    for (const text of words) expect(text).toMatch(/^Not sent\. /);
    expect(waitingWords(send({ state: "failed", failure: "invalid", failureMessage: "The message is too long." }), now).words)
      .toBe("Not sent. The message is too long.");
  });

  it("warns when the message may have arrived, and not after a clear refusal", () => {
    const failed = { state: "failed", failure: "expired" } as const;
    expect(waitingWords(send({ ...failed, attempts: 1 }), now).words).toContain("It may have arrived already.");
    expect(waitingWords(send({ ...failed, attempts: 1, answered: true }), now).words).not.toContain("may have arrived");
  });
});
