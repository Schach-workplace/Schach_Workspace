// M8-T03.3: where every other person of the chat is in a call.
import type { CallFacts } from "./useCallFacts";

/** The server stops ringing after this time. */
export const RING_MS = 60_000;

export type CallPersonState =
  | "calling" // the server calls this person, but no phone of theirs has told that it rings
  | "ringing"
  | "did_not_answer"
  | "declined"
  | "connecting"
  | "in_call"
  | "reconnecting"
  | "left"
  | "removed";

export interface CallPerson {
  userId: string;
  state: CallPersonState;
}

/** The people who have a row in the call. */
const STATES: Readonly<Record<string, CallPersonState>> = {
  accepted: "connecting",
  admitted: "connecting",
  connecting: "connecting",
  media_active: "in_call",
  reconnecting: "reconnecting",
  left: "left",
  declined: "declined",
  missed: "did_not_answer",
  kicked: "removed",
};

/**
 * Everyone but this person. `mayAnswer` is false for viewers and people
 * without access: their phone never rings, so they are not shown until they
 * have a row of their own.
 */
export function callPeople({
  members,
  facts,
  me,
  now,
}: {
  members: readonly { userId: string; mayAnswer: boolean }[];
  facts: Pick<CallFacts, "live" | "createdAt" | "participants" | "invited">;
  me: string;
  now: number;
}): CallPerson[] {
  const { live, createdAt, participants, invited } = facts;
  const ringing = live && createdAt !== null && now < createdAt + RING_MS;
  const waiting: CallPersonState = ringing ? "ringing" : "did_not_answer";
  const people = new Map<string, CallPersonState>();
  for (const member of members) {
    // The server names who was called. Without its list: everyone who may answer.
    const call = invited?.find((one) => one.userId === member.userId);
    if (call) people.set(member.userId, call.state === "missed" ? "did_not_answer" : ringing && call.state === "invited" ? "calling" : waiting);
    else if (!invited && member.mayAnswer) people.set(member.userId, waiting);
  }
  for (const { userId, state } of participants) people.set(userId, STATES[state] ?? waiting);
  people.delete(me);
  return [...people].map(([userId, state]) => ({ userId, state }));
}
