// M8-T08: who has a tile in a group call, in what order, and what the second line says. No LiveKit in here.
//
// The room knows people only by a secret name for each connection and by their display name; the server knows
// them by their ID. So both lists are joined by name. Two people with the same name still get one tile each,
// but then the app does not say which of them it is.
import {
  tileKey,
  type CallLayout,
  type StagePerson,
  type StageRefLike,
  type StageView,
} from "../../../../../shared/communication/callLayout";
import { stageModel, type StageInput } from "../../../../../shared/communication/callStage";
import type { CallPerson, CallPersonState } from "../engine/callPeople";
import type { CallFacts } from "../engine/useCallFacts";

export const GROUP_PAGE = 6;
/** A tile of somebody who declined or did not answer goes away after this time (G-CALL-A06). */
export const GONE_TILE_MS = 5000;

/** The word on a tile and in the list of people. Nothing for a person who is simply there. */
export const STATE_WORD: Record<CallPersonState, string> = {
  calling: "calling",
  ringing: "ringing",
  connecting: "connecting",
  reconnecting: "reconnecting",
  declined: "declined",
  did_not_answer: "did not answer",
  left: "left",
  removed: "removed",
  in_call: "",
};

const RANK: CallPersonState[] = [
  "in_call",
  "reconnecting",
  "connecting",
  "ringing",
  "calling",
  "did_not_answer",
  "declined",
  "left",
  "removed",
];

export interface AwayPerson {
  userId: string;
  name: string;
  state: CallPersonState;
}

/** Joins the people in the room with the people the server knows. `away` has everybody without a place in the room. */
export function matchPeople(
  here: readonly { identity: string; name: string }[],
  people: readonly CallPerson[],
  nameOf: (userId: string) => string,
) {
  const rest: AwayPerson[] = people
    .map(({ userId, state }) => ({ userId, state, name: nameOf(userId) }))
    .sort((a, b) => RANK.indexOf(a.state) - RANK.indexOf(b.state));
  const users = new Map<string, { userId: string; state: CallPersonState }>();
  const count = (name: string) => people.filter(({ userId }) => nameOf(userId) === name).length;
  for (const { identity, name } of here) {
    const at = rest.findIndex((one) => one.name === name);
    if (at < 0) continue;
    const [one] = rest.splice(at, 1);
    users.set(identity, { userId: count(name) === 1 ? one.userId : "", state: one.state });
  }
  // The server says "in the call", but nothing has arrived from this person yet
  const away = rest.map((one) => (one.state === "in_call" ? { ...one, state: "connecting" as const } : one));
  return { users, away };
}

/** Does this person have a tile, although they are not in the room? */
export const hasTile = ({ userId, state }: AwayPerson, gone: readonly string[]) =>
  state !== "left" && state !== "removed" && !gone.includes(userId);

/** A place on the stage for a person who is not in the room yet. */
export interface AwayRef extends StageRefLike {
  away: AwayPerson;
  participant: { identity: string; name: string; isMicrophoneEnabled: false };
}
export const awayIdentity = (userId: string) => `away:${userId}`;
const awayRef = (away: AwayPerson): AwayRef => ({
  away,
  participant: { identity: awayIdentity(away.userId), name: away.name, isMicrophoneEnabled: false },
  source: "camera",
});

export interface GroupLayoutInput<Ref extends StageRefLike> {
  /** Everybody in the room, with their shared screens. */
  refs: readonly Ref[];
  away: readonly AwayPerson[];
  users: ReadonlyMap<string, { userId: string }>;
  view: StageView;
  signals: StageInput<Ref>["signals"];
  media?: StageInput<Ref>["media"];
  previous?: Pick<CallLayout, "stage" | "order">;
}

const isLocal = (ref: StageRefLike) => !!(ref.participant as { isLocal?: boolean }).isLocal;

/**
 * Six tiles on a page. Shared screens and the pinned person come first, then everybody keeps the place they
 * had; a person who speaks on a later page comes to the first one. The own tile is always the last.
 */
export function groupLayout<Ref extends StageRefLike>({ refs, away, users, view, signals, media, previous }: GroupLayoutInput<Ref>) {
  const all: (Ref | AwayRef)[] = [...refs, ...away.map(awayRef)];
  const own = refs.find((ref) => isLocal(ref) && ref.source !== "screen_share")?.participant.identity;
  const ownKey = own === undefined ? "" : tileKey(own, "camera");
  // A person who answers keeps the place of the ringing tile
  const arrived = new Map(
    [...users].filter(([, one]) => one.userId).map(([identity, one]) => [tileKey(awayIdentity(one.userId), "camera"), tileKey(identity, "camera")]),
  );
  const order = previous?.order.filter((key) => key !== ownKey).map((key) => arrived.get(key) ?? key);
  return stageModel<Ref | AwayRef>({
    refs: all,
    screenSource: "screen_share",
    view: { ...view, mode: "gallery" },
    sizes: { gallery: GROUP_PAGE, strip: GROUP_PAGE },
    signals,
    media,
    previous: order && { stage: previous?.stage, order },
  });
}

/** One tile of the stage. */
export interface GroupTile {
  key: string;
  person: StagePerson;
  /** "" when the app does not know which person of the company this is, for example a guest. */
  userId: string;
  state: CallPersonState;
  speaking: boolean;
  pinned: boolean;
  weak: boolean;
}

/** "Large speaker": a shared screen, else the pinned person, else who spoke last, else the first other person. */
export const largeTile = (tiles: readonly GroupTile[], lastSpeaker: string): GroupTile | undefined => {
  const others = tiles.filter(({ person }) => !person.local);
  return (
    others.find(({ person }) => person.source === "screen_share") ??
    others.find(({ pinned }) => pinned) ??
    others.find(({ key }) => key === lastSpeaker) ??
    others.at(0)
  );
};

export const pagesOf =<T,>(items: readonly T[], size = GROUP_PAGE): T[][] =>
  Array.from({ length: Math.max(1, Math.ceil(items.length / size)) }, (_, page) => items.slice(page * size, (page + 1) * size));

const people = (count: number) => (count === 1 ? "1 person" : `${count} people`);

/** "Calling 3 people", then "4:12, 4 people". */
export function groupLine({ facts, ringing, inCall, clock, trouble, place = "" }: {
  facts: Pick<CallFacts, "word" | "answeredAt"> | null;
  ringing: number;
  /** With me. */
  inCall: number;
  clock: string;
  /** The link is lost or did not come: this is more important than the time. */
  trouble?: string;
  /** "Huddle", "Voice room" or "Stage": nobody rings there. */
  place?: string;
}): string {
  if (trouble) return trouble;
  const words = clock ? `${clock}, ${people(inCall)}` : "";
  if (place) return [place, words || people(inCall)].join(", ");
  if (inCall > 1 && words) return words;
  if (inCall <= 1 && ringing > 0) return `Calling ${people(ringing)}`;
  if (words) return words;
  if (!facts || facts.word === "connecting" || inCall > 1) return "Connecting";
  return "Nobody has answered yet";
}
