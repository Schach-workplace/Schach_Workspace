// M2-T06.1: what waits to be sent in one chat, and what a person can do with
// it. The queue itself (24 hours, 20 in a chat, 50 in all, one try every 30
// seconds) is shared/communication/offline.ts. The old view (QueuedMessages.tsx)
// shows `status`, the new chat page shows `words` and `clock`.
import { useCallback, useState, useSyncExternalStore } from "react";
import { Share } from "react-native";
import {
  OfflineQueueFullError,
  offlineStore,
  type OfflineFailure,
  type QueuedSend,
  type QueuedView,
} from "../../../../shared/communication/offline";
import type { AppMessage } from "./messages";

// --- M2-T06.4: the words of MsgOffline and MsgOnline ------------------------

export const offlineMessage: AppMessage = {
  kind: "failed",
  title: "You are offline",
  detail: "Messages will send later.",
};
/** Only when useWaitingCount went down to 0 because the messages were sent. */
export const onlineMessage: AppMessage = {
  kind: "done",
  title: "You are back online",
  detail: "Waiting messages were sent.",
};

/** The grey card when no more messages can wait; null for every other error. */
export function tooManyWaiting(error: unknown): AppMessage | null {
  return error instanceof OfflineQueueFullError
    ? { kind: "info", title: "Too many messages are waiting", detail: "Your text is still here. Send it later." }
    : null;
}

const REASON: Record<OfflineFailure, string> = {
  not_allowed: "You cannot write in this chat any more.",
  invalid: "The server did not accept this message.",
  conflict: "Another message was sent in its place. Share the text, or write it again.",
  source_missing: "The message you answered is not there any more.",
  format_unsupported: "This text style does not work any more. Your words are kept.",
  expired: "It waited longer than 24 hours.",
};

export interface WaitingWords {
  words: string;
  /** The clock beside the message: it goes by itself. */
  clock: boolean;
}

/** @param held an earlier message of this chat was not sent, so this one waits. */
export function waitingWords(send: QueuedSend, { held, offline }: { held: boolean; offline: boolean }): WaitingWords {
  if (send.state === "failed") {
    const reason = (send.failure === "invalid" && send.failureMessage) || REASON[send.failure ?? "invalid"];
    // A try without an answer may have arrived; sending it again could show it twice.
    const maybeSent = send.attempts - (send.answered ? 1 : 0) > 0;
    return {
      words: `Not sent. ${reason}${maybeSent ? " It may have arrived already. Look in the chat first." : ""}`,
      clock: false,
    };
  }
  if (send.state === "sending") return { words: "Sending…", clock: true };
  if (held) return { words: "Waiting for the message before it", clock: true };
  return { words: offline ? "Waiting for internet" : "Waiting to be sent", clock: true };
}

export type WaitingItem = QueuedView & WaitingWords;

// useSyncExternalStore needs the same list until something changes. The store
// gives a new list of rows for each change, so the rows are the key.
const made = new WeakMap<readonly QueuedView[], WaitingItem[]>();

function waitingItems(conversationId: string, threadRootId: string): WaitingItem[] {
  const rows = offlineStore.rows(conversationId, threadRootId);
  const known = made.get(rows);
  if (known) return known;
  const sends = offlineStore.items(conversationId);
  const items = rows.flatMap((row) => {
    const index = sends.findIndex((send) => send.id === row.id);
    if (index < 0) return [];
    const held = sends.slice(0, index).some((send) => send.state === "failed");
    return [{ ...row, ...waitingWords(sends[index], { held, offline: offlineStore.offline }) }];
  });
  made.set(rows, items);
  return items;
}

/** One of all chats: the sheet "Waiting to send" also names the chat. */
export type PlacedWaitingItem = WaitingItem & { conversationId: string };
const placed = new WeakMap<WaitingItem, PlacedWaitingItem>();
let all: PlacedWaitingItem[] = [];

function allWaitingItems(): PlacedWaitingItem[] {
  const next = offlineStore.items().flatMap(({ id, conversationId, threadRootId }) => {
    const item = waitingItems(conversationId, threadRootId).find((one) => one.id === id);
    if (!item) return [];
    const known = placed.get(item) ?? { ...item, conversationId };
    placed.set(item, known);
    return [known];
  });
  if (next.length !== all.length || next.some((item, at) => item !== all[at])) all = next;
  return all;
}

const subscribe = (listener: () => void) => offlineStore.subscribe(listener);
const readOffline = () => offlineStore.offline;
const readCount = () => offlineStore.items().length;
const readNotices = () => offlineStore.notices();

/** The waiting and failed messages of one chat or one thread, oldest first. */
export function useWaitingItems(conversationId: string, threadRootId = "") {
  const read = useCallback(() => waitingItems(conversationId, threadRootId), [conversationId, threadRootId]);
  const items = useSyncExternalStore(subscribe, read);
  return { items, ...useWaitingActions() };
}

/** The same for all chats of the company, the first written first. */
export function useAllWaitingItems() {
  const items = useSyncExternalStore(subscribe, allWaitingItems);
  return { items, ...useWaitingActions() };
}

function useWaitingActions() {
  const [problem, setProblem] = useState("");
  return {
    /** Why the last action did nothing. */
    problem,
    share: (text: string) => {
      Share.share({ message: text }).catch(() => setProblem("Sharing is not available."));
    },
    /** Puts the text back into the empty message field. */
    edit: (id: string) =>
      setProblem(
        offlineStore.restoreToDraft(id)
          ? ""
          : "Send or clear the message you are writing, then choose Edit again.",
      ),
    retry: (id: string) => offlineStore.retry(id),
    cancel: (id: string) => offlineStore.cancel(id),
    discard: (id: string) => offlineStore.discard(id),
  };
}

/** Why messages were removed from this phone. Never their text. */
export function useWaitingNotices() {
  const notices = useSyncExternalStore(subscribe, readNotices);
  return { notices, dismiss: (id: number) => offlineStore.dismissNotice(id) };
}

/** How many messages of this company are on the phone, waiting or not sent. */
export function useWaitingCount() {
  return useSyncExternalStore(subscribe, readCount);
}

/** True while messages cannot reach the server. */
export function useOfflineStatus() {
  return useSyncExternalStore(subscribe, readOffline);
}
