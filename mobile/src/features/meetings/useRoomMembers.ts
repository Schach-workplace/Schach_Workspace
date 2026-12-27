// M9-T03.2: the people of a chat who can be invited to its meetings.
import { useEffect, useState } from "react";
import { client } from "../../client";

export interface RoomMember {
  userId: string;
  displayName?: string;
  active?: boolean;
}

/** What meeting forms need to know about a person of the company. */
export interface MeetingPerson {
  id: string;
  name: string;
  employeeId?: string;
}

/** The host does not count. */
export { MEETING_INVITE_LIMIT } from "../../../../shared/communication/meetings";

/** Active members of a room, without `exclude` (the signed-in person when scheduling). */
export function useRoomMembers(company: string, conversationId: string, exclude: string) {
  const key = `${company}:${conversationId}:${exclude}`;
  const [asked, setAsked] = useState(key);
  const [result, setResult] = useState<{ key: string; members: RoomMember[]; error: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  if (asked !== key) {
    setAsked(key);
    setResult(null);
  }
  useEffect(() => {
    if (!conversationId) return;
    let live = true;
    client
      .request<{ members?: RoomMember[] }>(
        `/companies/${encodeURIComponent(company)}/conversations/${encodeURIComponent(conversationId)}`,
      )
      .then((b) => {
        if (!Array.isArray(b.members)) throw new Error("The conversation members could not be read.");
        const members = b.members.filter((m) => m && !!m.userId && m.userId !== exclude && m.active !== false);
        if (live) setResult({ key, members, error: "" });
      })
      .catch(() => {
        if (live) setResult({ key, members: [], error: "Conversation members could not be loaded. Retry." });
      });
    return () => {
      live = false;
    };
  }, [company, conversationId, exclude, key, attempt]);
  const current = result?.key === key ? result : null;
  return {
    members: current?.members ?? [],
    error: current?.error ?? "",
    loading: !!conversationId && !current,
    retry: () => {
      setResult(null);
      setAttempt((n) => n + 1);
    },
  };
}
