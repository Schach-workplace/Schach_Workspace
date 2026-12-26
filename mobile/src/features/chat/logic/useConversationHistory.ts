// M7-T01.3: the messages of one chat: first load, only the changes after that, older pages, and what
// happens when the server does not accept the old position or refuses the chat.
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ConversationHistory,
  replayRecovery,
  type HistoryCheckpoint,
} from "../../../../../shared/communication/history";
import type { CallKind } from "../../../../../shared/communication/meetings";
import { client } from "../../../client";
import {
  clearConversationDrafts,
  readDraft,
  readHistoryPosition,
  readReplayCheckpoint,
  writeHistoryPosition,
  writeReplayCheckpoint,
  type DraftScope,
} from "../../../conversationDrafts";
import { isRefused, notAvailableText } from "../../shell/accessRule";
import { savedData } from "../../shell/savedData";
import type { Conversation, Message } from "../../shell/workspaceTypes";
import type { ConversationMember } from "./conversationRights";
import { areOwnChatSteps } from "./ownChatSteps";
import type { OpenChat, SourceGuard } from "./useSourceGuard";

/** One call of the chat, shown between the messages. */
export interface ConversationCall {
  id: string;
  kind: CallKind;
  state: string;
  /** T028 canonical phase; absent on rows written before it. */
  phase?: string;
  createdBy: string;
  createdAt: string;
  answered?: boolean;
  declined?: boolean;
  /** T034: "huddle" or "voice_room" for a session that rang nobody. */
  mode?: string;
  meeting?: boolean;
  meetingId?: string;
  occurrenceId?: string;
}

/** What the other parts of the page must do when the history tells something. */
export interface HistoryEvents {
  /** These messages are new, changed or gone. Called before the page shows it. */
  sourcesChanged(ids: string[], created?: ReadonlySet<string>): void;
  /** Everything up to this number is on this phone (received, not read). */
  applied(sequence: number): void;
  /** The server refused the chat: nothing of it may stay on the screen. */
  roomClosed(): void;
}

export interface HistoryOptions {
  chat: OpenChat;
  guard: SourceGuard;
  /** The place of the reader in the list. */
  position: {
    /** The reader looks at older messages: do not jump to the newest one. */
    lookBack(): void;
    /** The newest number in the list, and if this person wrote it. */
    arrived(latest: number, own: boolean): void;
    reset(): void;
  };
  /** The access of this person changed: what other pages hold of it must go too. */
  onBoundary: () => void;
}

const NO_CALLS: ConversationCall[] = [];
const NO_EVENTS: HistoryEvents = { sourcesChanged() {}, applied() {}, roomClosed() {} };

export type LoadedHistory = ReturnType<typeof useConversationHistory>;

export function useConversationHistory({ chat, guard, position, onBoundary }: HistoryOptions) {
  const { company, conversation: selected, userId, foreground, policyEpoch } = chat;
  const { root, engineRef } = guard;
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [members, setMembers] = useState<ConversationMember[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [olderBusy, setOlderBusy] = useState(false);
  const [error, setError] = useState("");
  const [callHistory, setCallHistory] = useState<{ key: string; calls: ConversationCall[] }>();
  /** Names the chat together with the person and the access. */
  const accessKey = `${root}:${userId}:${policyEpoch}`;
  const draftScope = useMemo<DraftScope>(
    () => ({ serverOrigin: client.endpoint, companyId: company, userId, conversationId: selected }),
    [company, userId, selected],
  );
  const eventsRef = useRef<HistoryEvents>(NO_EVENTS);
  const laneRef = useRef<Promise<void> | null>(null);
  const knownRef = useRef<{ epoch: number; role: string; version: number; historyFromSequence: number } | null>(null);
  // The room that already had its one immediate re-snapshot after a replay
  // rejection (T016.04); "" when none. Reset on success, on any other
  // failure, and when the room is left (room change or background).
  const resnapshotRef = useRef("");

  function dropEngine() {
    engineRef.current?.dispose();
    engineRef.current = null;
  }

  async function update() {
    if (!selected || !foreground) return;
    const valid = guard.sameOpening();
    const meta = await client.request<{
      conversation: Conversation;
      members: ConversationMember[];
      permissions?: Conversation["permissions"];
    }>(root);
    if (!valid()) return;
    // T019: the server's room permissions travel with the conversation.
    const fresh = meta.permissions ? { ...meta.conversation, permissions: meta.permissions } : meta.conversation;
    const me = meta.members.find((m) => m.userId === userId);
    const now = {
      epoch: me?.epoch ?? 0,
      role: me?.role ?? "",
      version: fresh.version,
      historyFromSequence: me?.historyFromSequence ?? 0,
    };
    const old = knownRef.current;
    const policyKey = JSON.stringify([fresh.version, me?.epoch, me?.role, me?.historyFromSequence]);
    const sameRights =
      !!old && old.epoch === now.epoch && old.role === now.role && old.historyFromSequence === now.historyFromSequence;
    if (sameRights && old.version !== now.version && (await areOwnChatSteps(`${root}:${userId}`, old.version, now.version))) {
      if (!valid()) return;
      // This person changed the chat and has the same rights in it. The messages are read again for the new version,
      // and the open page and the typed text stay
      dropEngine();
      writeReplayCheckpoint(draftScope, "", null);
      writeHistoryPosition(draftScope, { policyKey });
    } else if (old && (!sameRights || old.version !== now.version)) {
      if (!valid()) return;
      clearConversationDrafts(company, userId, selected);
      void savedData.remove("chat", selected);
      dropEngine();
      setMessages([]);
      setConversation(null);
      onBoundary();
      return;
    }
    const savedPosition = readHistoryPosition(draftScope);
    if (savedPosition?.policyKey && savedPosition.policyKey !== policyKey)
      clearConversationDrafts(company, userId, selected);
    writeHistoryPosition(draftScope, { policyKey });
    knownRef.current = now;
    let engine = engineRef.current;
    if (!engine) {
      const created: ConversationHistory<Message> = new ConversationHistory<Message>(
        (path) => (path.endsWith("/thread") ? client.requestThread(root + path) : client.request(root + path)),
        (ids, fromNew) => {
          if (!valid()) return;
          eventsRef.current.sourcesChanged(ids, fromNew);
          const newest = created.messages.at(-1);
          position.arrived(newest?.sequence ?? 0, newest?.senderId === userId);
          setMessages([...created.messages]);
          setHasMore(created.hasMore);
          const replyId = readDraft(draftScope).replyToId;
          const restored = created.messages.find((m) => m.id === replyId && !m.removed);
          if (restored) guard.pick("reply", restored);
        },
        { resolveSources: true },
      );
      engine = created;
      engineRef.current = created;
      // T016.03: resume from the applied checkpoint (memory only) when the
      // room policy is unchanged; the server re-validates its cursor.
      const saved = readReplayCheckpoint<HistoryCheckpoint<Message>>(draftScope, policyKey);
      if (saved) await engine.resume(saved);
      else await engine.bootstrap();
    } else await engine.sync();
    if (!valid()) return;
    writeReplayCheckpoint(draftScope, policyKey, engine.checkpoint());
    // T017.01: everything applied here is delivered to this device; it is
    // not read until it is viewed.
    const applied = engine.messages.reduce((n, m) => Math.max(n, m.sequence), 0);
    if (applied > 0) eventsRef.current.applied(applied);
    resnapshotRef.current = "";
    setConversation(fresh);
    setMembers(meta.members);
    setError("");
    await client
      .request<{ calls: ConversationCall[] }>(root + "/calls?history=1")
      .then(({ calls }) => {
        if (valid()) setCallHistory({ key: accessKey, calls: calls ?? [] });
      })
      .catch(() => {});
  }

  /** Reads what is new. Several callers at the same time share one read. */
  function load() {
    if (laneRef.current) return laneRef.current;
    const read = update();
    laneRef.current = read;
    void read
      .finally(() => {
        if (laneRef.current === read) laneRef.current = null;
      })
      // Also when a sheet or the composer asked for this read.
      .catch((e: Error) => {
        if (isRefused(e)) failed(e);
      });
    return read;
  }
  /** Reads what is new and shows a failure on the page. */
  function reload() {
    if (guard.isCurrent()) void load().catch(failed);
  }

  /** The room is refused or gone for this person: nothing of it stays (G-SHELL-C08). */
  function dropRoom() {
    clearConversationDrafts(company, userId, selected);
    void savedData.remove("chat", selected);
    dropEngine();
    knownRef.current = null;
    resnapshotRef.current = "";
    guard.dropSources();
    position.reset();
    setConversation(null);
    setMessages([]);
    setMembers([]);
    setCallHistory(undefined);
    setHasMore(false);
    eventsRef.current.roomClosed();
  }

  /** A read of the chat failed. */
  function failed(e: Error) {
    if (!guard.isCurrent()) return;
    if (isRefused(e)) {
      dropRoom();
      setError(notAvailableText);
      return;
    }
    const recovery = replayRecovery(e);
    if (recovery === "snapshot") {
      // Position only (expired, gap, too far behind, signature or key
      // mismatch): the read was authorized, so drafts and the view stay.
      dropEngine();
      writeReplayCheckpoint(draftScope, "", null);
    } else if (recovery === "boundary") {
      // An authorization boundary (another user, session or company,
      // rejoin, access or policy change): clear, then snapshot now.
      clearConversationDrafts(company, userId, selected);
      void savedData.remove("chat", selected);
      dropEngine();
      setConversation(null);
      setMessages([]);
      onBoundary();
    }
    if (!recovery) resnapshotRef.current = "";
    else if (resnapshotRef.current !== selected) {
      resnapshotRef.current = selected;
      setTimeout(reload, 0);
      return;
    }
    setError(e.message);
  }
  /** One thread or message is refused. The room itself is judged by its own read. */
  function sourceFailed(e: Error) {
    if (!isRefused(e)) failed(e);
    else if (guard.isCurrent()) setError(e.message);
  }

  async function older() {
    if (olderBusy) return;
    position.lookBack();
    setOlderBusy(true);
    try {
      await engineRef.current?.older();
    } finally {
      if (guard.isAlive()) setOlderBusy(false);
    }
  }
  /** Older messages could not be read: the messages on the screen stay. */
  function olderFailed(e: Error) {
    if (isRefused(e)) failed(e);
    else setError(e.message);
  }

  /** The live connection cannot say what changed: check everything that is loaded. */
  function refetch() {
    setMessages([]);
    setConversation(null);
    void engineRef.current?.reconcileLoadedRange().then(reload).catch(failed);
  }
  /** The chat is left or the app goes to the background. The next opening starts new. */
  function leave() {
    dropEngine();
    laneRef.current = null;
    knownRef.current = null;
    resnapshotRef.current = "";
  }

  return {
    conversation,
    members,
    /** The own row in the list of members. */
    mine: members.find((m) => m.userId === userId),
    /** Oldest first. */
    messages,
    calls: foreground && callHistory?.key === accessKey ? callHistory.calls : NO_CALLS,
    hasMore,
    olderBusy,
    error,
    setError,
    accessKey,
    draftScope,
    eventsRef,
    load,
    reload,
    failed,
    sourceFailed,
    older,
    olderFailed,
    refetch,
    leave,
    /** The rights that a sheet was opened with still hold. */
    isStill: (version: number, role: string, epoch: number | undefined) =>
      guard.isCurrent() &&
      knownRef.current?.version === version &&
      knownRef.current.role === role &&
      knownRef.current.epoch === epoch,
  };
}

/** Tells the other parts of the page. Call it after all of them exist. */
export function useHistoryEvents({ eventsRef }: Pick<LoadedHistory, "eventsRef">, events: HistoryEvents) {
  useLayoutEffect(() => {
    eventsRef.current = events;
  });
}
