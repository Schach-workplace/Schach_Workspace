// M7-T13: the people and the rules of one chat, and what this person may change. The server checks every change
// again; the rights here only decide which rows are shown.
import { useEffect, useRef, useState } from "react";
import { conversationParticipantNames } from "../../../../../shared/communication/identity";
import { membershipErrorText, ownerCandidates } from "../../../../../shared/communication/membership";
import { client, NativeApiError } from "../../../client";
import { useEverybody } from "../../meetings/useCompanyPeople";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { Conversation } from "../../shell/workspaceTypes";
import type { ConversationMember } from "../logic/conversationRights";
import { watchChatStep } from "../logic/ownChatSteps";

export type ChatRole = "owner" | "moderator" | "member" | "viewer";

/** The word at the end of a row. A member has none. */
export const ROLE_WORDS: Record<string, string> = {
  owner: "Owner",
  moderator: "Moderator",
  viewer: "Can only read",
};

type Meta = { conversation: Conversation; members: ConversationMember[]; permissions?: Conversation["permissions"] };

const words = (error: unknown) =>
  (error instanceof NativeApiError ? membershipErrorText(error.code) : undefined) ??
  ((error as Error).message || "That did not work. Try again.");

/** @param given the chat as the page knows it. @param onChanged lets the page read it again. */
export function useChatDetails(given: Conversation, onChanged: () => Promise<void>) {
  const w = useWorkspace();
  const company = `/companies/${w.company}`;
  const root = `${company}/conversations/${given.id}`;
  const [known, setKnown] = useState<{ root: string; meta: Meta } | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const working = useRef(false);

  useEffect(() => {
    let current = true;
    client
      .request<Meta>(root)
      .then((meta) => {
        if (!current) return;
        setKnown({ root, meta });
        setFailed(false);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [root, given.version, revision]);

  const meta = known?.root === root ? known.meta : null;
  const conversation: Conversation = meta
    ? { ...given, ...meta.conversation, permissions: meta.permissions ?? meta.conversation.permissions ?? given.permissions }
    : given;
  const members = (meta?.members ?? []).filter(({ active }) => active !== false);
  const people = w.work?.people ?? [];
  const me = w.session?.user.id ?? "";
  const colleagues = useEverybody(w.company, w.work?.people, me);
  const mine = members.find(({ userId }) => userId === me);
  const reader = w.work?.me.role === "viewer"; // of the whole company
  const direct = conversation.kind === "dm";
  const permissions = conversation.permissions as { manage?: boolean; leave?: boolean } | undefined;
  const manage = !reader && (permissions?.manage ?? ["owner", "moderator"].includes(mine?.role ?? ""));
  const owner = !reader && mine?.role === "owner";
  const companyViewers = new Set(people.filter(({ role }) => role === "viewer").map(({ id }) => id));

  /** Sends one change. Returns true when the server took it. */
  async function act(change: () => Promise<unknown>, after: () => Promise<unknown> = onChanged): Promise<boolean> {
    if (working.current) return false;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      await change();
      // The change is done: a page that cannot be read again must not say that it failed
      await after().catch(() => undefined);
      return true;
    } catch (cause) {
      setError(words(cause));
      return false;
    } finally {
      working.current = false;
      setBusy(false);
      setRevision((now) => now + 1);
    }
  }
  // The open chat keeps this page after a change that this person made
  const own = <T,>(version: number, sent: Promise<T>) => watchChatStep(`${root}:${me}`, version, sent);
  const change = (body: object) =>
    act(() => own(conversation.version, client.request(root, "PATCH", { expectedVersion: conversation.version, ...body })));
  const setMember = (expectedVersion: number, userId: string, role: string, active: boolean) =>
    own(expectedVersion, client.request(`${root}/members`, "POST", { expectedVersion, userId, active, role }));

  return {
    company: w.company,
    conversation,
    /** Empty until they are read. */
    members,
    ready: !!meta,
    /** The people could not be read. */
    failed: failed && !meta,
    retry: () => {
      setFailed(false);
      setRevision((now) => now + 1);
    },
    me,
    direct,
    names: conversationParticipantNames(conversation, people, members),
    rights: {
      manage: manage && !direct,
      /** Hands the chat to somebody else, and decides about forwarding. */
      owner: owner && !direct,
      forwarding: owner,
      archive: manage,
      leave: !direct && !!meta && permissions?.leave === true,
      block: direct && !!conversation.peerId,
      /** The company's leaders invite people from outside. */
      guests: ["founder", "ceo", "admin"].includes(w.work?.me.role ?? ""),
    },
    /** Who can own this chat next. */
    nextOwners: ownerCandidates(me, members).filter(({ userId }) => !companyViewers.has(userId)),
    /** Who is not in the chat yet, from the whole company. */
    others: colleagues.people.filter(({ id }) => !members.some(({ userId }) => userId === id)),

    busy,
    error,
    clearError: () => setError(""),
    setRole: (userId: string, role: ChatRole) => act(() => setMember(conversation.version, userId, role, true)),
    remove: ({ userId, role }: ConversationMember) => act(() => setMember(conversation.version, userId, role, false)),
    /** One after the other: each person changes the version of the chat. */
    add: (userIds: readonly string[]) =>
      act(async () => {
        let { version } = conversation;
        for (const [index, userId] of userIds.entries()) {
          if (index) version = (await client.request<Meta>(root)).conversation.version;
          await setMember(version, userId, "member", true);
        }
      }),
    leave: (transferTo?: string) =>
      act(() => client.request(`${root}/leave`, "POST", transferTo ? { transferTo } : {}), () => w.refresh()),
    archive: (archived: boolean) => change({ archived }),
    forward: (allowed: boolean) => change({ forwarding: allowed ? "selected" : "deny" }),
    block: (blocked: boolean) =>
      act(() => client.request(`${company}/communication/blocks`, "POST", { userId: conversation.peerId, blocked })),
    /** The direct chat with a person: the one that is there, or a new one. "" when that did not work. */
    async directChat(userId: string): Promise<string> {
      const there = w.conversations.find(({ kind, peerId }) => kind === "dm" && peerId === userId);
      if (there) return there.id;
      let made = "";
      await act(
        async () => {
          const body = { kind: "dm", public: false, participantIds: [userId] };
          made = (await client.request<{ id: string }>(`${company}/conversations`, "POST", body)).id;
        },
        () => w.refresh(),
      );
      return made;
    },
  };
}

export type ChatDetails = ReturnType<typeof useChatDetails>;
