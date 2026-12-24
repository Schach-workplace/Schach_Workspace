// M9-T10.3: who is in the meeting. The server names the people and their connections, the room knows who speaks and
// whose camera is on. No LiveKit and no request in here.
import type { MeetingHand } from "../../../../../shared/communication/meetingLive";
import type { ModerationAction, ModerationParticipant } from "../../../../../shared/communication/meetingModeration";
import { icons, type AppIcon } from "../../../ui/icons";
import { STATE_WORD, type GroupTile } from "../../calls/group/groupModel";
import { firstName } from "../../calls/parts/callTime";

export interface PersonRow {
  key: string;
  /** For the picture of the person. */
  id: string;
  name: string;
  you: boolean;
  /** "" for a guest, and when the app does not know who this is. */
  userId: string;
  /** null: the server did not name this person (yet), so nobody can do anything with them. */
  participant: ModerationParticipant | null;
  /** null: on the way in. */
  tile: GroupTile | null;
  hand: MeetingHand | null;
}

/** The same key as the server uses for hands. */
const serverKey = ({ kind, id }: ModerationParticipant) => `${kind === "guest" ? "g" : "m"}:${id}`;

const handOf = (hands: readonly MeetingHand[], person: ModerationParticipant, you: boolean) =>
  hands.find((hand) => {
    if (hand.mine || you) return hand.mine && you;
    if (hand.participantKey) return hand.participantKey === serverKey(person);
    if (hand.userId) return person.kind === "member" && hand.userId === person.id;
    return hand.guest && person.guest && hand.name === person.name;
  }) ?? null;

/** Everybody who is in the meeting now. A raised hand comes first, in the order in which the hands went up. */
export function peopleRows({ participants, tiles, hands, me, myName }: {
  participants: readonly ModerationParticipant[];
  tiles: readonly GroupTile[];
  hands: readonly MeetingHand[];
  me: string;
  myName: string;
}): PersonRow[] {
  let rest = tiles.filter(({ person }) => person.source === "camera");
  const named = new Set(participants.flatMap(({ identities }) => identities));
  const rows: PersonRow[] = [];
  for (const one of participants) {
    if (one.removed) continue;
    const you = one.kind === "member" && one.id === me;
    const own = (tile: GroupTile) =>
      you
        ? tile.person.local
        : one.identities.includes(tile.person.identity) ||
          // The room matched this tile by the name only: not when the server says that it is somebody else
          (one.kind === "member" && tile.userId === one.id && !named.has(tile.person.identity));
    const tile = rest.find(own) ?? null;
    if (!tile && !one.inCall) continue;
    rest = rest.filter((other) => !own(other));
    rows.push({
      key: serverKey(one),
      id: one.id,
      name: one.name,
      you,
      userId: one.kind === "member" ? one.id : "",
      participant: one,
      tile,
      hand: handOf(hands, one, you),
    });
  }
  // Somebody in the room whom the server has not named yet is not hidden
  for (const tile of rest) {
    const you = tile.person.local;
    rows.push({
      key: tile.key,
      id: tile.userId || tile.person.identity,
      name: you ? myName : tile.person.name,
      you,
      userId: you ? me : tile.userId,
      participant: null,
      tile,
      hand: (you && hands.find((hand) => hand.mine)) || null,
    });
  }
  return rows.sort((a, b) => (a.hand?.position ?? Infinity) - (b.hand?.position ?? Infinity) || 0);
}

/** Outside of the call nobody knows who speaks: the role and what the host has turned off. "Guest, muted by the host" */
export function outsideLine({ participant }: PersonRow): string {
  const words = [
    roleWord(participant),
    participant?.audioMuted && "muted by the host",
    participant?.videoStopped && "camera stopped by the host",
    participant?.shareStopped && "cannot present",
  ];
  const line = words.filter(Boolean).join(", ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}

const roleWord = (person: ModerationParticipant | null): string => {
  if (!person) return "";
  if (person.guest) return "Guest";
  return person.role === "host" ? "Host" : person.role === "cohost" ? "Co-host" : "";
};

/** "Host, mic on, camera off". */
export function personLine({ participant, tile, hand }: PersonRow): string {
  const words = [hand && "hand raised", roleWord(participant)];
  if (!tile) words.push("joining");
  else if (STATE_WORD[tile.state]) words.push(STATE_WORD[tile.state]);
  else
    words.push(
      tile.speaking && !tile.person.micOff ? "speaking" : tile.person.micOff ? "mic off" : "mic on",
      tile.person.hasVideo ? "camera on" : "camera off",
    );
  // Only the first word is written with a capital letter, except the name of the role
  const line = words.filter(Boolean).join(", ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}

export const peopleCount = (count: number) => (count === 1 ? "1 person" : `${count} people`);

export interface ActionWords {
  icon: AppIcon;
  label: string;
  detail?: string;
  danger?: boolean;
}

/** What a host can do with one person, in simple words. The server decides which of them are offered. */
export function actionWords(action: ModerationAction, name: string, you = false): ActionWords | null {
  const first = firstName(name);
  switch (action) {
    case "mute":
      return { icon: icons.micOff, label: "Mute", detail: you ? undefined : `Only ${first} can turn it on again` };
    case "request_unmute":
      return { icon: icons.micOn, label: "Ask to turn on the microphone" };
    case "stop_video":
      return { icon: icons.cameraOff, label: "Stop camera" };
    case "stop_share":
      return { icon: icons.stopPresenting, label: "Stop presenting", detail: `${first} cannot present until you allow it` };
    case "allow_share":
      return { icon: icons.present, label: "Allow presenting" };
    case "promote_cohost":
      return { icon: icons.reviewer, label: "Make co-host", detail: "Can let people in, mute and remove people" };
    case "demote_cohost":
      return { icon: icons.person, label: you ? "Step down as co-host" : "Remove co-host" };
    case "transfer_host":
      return { icon: icons.reviewer, label: "Make host", detail: "You are not the host any more then" };
    case "remove":
      return { icon: icons.removedPerson, label: "Remove from the meeting", danger: true };
    case "readmit":
      return { icon: icons.letIn, label: "Let back in" };
    default:
      return null;
  }
}
