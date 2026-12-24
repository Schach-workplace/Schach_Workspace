// M7-T02.1: what happens in the message box of a chat or a thread: the text with its draft, mentions and
// formats, sending, waiting without internet, and sending later. The draft itself is in
// shared/communication/drafts.ts, the waiting queue in shared/communication/offline.ts.
import * as Crypto from "expo-crypto";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import {
  editedMentionAll,
  editedMentions,
  insertMention,
  readMentionQuery,
  suggestedMentions,
} from "../../../../../shared/communication/mentions";
import { classifySendError, offlineStore } from "../../../../../shared/communication/offline";
import {
  applyRichFormat,
  insertAtSelection,
  messageBodyProblem,
  sanitizeRichInput,
  type RichFormat,
} from "../../../../../shared/communication/richText";
import {
  markDraftDurable,
  readDraft,
  subscribeDraft,
  writeDraft,
  type DraftScope,
} from "../../../conversationDrafts";
import { useOfflineStatus } from "../../shell/useWaitingItems";

/** The message box takes no more characters than this. */
export const COMPOSER_MAX_LENGTH = 20000;

export interface ComposerInput {
  body: string;
  clientMessageId: string;
  replyToId: string;
  mentionIds: string[];
  mentionAll: boolean;
  format?: string;
}
/** What the message box needs to know of a member of the chat. */
export interface ComposerMember {
  userId: string;
  active?: boolean;
  epoch?: number;
}
export interface ComposerOptions<When> {
  /** Without one the text is kept only as long as this message box. */
  scope?: DraftScope;
  /** The person may not write here. */
  disabled: boolean;
  /** The message that is answered. */
  reply: { id: string } | null;
  onClearReply?: () => void;
  onSend: (input: ComposerInput) => Promise<unknown>;
  members: readonly ComposerMember[];
  names: Record<string, string>;
  canMentionAll: boolean;
  /** The negotiated rich format (T021); absent against an older server. */
  format?: string;
  /**
   * T024: the draft may be kept on the device (where the tenant policy
   * allows) and sends can wait for a connection.
   */
  durable?: boolean;
  /** T027: sends the draft later. It is never queued offline. */
  onSchedule?: (input: ComposerInput, when: When) => Promise<void>;
}

export function useComposer<When = unknown>({
  scope: providedScope,
  disabled,
  reply,
  onClearReply,
  onSend,
  members,
  names,
  canMentionAll,
  format,
  durable = false,
  onSchedule,
}: ComposerOptions<When>) {
  const id = useId();
  const scope: DraftScope = providedScope ?? {
    serverOrigin: "local",
    companyId: "",
    userId: "",
    conversationId: id,
  };
  const state = useSyncExternalStore(subscribeDraft, () => readDraft(scope));
  const {
    body: draft,
    mentionIds: mentions,
    mentionAll: all,
    pendingPayload: pending,
    busy,
    error,
  } = state;
  const [caret, setCaret] = useState(draft.length);
  const [focused, setFocused] = useState(false);
  const [insertion, setInsertion] = useState<number>();
  const selection = useRef({ start: draft.length, end: draft.length });
  const mention = focused && !disabled && !busy && !pending ? readMentionQuery(draft, caret) : null;
  const suggestions = suggestedMentions(mention, members, names, scope.userId, mentions);
  const suggestEveryone =
    canMentionAll && !!mention && !all && "everyone".startsWith(mention.query.toLowerCase());

  function setBody(body: string) {
    const { start, end } = selection.current;
    const next = body.length - (draft.length - end);
    const caretAt =
      next >= start && body.startsWith(draft.slice(0, start)) && body.slice(next) === draft.slice(end)
        ? next
        : body.length;
    setInsertion(undefined);
    setCaret(caretAt);
    // Until the platform reports the new selection, toolbar edits use the caret.
    selection.current = { start: caretAt, end: caretAt };
    writeDraft(scope, {
      body,
      mentionIds: editedMentions(draft, body, mentions, names),
      mentionAll: editedMentionAll(draft, body, all),
    });
  }
  /** Replaces the draft after a toolbar edit and places the caret. */
  function replaceDraft(body: string, caretAt: number) {
    if (body.length > COMPOSER_MAX_LENGTH) return;
    writeDraft(scope, {
      body,
      mentionIds: editedMentions(draft, body, mentions, names),
      mentionAll: editedMentionAll(draft, body, all),
    });
    selection.current = { start: caretAt, end: caretAt };
    setCaret(caretAt);
    setInsertion(caretAt);
  }
  function applyFormat(kind: RichFormat) {
    const { start, end } = selection.current;
    const result = applyRichFormat(draft, start, end, kind);
    replaceDraft(result.body, result.end);
  }
  function insertEmoji(emoji: string) {
    const { start, end } = selection.current;
    const result = insertAtSelection(draft, start, end, emoji);
    replaceDraft(result.body, result.end);
  }
  /** Puts a suggested name into the text; without a userId it is "everyone". */
  function chooseMention(name: string, userId?: string) {
    if (!mention) return;
    const added = insertMention(draft, mention, name);
    if (added.body.length > COMPOSER_MAX_LENGTH) return;
    writeDraft(scope, {
      body: added.body,
      mentionIds: userId ? [...new Set([...mentions, userId])] : mentions,
      mentionAll: all || !userId,
    });
    selection.current = { start: added.caret, end: added.caret };
    setCaret(added.caret);
    setInsertion(added.caret);
  }

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const offline = useOfflineStatus();
  const { serverOrigin, companyId, userId, conversationId, threadRootId } = scope;
  useEffect(() => {
    if (durable)
      markDraftDurable({ serverOrigin, companyId, userId, conversationId, ...(threadRootId ? { threadRootId } : {}) });
  }, [durable, serverOrigin, companyId, userId, conversationId, threadRootId]);
  const memberEpoch = members.find((m) => m.userId === scope.userId)?.epoch;
  /** T024: this composer's sends can wait for a connection right now. */
  const queueable = () => durable && offlineStore.serves(scope);
  async function enqueue(frozen: ComposerInput, attempts = 0) {
    try {
      await offlineStore.enqueue(scope, frozen, { attempts, ...(memberEpoch ? { memberEpoch } : {}) });
      if (alive.current) onClearReply?.();
      return true;
    } catch (e) {
      writeDraft(scope, { error: (e as Error).message, busy: false });
      return false;
    }
  }

  const [scheduling, setScheduling] = useState<ComposerInput | null>(null);
  /** Freezes the draft to send it later, or shows what is wrong with it. */
  function prepareSchedule() {
    const body = format ? sanitizeRichInput(draft) : draft;
    const problem = messageBodyProblem(body, format ?? "");
    if (problem) {
      writeDraft(scope, { error: problem });
      return;
    }
    setScheduling({
      body,
      clientMessageId: Crypto.randomUUID(),
      replyToId: reply?.id ?? scope.threadRootId ?? "",
      mentionIds: [...mentions],
      mentionAll: all,
      ...(format ? { format } : {}),
    });
  }
  /** Rejects when the server refuses; the frozen draft then stays for another try. */
  async function schedule(when: When) {
    if (!scheduling || !onSchedule) return;
    await onSchedule(scheduling, when);
    setScheduling(null);
    writeDraft(scope, { body: "", mentionIds: [], mentionAll: false, replyToId: "", error: "" });
    if (alive.current) onClearReply?.();
  }

  async function send() {
    if (disabled || readDraft(scope).busy || !draft.trim()) return;
    // T021: a rich message drops hidden controls and is checked like the server.
    const body = format ? sanitizeRichInput(draft) : draft;
    const problem = pending ? "" : messageBodyProblem(body, format ?? "");
    if (problem) {
      writeDraft(scope, { error: problem });
      return;
    }
    const input = Object.freeze({
      ...(pending ?? {
        body,
        clientMessageId: Crypto.randomUUID(),
        replyToId: reply?.id ?? scope.threadRootId ?? "",
        mentionIds: mentions,
        mentionAll: all,
        ...(format ? { format } : {}),
      }),
      mentionIds: [...mentions],
    });
    // A retry uses its original selection even if directory input changed.
    const frozen = pending ?? input;
    // Offline, or behind earlier queued messages of this room: wait in line.
    if (!pending && queueable() && (offlineStore.offline || offlineStore.has(scope.conversationId))) {
      await enqueue(frozen as ComposerInput);
      return;
    }
    writeDraft(scope, {
      pendingPayload: frozen,
      replyToId: frozen.replyToId,
      busy: true,
      error: "",
    });
    // The frozen payload is on the device before the request leaves it, so a
    // crash can only resend the same client ID.
    if (queueable()) await offlineStore.persistNow();
    try {
      await onSend(frozen as ComposerInput);
      if (readDraft(scope).pendingPayload !== frozen) return;
      writeDraft(scope, {
        body: "",
        pendingPayload: null,
        mentionIds: [],
        mentionAll: false,
        replyToId: "",
        error: "",
        busy: false,
      });
      if (alive.current) onClearReply?.();
    } catch (e) {
      if (readDraft(scope).pendingPayload !== frozen) return;
      // No answer (connection lost): the same payload waits in the queue and
      // is sent under its client ID when the connection returns.
      if (queueable() && classifySendError(e) === "transient" && (await enqueue(frozen as ComposerInput, 1))) return;
      if (readDraft(scope).pendingPayload === frozen)
        writeDraft(scope, { error: (e as Error).message, busy: false });
    }
  }

  return {
    /** The chat or thread this text belongs to. */
    scope,
    body: draft,
    setBody,
    error,
    busy,
    /** A sent message has no answer yet. Only the same message can be sent again. */
    pending: !!pending,
    offline,
    focused,
    /** Where the field has to put the caret; undefined leaves it to the field. */
    selection: insertion === undefined ? undefined : { start: insertion, end: insertion },
    onFocus: () => {
      setCaret(draft.length);
      setFocused(true);
    },
    onBlur: () => setFocused(false),
    onSelectionChange: (next: { start: number; end: number }) => {
      selection.current = next;
      setInsertion(undefined);
      setCaret(next.start === next.end ? next.start : -1);
    },
    applyFormat,
    insertEmoji,
    suggestions,
    suggestEveryone,
    chooseMention,
    send,
    /** Gives up the message without an answer and lets the person edit its text. */
    returnToDraft: () => writeDraft(scope, { pendingPayload: null, error: "" }),
    /** The frozen message while its time is chosen. */
    scheduling,
    prepareSchedule,
    schedule,
    cancelSchedule: () => setScheduling(null),
  };
}
