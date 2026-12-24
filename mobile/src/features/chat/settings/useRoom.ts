// M7-T20: one chat for its settings pages: its facts, its people and what this person may change. The server
// checks every change again.
import { useCallback, useEffect, useState } from "react";
import { conversationParticipantNames } from "../../../../../shared/communication/identity";
import { client } from "../../../client";
import { isRefused } from "../../shell/accessRule";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { Conversation } from "../../shell/workspaceTypes";
import { conversationFlags, type ConversationMember } from "../logic/conversationRights";

type Meta = { conversation: Conversation; members: ConversationMember[]; permissions?: Conversation["permissions"] };
type Known = { root: string; meta: Meta | null; state: "ready" | "failed" | "gone" };

export const LEADERS = ["founder", "ceo", "admin"];

export function useRoom(id: string) {
  const w = useWorkspace();
  const { company, foreground } = w;
  const root = `/companies/${company}/conversations/${encodeURIComponent(id)}`;
  const [known, setKnown] = useState<Known | null>(null);

  const read = useCallback(async (): Promise<Known> => {
    try {
      const meta = await client.request<Meta>(root);
      return { root, meta, state: "ready" };
    } catch (error) {
      return { root, meta: null, state: isRefused(error) ? "gone" : "failed" };
    }
  }, [root]);
  // What is known stays when a later read gets no answer
  const take = useCallback(
    (next: Known) => setKnown((old) => (next.state === "failed" && old?.root === next.root && old.meta ? old : next)),
    [],
  );

  useEffect(() => {
    if (!foreground || !id) return;
    let current = true;
    void read().then((next) => {
      if (current) take(next);
    });
    return () => {
      current = false;
    };
  }, [foreground, id, read, take]);

  const now = known?.root === root ? known : null;
  const meta = now?.meta ?? null;
  const conversation = meta
    ? { ...meta.conversation, permissions: meta.permissions ?? meta.conversation.permissions }
    : null;
  const members = (meta?.members ?? []).filter(({ active }) => active !== false);
  const people = w.work?.people ?? [];
  const me = w.session?.user.id ?? "";
  const mine = members.find(({ userId }) => userId === me);
  const reader = w.work?.me.role === "viewer"; // of the whole company
  const role = mine?.role ?? "";
  return {
    company,
    root,
    me,
    state: id ? (now?.state ?? ("loading" as const)) : ("gone" as const),
    conversation,
    members,
    mine,
    people,
    names: conversationParticipantNames(conversation, people, members),
    timeZone: w.work?.company.timezone || "UTC",
    companyRole: w.work?.me.role,
    flags: conversationFlags(conversation?.permissions),
    reader,
    /** Owner or moderator of this chat. */
    manage: !reader && (conversation?.permissions?.manage ?? ["owner", "moderator"].includes(role)),
    /** Only the owner decides about forwarding and export. */
    owner: !reader && role === "owner",
    /** Reads the chat again. True when the new state is here. */
    reload: async (): Promise<boolean> => {
      const next = await read();
      take(next);
      return next.state === "ready";
    },
    /** Sends a change of the state that this person saw. */
    patch: (body: Record<string, unknown>, expectedVersion = conversation?.version) =>
      client.request(root, "PATCH", { expectedVersion, ...body }),
  };
}
export type Room = ReturnType<typeof useRoom>;
/** A chat that was read. */
export type ReadyRoom = Room & { conversation: Conversation };
export const isReady = (room: Room): room is ReadyRoom => !!room.conversation;
