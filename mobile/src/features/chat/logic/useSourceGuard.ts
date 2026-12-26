// M7-T01.2: keeps late answers out, and lets go of messages that were changed or removed.
//
// A person picks a message (to answer it, to open its actions, to make a task of it) or opens a thread. When
// the message is edited, removed or no longer allowed, everything that was built on the old one closes, and
// a request that started before the change is thrown away.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ConversationHistory } from "../../../../../shared/communication/history";
import { client } from "../../../client";
import { clearDraftSources } from "../../../conversationDrafts";
import type { Message } from "../../shell/workspaceTypes";

/** The chat that is open now. Every hook of a conversation takes it. */
export interface OpenChat {
  company: string;
  conversation: string;
  userId: string;
  /** The data may show, also while the person is away for a short time. */
  foreground: boolean;
  /** The app is really on the screen: only then something counts as read. Without it: the same as foreground. */
  onScreen?: boolean;
  /** Changes with the access of this person. */
  policyEpoch?: number;
}
export const chatPath = ({ company, conversation }: Pick<OpenChat, "company" | "conversation">) =>
  `/companies/${company}/conversations/${conversation}`;

/** What a message was picked for. */
export type Purpose = "reply" | "actions" | "controls" | "publication" | "conversion" | "recordSource";
type Picked = Record<Purpose, Message | null>;
const NOTHING: Picked = {
  reply: null, actions: null, controls: null, publication: null, conversion: null, recordSource: null,
};

export type SourceGuard = ReturnType<typeof useSourceGuard>;

export function useSourceGuard(chat: OpenChat) {
  const { company, conversation, userId, foreground } = chat;
  const root = chatPath(chat);
  const [picked, setPicked] = useState(NOTHING);
  const [sourceEpoch, setSourceEpoch] = useState(0);
  /** The loaded messages. A new history makes every request of the old one too late. */
  const engineRef = useRef<ConversationHistory<Message> | null>(null);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);
  const ownerRef = useRef({ root, foreground, generation: client.generation });
  const requestRef = useRef(0);
  const pendingRef = useRef(new Set<string>());
  const changesRef = useRef({ revision: 0, versions: new Map<string, number>() });
  useLayoutEffect(() => {
    ownerRef.current = { root, foreground, generation: client.generation };
    requestRef.current++;
    pendingRef.current = new Set();
    changesRef.current = { revision: 0, versions: new Map() };
  }, [root, foreground]);

  /** The page is still on the screen. */
  const isAlive = () => aliveRef.current;
  /** The page is still on the screen and shows this chat. */
  const isSameChat = () => aliveRef.current && ownerRef.current.root === root;
  /** Also the app is in the foreground and the sign-in is the same. */
  const isCurrent = () =>
    isSameChat() && ownerRef.current.foreground && ownerRef.current.generation === client.generation;

  /** For a request of the chat: true as long as the chat was not left and opened again. */
  function sameOpening() {
    const opening = ownerRef.current;
    return () => isCurrent() && opening === ownerRef.current;
  }
  /** True as long as no other message was opened after this one. */
  function sameRequest() {
    const request = requestRef.current;
    return () => isCurrent() && request === requestRef.current;
  }

  /**
   * For a request about one message. The answer counts only if no other message was opened, and if neither
   * this message nor one inside the answer changed since the request left.
   */
  function beginSource(id: string, knownRoot = "") {
    const request = ++requestRef.current;
    const opening = ownerRef.current;
    const history = engineRef.current;
    const launched = changesRef.current.revision;
    const requested = [id, knownRoot].filter(Boolean);
    pendingRef.current = new Set(requested);
    return (result?: { root: Message; messages: Message[] }) => {
      if (
        !isCurrent() ||
        opening !== ownerRef.current ||
        history !== engineRef.current ||
        request !== requestRef.current
      )
        return false;
      const dependencies = result
        ? [
            ...requested,
            result.root.id,
            result.root.replyToId,
            ...result.messages.flatMap((m) => [m.id, m.replyToId]),
          ]
        : requested;
      return dependencies.every((source) => !source || (changesRef.current.versions.get(source) ?? 0) <= launched);
    };
  }
  /** The person closed what was asked for: a late answer opens nothing. */
  function cancelSource() {
    requestRef.current++;
    pendingRef.current.clear();
  }

  /**
   * The history tells which messages changed. `created` names the new ones: a new message closes nothing by
   * itself, only if the picked one is older than the loaded one. `thread` holds the messages of the open thread.
   * Gives back the messages that are really out of date, and if nothing on the screen depends on them.
   */
  function resetSources(changed: string[], created: ReadonlySet<string> | undefined, thread: readonly Message[]) {
    let ids = changed;
    let untouched = false;
    if (created) {
      const dependencies = [...Object.values(picked).filter((m) => m !== null), ...thread];
      const invalid = changed.filter((id) => !created.has(id));
      for (const dependency of dependencies) {
        const fresh = engineRef.current?.messages.find((m) => m.id === dependency.id);
        if (fresh && (fresh.removed || fresh.revision !== dependency.revision)) invalid.push(dependency.id);
      }
      ids = [...new Set(invalid)];
      untouched = !dependencies.some((m) => ids.includes(m.id));
    }
    if (ids.length) {
      const revision = ++changesRef.current.revision;
      for (const id of ids) changesRef.current.versions.set(id, revision);
    }
    if (ids.some((id) => pendingRef.current.has(id))) cancelSource();
    clearDraftSources(company, userId, conversation, ids);
    if (ids.length) {
      setSourceEpoch((n) => n + 1);
      setPicked((now) => {
        const lost = (Object.keys(now) as Purpose[]).filter((purpose) => ids.includes(now[purpose]?.id ?? ""));
        return lost.length ? { ...now, ...Object.fromEntries(lost.map((purpose) => [purpose, null])) } : now;
      });
    }
    return { ids, untouched };
  }

  /** Picks a message for a purpose. Null lets go of it. */
  const pick = (purpose: Purpose, message: Message | null) => setPicked((now) => ({ ...now, [purpose]: message }));
  /** The chat is refused: nothing of it stays. */
  function dropSources() {
    cancelSource();
    setPicked(NOTHING);
  }

  return {
    root,
    engineRef,
    picked,
    /** Counts up when a message changed, so that parts built on messages read again. */
    sourceEpoch,
    pick,
    isAlive,
    isSameChat,
    isCurrent,
    sameOpening,
    sameRequest,
    beginSource,
    cancelSource,
    resetSources,
    dropSources,
  };
}
