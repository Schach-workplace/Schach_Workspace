// M7-T01.5: where the reader is in the list, what counts as read, and who has seen the own messages.
//
// Received and read stay apart. Received: the message is on this phone. Read: the newest messages are
// really on the screen, the list stands at its end and the app is in the foreground.
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { FlatList } from "react-native";
import {
  parseReceipts,
  ReceiptReporter,
  seenByEligible,
  type ReceiptsView,
} from "../../../../../shared/communication/receipts";
import { client } from "../../../client";
import { notificationsChanged } from "../../../notifications";
import { isRefused } from "../../shell/accessRule";
import type { Conversation, Message } from "../../shell/workspaceTypes";
import type { ConversationMember } from "./conversationRights";
import { chatPath, type OpenChat } from "./useSourceGuard";

/** A line of the list, newest first. Only messages have a number, calls have none. */
export interface ListEntry {
  id: string;
  sequence?: number;
}
/** Nearer to the end than this counts as at the end. */
const AT_END = 70;

/** The place of the reader in the list. The list is upside down: the newest message has offset zero. */
export function useReadPosition<Entry extends ListEntry>(chat: OpenChat, target = "") {
  const root = chatPath(chat);
  const { foreground } = chat;
  const listRef = useRef<FlatList<Entry>>(null);
  /** New messages that arrived while the reader looked at older ones. */
  const [newCount, setNewCount] = useState(0);
  const newestRef = useRef(0);
  const offsetRef = useRef(0);
  const askedOlderRef = useRef("");
  const viewedRef = useRef(0);
  const atEndRef = useRef(false);
  const followRef = useRef(!target);
  const draggedRef = useRef(false);
  const movingOlderRef = useRef(false);
  const sizeRef = useRef({ content: 0, viewport: 0 });
  useEffect(() => {
    offsetRef.current = 0;
    askedOlderRef.current = "";
  }, [root]);
  useLayoutEffect(() => {
    followRef.current = !target;
    draggedRef.current = false;
    movingOlderRef.current = false;
    atEndRef.current = false;
    viewedRef.current = 0;
    sizeRef.current.content = 0;
  }, [root, foreground, target]);

  function toNewest() {
    followRef.current = true;
    draggedRef.current = false;
    movingOlderRef.current = false;
    atEndRef.current = true;
    setNewCount(0);
  }

  return {
    listRef,
    newCount,
    /** The reader looks at older messages: do not jump to the newest one. */
    lookBack() {
      followRef.current = false;
      movingOlderRef.current = false;
    },
    /** The newest number in the list after a read. Own: this person wrote it, so the list goes to it. */
    arrived(latest: number, own = false) {
      const added = latest - newestRef.current;
      if (newestRef.current > 0 && !followRef.current && added > 0) {
        if (own) toNewest();
        else setNewCount((n) => n + added);
      }
      newestRef.current = latest;
    },
    reset() {
      newestRef.current = 0;
      setNewCount(0);
    },
    /** Shows one line in the middle of the screen. */
    show(index: number) {
      followRef.current = false;
      atEndRef.current = false;
      listRef.current?.scrollToIndex({ index, viewPosition: 0.5 });
    },
    /** The list has not measured this line yet: goes near it now, and to it after a moment if `valid` still says so. */
    showLater({ index, averageItemLength }: { index: number; averageItemLength: number }, valid: () => boolean) {
      listRef.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
      setTimeout(() => {
        if (valid()) listRef.current?.scrollToIndex({ index, viewPosition: 0.5 });
      }, 200);
    },
    /** Goes to the end when the reader follows the newest message. True: the reader is there. */
    settle(size: { content?: number; viewport?: number }, hasEntries: boolean) {
      Object.assign(sizeRef.current, size);
      const { content, viewport } = sizeRef.current;
      if (!hasEntries || !followRef.current || content <= 0 || viewport <= 0) return false;
      // The newest row is measured in the first window at native offset zero.
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
      if (offsetRef.current >= AT_END) return false;
      atEndRef.current = true;
      return true;
    },
    dragged() {
      draggedRef.current = true;
      followRef.current = false;
    },
    /** True: the reader is at the end. */
    scrolled(y: number) {
      const offset = Math.max(0, y);
      if (draggedRef.current && offset !== offsetRef.current) movingOlderRef.current = offset > offsetRef.current;
      offsetRef.current = offset;
      atEndRef.current = offset < AT_END;
      if (draggedRef.current) followRef.current = atEndRef.current;
      if (atEndRef.current) setNewCount(0);
      return atEndRef.current;
    },
    /** The reader scrolls up to the oldest loaded message. Each one asks for older ones only once. */
    asksOlder(oldest: string) {
      if (!movingOlderRef.current || atEndRef.current || askedOlderRef.current === oldest) return false;
      askedOlderRef.current = oldest;
      return true;
    },
    toNewest,
    view(entries: readonly Entry[]) {
      viewedRef.current = Math.max(0, ...entries.map((entry) => entry.sequence ?? 0));
    },
    /** The newest number that is really on the screen, or 0 while the reader is not at the end. */
    seen: () => (atEndRef.current ? viewedRef.current : 0),
  };
}

export interface ReceiptsOptions<Entry extends ListEntry> {
  chat: OpenChat;
  /** This phone at the server. Without one it reports nothing as received. */
  device: string;
  isAlive: () => boolean;
  history: {
    conversation: Conversation | null;
    members: ConversationMember[];
    mine: ConversationMember | undefined;
    messages: Message[];
    hasMore: boolean;
    olderBusy: boolean;
    accessKey: string;
    reload(): void;
    failed(e: Error): void;
    older(): Promise<void>;
    olderFailed(e: Error): void;
  };
  position: ReturnType<typeof useReadPosition<Entry>>;
  /** The list has at least one line. */
  hasEntries: boolean;
}

export function useReceipts<Entry extends ListEntry>({
  chat,
  device,
  isAlive,
  history,
  position,
  hasEntries,
}: ReceiptsOptions<Entry>) {
  const { company, conversation: selected, userId, foreground, onScreen = foreground } = chat;
  const root = chatPath(chat);
  const { conversation, members, mine, messages, accessKey } = history;

  // T017.01: this device's applied (delivered) watermark per room, coalesced
  // and monotonic. Delivery only: read stays on the legacy /read endpoint,
  // sent only while the latest messages are on screen in the foreground.
  const reporterRef = useRef<ReceiptReporter | null>(null);
  const deviceRef = useRef(device);
  useLayoutEffect(() => {
    deviceRef.current = device;
  }, [device]);
  useEffect(() => {
    if (!company || !userId) return;
    const reporter = new ReceiptReporter(async (update) => {
      const deviceId = deviceRef.current;
      // Without a registered device there is no delivery receipt: drop it.
      if (!deviceId || update.applied === undefined)
        throw Object.assign(Error("No device registration."), { status: 400 });
      return client.requestReceipt<{ applied: number; read: number }>(
        `/companies/${company}/connect/v2/receipts`,
        "POST",
        { deviceId, conversationId: update.conversationId, applied: update.applied },
      );
    });
    reporterRef.current = reporter;
    return () => {
      reporter.dispose();
      if (reporterRef.current === reporter) reporterRef.current = null;
    };
  }, [company, userId]);

  // T017.03/.04: receipt watermarks for own messages, refreshed when the
  // gateway says receipts this user may see changed.
  const [receipts, setReceipts] = useState<{ scope: string; view: ReceiptsView } | null>(null);
  const [asked, setAsked] = useState(0);
  const lastOwnSequence = messages.reduce(
    (n, m) => (m.senderId === userId && !m.removed ? Math.max(n, m.sequence) : n),
    0,
  );
  const seenByRoom = seenByEligible(conversation, members.filter((m) => m.active !== false).length);
  const allowed =
    seenByRoom && !!userId && !!conversation && conversation.id === selected && !conversation.postingBlocked;
  const scope = `${accessKey}:${conversation?.version}:${mine?.epoch}:${mine?.role}:${mine?.historyFromSequence}`;
  useEffect(() => {
    if (!allowed || !lastOwnSequence || !foreground) return;
    let current = true;
    client
      .requestReceipt<unknown>(root + "/receipts")
      .then((raw) => {
        if (current) setReceipts({ scope, view: parseReceipts(raw) });
      })
      .catch(() => {
        // Receipts are optional (older servers have no endpoint): none shown.
        if (current) setReceipts(null);
      });
    return () => {
      current = false;
    };
  }, [root, scope, allowed, lastOwnSequence, asked, foreground]);

  const readSentRef = useRef(0);
  /** Tells the server what was read, if the newest message is really on the screen. */
  async function acknowledge() {
    const sequence = position.seen();
    if (!isAlive() || !onScreen || sequence <= Math.max(readSentRef.current, mine?.readSequence ?? 0)) return;
    readSentRef.current = sequence;
    try {
      await client.request(root + "/read", "POST", { sequence });
      notificationsChanged(); // T026: the icon badge follows the read.
    } catch (e) {
      readSentRef.current = mine?.readSequence ?? 0;
      // Refused: the read of the room says if the room is gone or only this mark.
      if (isRefused(e)) history.reload();
      else history.failed(e as Error);
    }
  }
  // Back in the app the list tells nothing new: what came in the meantime and stands on the screen is read now.
  const backOnScreen = useEffectEvent(() => void acknowledge());
  useEffect(() => {
    if (onScreen) backOnScreen();
  }, [onScreen]);
  // A list keeps the first handler for the visible lines: it must reach the newest state from there.
  const viewRef = useRef<(entries: Entry[]) => void>(() => {});
  useLayoutEffect(() => {
    viewRef.current = (entries) => {
      position.view(entries);
      void acknowledge();
    };
  });
  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: { item: Entry }[] }) => viewRef.current(viewableItems.map(({ item }) => item)),
    [],
  );
  function settle(size: { content?: number; viewport?: number }) {
    if (position.settle(size, hasEntries)) void acknowledge();
  }

  return {
    /** For the signs at the own messages. Null: show none. */
    receiptView: allowed && foreground && receipts?.scope === scope ? receipts.view : null,
    lastOwnSequence,
    /** People in this chat can see who has read a message. */
    seenByRoom,
    /** Everything up to this number is on this phone. */
    applied: (sequence: number) => reporterRef.current?.note(selected, { applied: sequence }),
    /** Reads again who has seen what. */
    refresh: () => setAsked((n) => n + 1),
    forget: () => setReceipts(null),
    /** The button "n new messages". */
    showNewest() {
      position.toNewest();
      settle({});
    },
    /** What the list tells while the reader scrolls. */
    list: {
      onViewableItemsChanged,
      onLayout: (e: { nativeEvent: { layout: { height: number } } }) =>
        settle({ viewport: e.nativeEvent.layout.height }),
      onContentSizeChange: (_width: number, height: number) => settle({ content: height }),
      onScrollBeginDrag: () => position.dragged(),
      onScroll(e: { nativeEvent: { contentOffset: { y: number } } }) {
        if (position.scrolled(e.nativeEvent.contentOffset.y)) void acknowledge();
      },
      onEndReached() {
        const oldest = messages[0]?.id;
        if (oldest && history.hasMore && !history.olderBusy && position.asksOlder(oldest))
          void history.older().catch(history.olderFailed);
      },
    },
  };
}
