// M7-T01.6: goes to one message of the chat, also when it is not loaded yet.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  MESSAGE_UNAVAILABLE_TEXT,
  jumpStep,
  messageAnchorPath,
  parseMessageAnchor,
  type MessageAnchor,
} from "../../../../../shared/communication/threads";
import { client } from "../../../client";
import type { Message } from "../../shell/workspaceTypes";
import type { SourceGuard } from "./useSourceGuard";
import type { ThreadAnswer } from "./useThread";

export interface JumpOptions {
  guard: SourceGuard;
  /** The id of the open chat. */
  selected: string;
  /** The message of the link that opened the chat. */
  target?: string;
  /** The place of a message in the list, or -1. */
  indexOf: (messageId: string) => number;
  history: {
    conversation: { id: string } | null;
    messages: Message[];
    hasMore: boolean;
    olderBusy: boolean;
    older(): Promise<void>;
    sourceFailed(e: Error): void;
  };
  position: {
    show(index: number): void;
    showLater(info: { index: number; averageItemLength: number }, valid: () => boolean): void;
  };
  /** Reads and shows a message that is not loaded, with its replies. */
  thread: {
    read(messageId: string): Promise<ThreadAnswer>;
    adopt(answer: ThreadAnswer): void;
  };
}

export function useMessageJump({ guard, selected, target = "", indexOf, history, position, thread }: JumpOptions) {
  const { root } = guard;
  const { conversation, messages, hasMore, olderBusy } = history;
  const [jump, setJump] = useState<{ anchor: MessageAnchor; pages: number } | null>(null);
  const [notice, setNotice] = useState("");
  const requestRef = useRef(0);
  const oldestRef = useRef(0);
  const [shownRoot, setShownRoot] = useState(root);
  if (shownRoot !== root) {
    setShownRoot(root);
    setJump(null);
    setNotice("");
  }

  /** True: the message is loaded and the list shows it. */
  function landOn(messageId: string) {
    const index = indexOf(messageId);
    if (index < 0) return false;
    position.show(index);
    return true;
  }

  const openTarget = useEffectEvent(() => {
    const valid = guard.beginSource(target);
    if (!target || !conversation) return;
    if (landOn(target)) return;
    // An unloaded source opens through the scoped thread read (T021.03);
    // "Show in conversation" there pages history to it (T022.04).
    void thread
      .read(target)
      .then((answer) => {
        if (valid(answer)) thread.adopt(answer);
      })
      .catch((e) => {
        if (valid()) history.sourceFailed(e);
      });
  });
  useEffect(() => {
    openTarget();
  }, [target, conversation?.id]);

  // T022.04: re-authorize the message's anchor, then page older history until
  // the exact message is loaded, or say plainly that it is not available.
  function start(messageId: string) {
    setNotice("");
    setJump(null);
    if (landOn(messageId)) return;
    const request = ++requestRef.current;
    const valid = () => guard.isCurrent() && request === requestRef.current;
    void client
      .request<unknown>(root + messageAnchorPath(messageId))
      .then((v) => {
        if (!valid()) return;
        const anchor = parseMessageAnchor(v);
        if (anchor && (!anchor.conversationId || anchor.conversationId === selected)) setJump({ anchor, pages: 0 });
        else setNotice(MESSAGE_UNAVAILABLE_TEXT);
      })
      .catch(() => {
        if (valid()) setNotice(MESSAGE_UNAVAILABLE_TEXT);
      });
  }
  function unavailable() {
    setJump(null);
    setNotice(MESSAGE_UNAVAILABLE_TEXT);
  }

  const goOn = useEffectEvent(() => {
    if (!jump || olderBusy) return;
    const { anchor, pages } = jump;
    const step = jumpStep(anchor, messages, hasMore, pages);
    if (step === "land") {
      landOn(anchor.messageId);
      setJump(null);
      return;
    }
    const oldest = messages[0]?.sequence ?? 0;
    // A page that loaded nothing older ends the jump instead of looping.
    if (step === "unavailable" || (pages > 0 && oldest === oldestRef.current)) {
      unavailable();
      return;
    }
    oldestRef.current = oldest;
    void history
      .older()
      .then(() => {
        if (guard.isAlive()) setJump((j) => (j?.anchor === anchor ? { ...j, pages: j.pages + 1 } : j));
      })
      .catch(() => {
        if (guard.isAlive()) unavailable();
      });
  });
  // One step after each change of the list. A newer change takes the place of a step that waits.
  useEffect(() => {
    let waits = true;
    void Promise.resolve().then(() => {
      if (waits) goOn();
    });
    return () => {
      waits = false;
    };
  }, [jump, messages, hasMore, olderBusy]);

  return {
    /** The message is being looked for. */
    searching: jump !== null,
    /** Why the message cannot be shown. */
    notice,
    dismissNotice: () => setNotice(""),
    start,
    /** The list did not know the place yet: one more try, unless the person opened something else meanwhile. */
    onScrollToIndexFailed: (info: { index: number; averageItemLength: number }) =>
      position.showLater(info, guard.sameRequest()),
    /** The chat is refused: a late answer opens nothing. */
    drop() {
      requestRef.current++;
      setJump(null);
    },
  };
}
