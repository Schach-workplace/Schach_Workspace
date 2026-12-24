// M8-T08.2: everybody of the chat and where they are in this call.
import { useEffect, useState } from "react";
import { client } from "../../../client";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { callPeople, RING_MS } from "../engine/callPeople";
import type { CallRoomState } from "../engine/callRoomContext";
import { useCallFacts } from "../engine/useCallFacts";

interface Member {
  userId: string;
  displayName?: string;
  role?: string;
  active?: boolean;
}

/** The members of the chat. Empty until they are read, and when they cannot be read. */
function useMembers(company: string, conversationId: string): readonly Member[] {
  const key = `${company}|${conversationId}`;
  const [read, setRead] = useState<{ key: string; members: Member[] }>({ key: "", members: [] });
  useEffect(() => {
    if (!company || !conversationId) return;
    let current = true;
    const generation = client.generation;
    client
      .request<{ members?: Member[] | null }>(`/companies/${company}/conversations/${encodeURIComponent(conversationId)}`)
      .then(({ members }) => {
        if (current && generation === client.generation) setRead({ key, members: members ?? [] });
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [key, company, conversationId]);
  return read.key === key ? read.members : [];
}

/** True for one minute after `start`: so long the phones ring. */
function useRinging(start: number | null) {
  const [now, setNow] = useState(() => Date.now());
  const rings = start !== null && now < start + RING_MS;
  useEffect(() => {
    if (!rings) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [rings]);
  return now;
}

export type GroupPeople = ReturnType<typeof useGroupPeople>;

export function useGroupPeople({ connection, company, session, meeting }: Pick<CallRoomState, "connection" | "company" | "session" | "meeting">) {
  const w = useWorkspace();
  const { id: callId, conversationId = "" } = connection.call;
  const { facts, gone } = useCallFacts({ company, callId, conversationId });
  const members = useMembers(company, conversationId);
  const now = useRinging(facts?.createdAt ?? null);
  const me = w.session?.user.id ?? "";
  const nameOf = (userId: string) =>
    members.find((one) => one.userId === userId)?.displayName ||
    w.work?.people.find(({ id }) => id === userId)?.name ||
    "Company member";
  // A huddle, a voice room and a meeting ring nobody
  const rung = session || meeting ? [] : members;
  const people = facts
    ? callPeople({
        members: rung.map(({ userId, role, active }) => ({ userId, mayAnswer: role !== "viewer" && active !== false })),
        facts,
        me,
        now,
      })
    : [];
  return { facts, gone, people, nameOf, myName: me ? nameOf(me) : "You" };
}
