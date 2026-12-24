// M7-T01.7: sends a message, an answer in a thread, or plans a message for later.
//
// The message box makes the number of a message (clientMessageId) and keeps it until the server has
// confirmed the message. A second try comes here with the same number, so nothing is sent twice.
import { useEffect, useState } from "react";
import type { ThreadView } from "../../../../../shared/communication/pagination";
import {
  scheduledCreatePath,
  scheduledStore,
  scheduleRequest,
  type ScheduleChoice,
  type ScheduledMessage,
} from "../../../../../shared/communication/scheduling";
import { client } from "../../../client";
import { writeDraft, type DraftScope, type SendInput } from "../../../conversationDrafts";
import type { Message } from "../../shell/workspaceTypes";
import type { OpenChat, SourceGuard } from "./useSourceGuard";
import type { ThreadAnswer } from "./useThread";

/** The time that the person chose for a planned message. */
export interface ScheduleTime {
  local: string;
  zone: string;
  choice: ScheduleChoice;
}

export interface SendOptions {
  chat: OpenChat;
  guard: SourceGuard;
  history: {
    draftScope: DraftScope;
    messages: Message[];
    load(): Promise<void>;
    failed(e: Error): void;
    sourceFailed(e: Error): void;
  };
  thread: {
    thread: ThreadView<Message> | null;
    read(rootId: string): Promise<ThreadAnswer>;
    adopt(answer: ThreadAnswer, keep?: boolean): void;
  };
  /** Where the planned messages of this person are kept. */
  scheduleKey: string;
}

export function useSendMessage({ chat, guard, history, thread, scheduleKey }: SendOptions) {
  const { company, conversation: selected, userId } = chat;
  const { root, engineRef } = guard;
  const { messages } = history;
  /** What the person reads after planning a message. */
  const [notice, setNotice] = useState("");

  useEffect(() => {
    // A dispatched schedule arrives as an ordinary message with its client ID.
    for (const m of messages)
      if (m.senderId === userId && m.clientMessageId) scheduledStore.delivered(scheduleKey, m.clientMessageId);
  }, [messages, scheduleKey, userId]);

  return {
    notice,
    setNotice,
    /** The next message answers this one. Null: it answers nothing. */
    chooseReply(message: Message | null) {
      writeDraft(history.draftScope, { replyToId: message?.id ?? "" });
      guard.pick("reply", message);
    },
    /** Fails when the server did not confirm the message: the message box keeps it then. */
    async send(input: SendInput) {
      const valid = guard.sameOpening();
      const { message } = await client.request<{ message: Message }>(root + "/messages", "POST", input);
      if (!valid() || message.conversationId !== selected) return;
      await engineRef.current?.merge([message]);
      await history.load();
    },
    async sendReply(input: SendInput) {
      const rootId = thread.thread?.root.id;
      // An answer that is not sent must fail, or the message box would throw the words away.
      if (!rootId) throw Error("This thread is closed.");
      const valid = guard.beginSource(rootId);
      await client.request(root + "/messages", "POST", input);
      // POST is canonical now; a subsequent read outage must not retain a
      // pending send or create a second message attempt.
      if (valid()) {
        try {
          const answer = await thread.read(rootId);
          if (valid(answer)) thread.adopt(answer, true);
        } catch (e) {
          if (valid()) history.sourceFailed(e as Error);
        }
      }
      await history.load().catch((e) => {
        if (guard.isCurrent()) history.failed(e as Error);
      });
    },
    async schedule(input: SendInput, when: ScheduleTime) {
      const answer = await client.request<{ scheduledMessage: ScheduledMessage }>(
        `/companies/${company}` + scheduledCreatePath(selected),
        "POST",
        scheduleRequest(input, when.local, when.zone, when.choice),
      );
      scheduledStore.upsert(scheduleKey, answer.scheduledMessage);
      setNotice("Message scheduled.");
    },
  };
}
