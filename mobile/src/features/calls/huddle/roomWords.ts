// M8-T13.1: what the card of a huddle, voice room or stage says, and which button it has.
import { huddleTitle, rosterSummary, type HuddleState } from "../../../../../shared/communication/huddles";

export interface RoomWords {
  title: string;
  text: string;
  /** Second line: why there is no button. */
  note?: string;
  /** Left out: this person may not join now. */
  action?: "Start" | "Join" | "Rejoin" | "Move here";
}

export type RoomWordsInput = {
  state: HuddleState;
  me: string;
  /** First name, or "" when it is not known. */
  nameOf: (userId: string) => string;
  /** The own call of this room runs on another device. */
  elsewhere?: boolean;
};

/**
 * null: there is nothing to show in this chat. The app does not offer to start a huddle (owner, 1 January 2027).
 * A voice room that an owner made has its card, and so has a huddle that somebody began on the website.
 */
export function roomWords({ state, me, nameOf, elsewhere = false }: RoomWordsInput): RoomWords | null {
  const { voiceRoom, session, canJoin } = state;
  if (!voiceRoom && !session) return null;
  const title = huddleTitle(state);
  if (voiceRoom?.state === "archived" && !session) return { title, text: "This voice room is archived." };

  const stage = !!(voiceRoom?.stage || session?.call.stage);
  const here = session && session.occupied > 0 ? session : null;
  const names = here ? rosterSummary(here.roster, (id) => (id === me ? "You" : nameOf(id))) : "";
  const one = here?.roster.length === 1 && here.roster[0].userId !== me;
  const who = names ? `${names} ${one ? "is" : "are"} ${stage ? "on the stage" : "here"}` : "Nobody is here yet";

  if (!canJoin) {
    if (stage && !session) return { title, text: "The stage has not started. A moderator starts it." };
    return { title, text: who, note: "You can see who is here, but you cannot join." };
  }
  if (elsewhere) return { title, text: "You are here on another device", action: "Move here" };
  return {
    title,
    text: who,
    ...(stage && session ? { note: "You join with your microphone off." } : {}),
    action: session?.joined ? "Rejoin" : session ? "Join" : "Start",
  };
}
