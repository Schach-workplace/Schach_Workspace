// M7-T02.5: what a person can do with one message: edit, remove, save with a reminder, share, react and pin.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Share } from "react-native";
import { messageEdit } from "../../../../../shared/communication/messageEdit";
import { messageLink } from "../../../../../shared/communication/messageLink";
import {
  STALE_INTERACTIONS,
  reactionName,
  reactionSummaries,
  toggleReaction,
  type MessageInteractions,
  type ReactionSummary,
} from "../../../../../shared/communication/reactions";
import {
  applyRichFormat,
  insertAtSelection,
  messageBodyProblem,
  messageMentionTargets,
  messagePlainText,
  type RichFormat,
} from "../../../../../shared/communication/richText";
import { roomAllows } from "../../../../../shared/communication/spaces";
import { client } from "../../../client";
import type { Conversation, Message } from "../../shell/workspaceTypes";

/** The field for the edited text takes no more characters than this, like the message box. */
export const EDIT_MAX_LENGTH = 20000;

const messagePath = (root: string, id: string) => `${root}/messages/${id}`;
const readInteractions = async (path: string) => client.request<MessageInteractions>(`${path}/interactions`);

/**
 * T019 (review item 6): in an announcement channel readers may not send
 * (or edit), but may react and remove their own earlier messages. The
 * server's room permissions decide; older servers omit react/removeOwn.
 */
export function messageRights({
  conversation,
  message,
  members,
  me,
  companyRole,
}: {
  conversation: Pick<Conversation, "archived" | "postingBlocked" | "permissions">;
  message: Pick<Message, "senderId" | "automation"> | null;
  members: readonly { userId: string; role: string }[];
  me: string | undefined;
  companyRole: string | undefined;
}) {
  const role = members.find((m) => m.userId === me)?.role;
  const readOnly =
    companyRole === "viewer" || role === "viewer" || conversation.archived || !!conversation.postingBlocked;
  const { permissions } = conversation;
  const canSend = !readOnly && roomAllows(permissions, "post");
  /** Owners and moderators look after the chat. */
  const canManage = companyRole !== "viewer" && ["owner", "moderator"].includes(role ?? "");
  const own = !!message && message.senderId === me;
  return {
    canManage,
    // T050: a workflow's words cannot be rewritten, only removed.
    canEdit: own && canSend && !message?.automation,
    canRemove: own && !readOnly && roomAllows(permissions, "removeOwn"),
    canReact: !readOnly && roomAllows(permissions, "react"),
    canPin: canManage && canSend,
  };
}

export interface MessageActionsOptions {
  company: string;
  conversationId: string;
  /** null: no message is chosen. `act` still works for the chat itself. */
  message: Message | null;
  /** The negotiated rich format (T021); absent against an older server. */
  format?: string;
  names: Record<string, string>;
  /** Reads the chat again after a change. */
  onRefresh: () => Promise<void>;
  /** The change is done. */
  onDone: () => void;
  onError: (message: string) => void;
}

export function useMessageActions({
  company,
  conversationId,
  message,
  format,
  names,
  onRefresh,
  onDone,
  onError,
}: MessageActionsOptions) {
  const root = `/companies/${company}/conversations/${conversationId}`;
  const [text, setText] = useState(message?.body ?? "");
  /** Where the field has to put the caret; undefined leaves it to the field. */
  const [caret, setCaret] = useState<{ start: number; end: number }>();
  const selection = useRef({ start: text.length, end: text.length });
  function change(result: { body: string; end: number }) {
    if (result.body.length > EDIT_MAX_LENGTH) return;
    setText(result.body);
    selection.current = { start: result.end, end: result.end };
    setCaret({ start: result.end, end: result.end });
  }

  /** Sends one change, reads the chat again and ends. A failure keeps everything open. */
  async function act(path: string, body: unknown, method = "POST") {
    try {
      await client.request(path, method, body);
      await onRefresh();
      onDone();
    } catch (e) {
      onError((e as Error).message);
    }
  }
  const patch = (target: Message, body: unknown) => act(messagePath(root, target.id), body, "PATCH");
  const save = async (body: { saved: boolean; remindAt?: string }) => {
    if (message) await act(messagePath(root, message.id) + "/save", body);
  };
  /** T021.03: share through the system sheet (copy is one of its targets). */
  async function share(words: string) {
    if (!words) return;
    try {
      await Share.share({ message: words });
    } catch (e) {
      onError((e as Error).message);
    }
  }

  return {
    /** The path of the chat on the server. */
    root,
    act,
    text,
    setText,
    selection: caret,
    onSelectionChange: (next: { start: number; end: number }) => {
      selection.current = next;
      setCaret(undefined);
    },
    applyFormat: (kind: RichFormat) =>
      change(applyRichFormat(text, selection.current.start, selection.current.end, kind)),
    insertEmoji: (emoji: string) =>
      change(insertAtSelection(text, selection.current.start, selection.current.end, emoji)),
    /** Saves the edited text. The server refuses it when the message changed meanwhile. */
    saveEdit: async () => {
      if (!message) return;
      const payload = messageEdit(message, text, format, names);
      const problem = messageBodyProblem(payload.body, format ?? message.format ?? "");
      if (problem) {
        onError(problem);
        return;
      }
      await patch(message, payload);
    },
    /** Removes the message for everyone. Ask the person first. */
    remove: async () => {
      if (message) await patch(message, { expectedRevision: message.revision, removed: true });
    },
    /** Saves the message for this person only, with a reminder at a time with its offset. */
    saveWithReminder: (remindAt: string) => save({ saved: true, remindAt }),
    unsave: () => save({ saved: false }),
    shareText: async () => {
      if (!message) return;
      await share(
        messagePlainText(message.body, {
          format: message.format,
          mentions: messageMentionTargets(message, names),
        }),
      );
    },
    /** The link holds only IDs. Opening it needs the right to read the chat. */
    shareLink: async () => {
      if (!message) return;
      await share(messageLink(client.endpoint, { companyId: company, conversationId, messageId: message.id }));
    },
  };
}

/**
 * Connect 2.0 T011 (C10): the reactions and the pin of one message. A change
 * shows at once and goes back when the server refuses it; then everything is
 * read back from the server.
 *
 * @param root `/companies/{cid}/conversations/{id}`
 */
export function useMessageReactions(root: string, message: { id: string; revision: number }) {
  const path = messagePath(root, message.id);
  const [reactions, setReactions] = useState<ReactionSummary[] | null>(null);
  const [pinned, setPinned] = useState(false);
  const [revision, setRevision] = useState(message.revision);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [stale, setStale] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  function show(result: MessageInteractions) {
    setReactions(reactionSummaries(result.reactions));
    setPinned(result.pinned);
    // Pin with the server's revision so an edit while the sheet is open does
    // not turn a pin into a stale-revision conflict.
    setRevision(typeof result.revision === "number" ? result.revision : message.revision);
    setLoadError("");
    setStale(false);
  }
  async function load() {
    const result = await readInteractions(path);
    if (alive.current) show(result);
  }
  function retryLoad() {
    setLoadError("");
    load().catch((e: Error) => alive.current && setLoadError(e.message));
  }
  // Another message in the same place starts with its own revision.
  const [shownPath, setShownPath] = useState(path);
  if (shownPath !== path) {
    setShownPath(path);
    setRevision(message.revision);
    setLoadError("");
  }
  const showFirst = useEffectEvent(show);
  useEffect(() => {
    let wanted = true;
    readInteractions(path)
      .then((result) => {
        if (wanted) showFirst(result);
      })
      .catch((e: Error) => {
        if (wanted) setLoadError(e.message);
      });
    return () => {
      wanted = false;
    };
  }, [path]);

  async function change(target: string, body: unknown, optimistic: () => void, done: string) {
    const previous = { reactions, pinned };
    let fine = true;
    setBusy(true);
    setError("");
    optimistic();
    try {
      await client.request(target, "POST", body);
      if (alive.current) setAnnouncement(done);
    } catch (e) {
      if (!alive.current) return false;
      fine = false;
      setReactions(previous.reactions);
      setPinned(previous.pinned);
      setError((e as Error).message);
    }
    // Server state is authoritative: it includes other people's changes.
    try {
      await load();
    } catch {
      fine = false;
      if (alive.current) {
        setStale(true);
        setAnnouncement(STALE_INTERACTIONS);
      }
    }
    if (alive.current) setBusy(false);
    return fine;
  }

  return {
    /** null until the server answered. */
    reactions,
    pinned,
    busy,
    /** Adds the reaction, or takes your own back. false: there is a problem to tell. */
    react: ({ emoji, reacted }: ReactionSummary) => {
      const name = reactionName(emoji);
      return change(
        `${path}/reactions`,
        { emoji, active: !reacted },
        () => setReactions((rows) => rows && toggleReaction(rows, emoji)),
        reacted ? `${name} reaction removed.` : `${name} reaction added.`,
      );
    },
    togglePin: () =>
      change(
        `${path}/pin`,
        { pinned: !pinned, expectedRevision: revision },
        () => setPinned(!pinned),
        pinned ? "Message unpinned." : "Message pinned.",
      ),
    /** Why there are no reactions to show. */
    loadError,
    retryLoad,
    /** Why the last change did not work, or that the numbers may be old. */
    problem: [error, stale ? STALE_INTERACTIONS : ""].filter(Boolean).join(". "),
    /** What a screen reader says after a change. */
    announcement,
  };
}
