// Fixed values for the pages of calls and meetings (CallScreensGroup.tsx). Only the developer page uses them.
import type { CallRecordingView } from "../../../../shared/communication/callRecording";
import type { CaptionLine } from "../../../../shared/communication/callCaptions";
import type { LobbyEntry } from "../../../../shared/communication/meetingLobby";
import type { MeetingLiveView } from "../../../../shared/communication/meetingLive";
import type { ModerationParticipant, ModerationState } from "../../../../shared/communication/meetingModeration";
import type { Person } from "../../ui/Avatar";
import type { ScreenShare } from "../calls/engine/useScreenShare";
import type { GroupTile } from "../calls/group/groupModel";
import type { VideoStageProps } from "../calls/one/VideoStage";
import type { TrackReferenceOrPlaceholder } from "../calls/parts/livePicture";
import type { KnockCardProps } from "../meetings/guests/KnockCard";
import { knocksOf } from "../meetings/guests/knocks";
import type { PersonRow } from "../meetings/room/meetingPeople";
import type { TileSource } from "../meetings/room/MeetingTile";
import type { MeetingLive } from "../meetings/tools/useMeetingLive";
import type { useLobby } from "../meetings/useLobby";
import { aditi, ananya, dev, nothing } from "./examples";

export const me: Person = { id: "rohan", name: "Rohan Mehta" };
export const neha: Person = { id: "neha", name: "Neha Kapoor" };
export const vikram: Person = { id: "vikram-1", name: "Vikram Desai" };
export const CLOCK = "4:12";
const later = async () => true;

// The place of the live picture. A browser draws nothing in it (livePicture.web.tsx)
export const live = { publication: { trackSid: "example", track: {} } } as unknown as TrackReferenceOrPlaceholder;

export type TileLook = {
  you?: boolean;
  video?: boolean;
  muted?: boolean;
  speaking?: boolean;
  weak?: boolean;
  pinned?: boolean;
  state?: GroupTile["state"];
};

export function tile({ id, name }: Person, look: TileLook = {}): GroupTile {
  const { you = false, video = false, muted = false, speaking = false, weak = false, pinned = false, state = "in_call" } = look;
  const userId = id ?? name;
  return {
    key: `${userId}:camera`,
    userId,
    state,
    speaking,
    pinned,
    weak,
    person: {
      key: `${userId}:camera`,
      identity: userId,
      name: you ? "You" : name,
      label: you ? "You" : name,
      local: you,
      source: "camera",
      hasVideo: video,
      micOff: muted,
    },
  };
}

/** The middle of a video call between two. */
export function videoStage(other: TileLook, own: TileLook, name: Person = aditi): VideoStageProps["stage"] {
  const tiles = [tile(name, other), tile(me, { ...own, you: true })];
  return {
    people: new Map(tiles.map(({ key, person }) => [key, person])),
    refs: new Map(tiles.map(({ key }) => [key, live])),
    video: { show: new Set(tiles.map(({ key }) => key)) },
    signals: {
      active: other.speaking ? name.id : undefined,
      quality: new Map([[name.id ?? "", other.weak ? "poor" : "good"]]),
    },
  } as unknown as VideoStageProps["stage"];
}

export const source = (hands: readonly string[] = []): TileSource => ({
  trackOf: () => live,
  shown: { has: () => true } as unknown as ReadonlySet<string>,
  facing: "user",
  myName: me.name,
  hands: new Set(hands.map((id) => `${id}:camera`)),
  onPressOf: () => nothing,
});

export const share = (status: "idle" | "sharing" = "idle") =>
  ({
    state: { status, notice: "" },
    capability: { visible: true, supported: true, limitation: "" },
    connected: true,
    pickerReady: true,
    guidance: "",
    controller: { start: later, stop: later },
  }) as unknown as ScreenShare;

export const media = (microphoneOn: boolean, cameraOn: boolean) => ({
  microphoneOn,
  cameraOn,
  toggleMicrophone: async () => undefined,
  toggleCamera: async () => undefined,
});

export const FOUR = [
  tile(aditi, { video: true, speaking: true }),
  tile(ananya),
  tile(neha, { video: true, muted: true }),
  tile(me, { you: true }),
];
export const SIX = [
  tile(aditi, { video: true, speaking: true }),
  tile(ananya, { video: true }),
  tile(neha, { video: true, muted: true }),
  tile(vikram, { video: true }),
  tile(dev, { muted: true }),
  tile(me, { you: true, video: true }),
];

const kiran = (more: Partial<LobbyEntry> = {}): LobbyEntry => ({
  id: "kiran",
  kind: "guest",
  displayName: "Kiran Shetty",
  guest: true,
  state: "waiting",
  version: 1,
  requests: 1,
  ...more,
});
const colleague: LobbyEntry = { id: "wait-2", kind: "member", userId: vikram.id, displayName: vikram.name, guest: false, state: "waiting", version: 1 };
export const WAITING = [kiran(), colleague];

export function asking(more: Partial<LobbyEntry> = {}, rest: Partial<KnockCardProps["asking"]> = {}, others: LobbyEntry[] = []): KnockCardProps["asking"] {
  return {
    knocks: knocksOf([kiran(more), ...others], [], () => ""),
    open: true,
    folded: [],
    problem: null,
    sending: null,
    approve: nothing,
    reject: nothing,
    turnOffCaptions: nothing,
    ...rest,
  };
}

export const lobby = (waiting: readonly LobbyEntry[], host = true) =>
  ({
    lobby: { lobby: { locked: false, lobbyMode: "guests", capacity: 25, seatsTaken: 4, version: 1, canManage: host, occurrenceId: "o" }, you: { state: "host", canRequest: false }, entries: waiting },
    waiting,
    inMeeting: [],
    host,
    readError: "",
    notice: "",
    busy: "",
    letIn: later,
    refuse: later,
    remove: later,
    setLocked: later,
    setMode: later,
    seats: "25",
    seatsTyped: false,
    setSeats: nothing,
    maxSeats: 150,
    saveSeats: later,
  }) as unknown as ReturnType<typeof useLobby>;

const participant = ({ id = "", name }: Person, role: ModerationParticipant["role"] = "participant"): ModerationParticipant => ({
  kind: "member",
  id,
  name,
  role,
  guest: false,
  audioMuted: false,
  unmuteAllowed: true,
  videoStopped: false,
  shareStopped: false,
  removed: false,
  inCall: true,
  identities: [id],
});
const PEOPLE = [aditi, ananya, neha, me];
export const rows: PersonRow[] = PEOPLE.map((person, index) => ({
  key: `m:${person.id}`,
  id: person.id ?? "",
  name: person.name,
  you: person === me,
  userId: person.id ?? "",
  participant: participant(person, person === me ? "host" : "participant"),
  tile: FOUR[index],
  hand: null,
}));

export const moderation = (host = true): ModerationState => ({
  meetingId: "m",
  occurrenceId: "o",
  callId: "c",
  hostId: "rohan",
  hostAvailable: true,
  locked: false,
  audioLocked: false,
  allowUnmute: true,
  ended: false,
  version: 1,
  me: {
    role: host ? "host" : "participant",
    canModerate: host,
    canManageRoles: host,
    canEndForAll: host,
    canRecord: host,
    canClaimHost: false,
    canUnmute: true,
    audioMuted: false,
    videoStopped: false,
    shareStopped: false,
    removed: false,
    unmuteRequested: false,
  },
  participants: rows.flatMap(({ participant: one }) => (one ? [one] : [])),
});

const line = (seq: number, { id, name }: Person, body: string, minute: number, mine = false) => ({
  id: `line-${seq}`,
  seq,
  authorKind: "member" as const,
  authorId: id,
  authorName: name,
  guest: false,
  mine,
  body,
  createdAt: new Date(2026, 11, 24, 11, minute).toISOString(),
});
const CHAT = [
  line(1, ananya, "Formwork for the podium slab is ready to check.", 20),
  line(2, me, "Good. I will share the new drawings today.", 32, true),
  { ...line(3, { id: "kiran", name: "Kiran Shetty" }, "Thank you. I can see them now.", 34), guest: true },
  line(4, neha, "The slab pour moves to Monday.", 50),
];
const POLLS: MeetingLiveView["polls"] = [
  { id: "p1", question: "When do we pour the slab?", options: ["Monday", "Tuesday"], state: "open", counts: [2, 1], votes: 3, audience: 4, myChoice: -1, version: 1, createdAt: CHAT[0].createdAt },
  { id: "p2", question: "Is revision C clear?", options: ["Yes", "No"], state: "closed", counts: [4, 0], votes: 4, audience: 4, myChoice: 0, version: 2, createdAt: CHAT[0].createdAt },
];

export type LiveLook = { host?: boolean; empty?: boolean; problem?: string };

export const meetingLive = ({ host = true, empty = false, problem = "" }: LiveLook = {}) =>
  ({
    view: { state: "live", live: true, admitted: true, canHost: host, chatMore: false, retentionDays: 90 },
    canAct: true,
    host,
    loading: false,
    loadError: "",
    stopped: false,
    retry: nothing,
    busy: "",
    problem,
    clearProblem: nothing,
    hands: [],
    myHand: undefined,
    raiseHand: later,
    lowerHand: later,
    chat: empty ? [] : CHAT,
    news: false,
    draft: "",
    setDraft: nothing,
    send: later,
    removeLine: later,
    reactions: [],
    react: later,
    polls: empty ? [] : POLLS,
    question: "",
    setQuestion: nothing,
    options: ["", ""],
    setOption: nothing,
    addOption: nothing,
    startPoll: later,
    vote: later,
    closePoll: later,
  }) as unknown as MeetingLive;

export const RECORDING = { id: "r", state: "recording", expiresAt: null } as unknown as CallRecordingView;

export const CAPTIONS = [
  { id: "c1", speakerName: aditi.name, language: "en", text: "The columns on grid line B are ready." },
  { id: "c2", speakerName: ananya.name, language: "en", text: "Then we can check the slab edge on Monday morning." },
] as unknown as CaptionLine[];
