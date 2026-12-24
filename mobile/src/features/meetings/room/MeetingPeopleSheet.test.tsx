// @vitest-environment happy-dom
// C-MEET-06: People and one person offer exactly what the server allows: a participant sees no action of the host.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MeetingHand } from "../../../../../shared/communication/meetingLive";
import type { ModerationMe, ModerationParticipant, ModerationState } from "../../../../../shared/communication/meetingModeration";
import type { GroupTile } from "../../calls/group/groupModel";
import { peopleRows, personLine } from "./meetingPeople";
import { MeetingPeopleSheet, type MeetingPeopleSheetProps } from "./MeetingPeopleSheet";
import { hostActions, PersonActionsSheet } from "./PersonActionsSheet";
import { WhoWaitsSheet } from "./WhoWaitsSheet";

vi.mock("../../../ui/Message", () => ({ useMessage: () => vi.fn(), MessageLayer: () => null }));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
  };
});

const ME = "me";
const person = (id: string, name: string, more: Partial<ModerationParticipant> = {}): ModerationParticipant => ({
  kind: "member",
  id,
  name,
  role: "participant",
  guest: false,
  audioMuted: false,
  unmuteAllowed: false,
  videoStopped: false,
  shareStopped: false,
  removed: false,
  inCall: true,
  identities: [`room-${id}`],
  ...more,
});
const tile = (id: string, more: Partial<GroupTile["person"]> = {}, rest: Partial<GroupTile> = {}): GroupTile => ({
  key: `room-${id}:camera`,
  person: {
    key: `room-${id}:camera`,
    identity: `room-${id}`,
    name: id,
    label: id,
    local: id === ME,
    source: "camera",
    hasVideo: false,
    micOff: false,
    ...more,
  },
  userId: "",
  state: "in_call",
  speaking: false,
  pinned: false,
  weak: false,
  ...rest,
});
const mine = (more: Partial<ModerationMe> = {}): ModerationMe => ({
  role: "participant",
  canModerate: false,
  canManageRoles: false,
  canEndForAll: false,
  canRecord: false,
  canClaimHost: false,
  canUnmute: true,
  audioMuted: false,
  videoStopped: false,
  shareStopped: false,
  removed: false,
  unmuteRequested: false,
  ...more,
});
const HOST = mine({ role: "host", canModerate: true, canManageRoles: true, canEndForAll: true });
const COHOST = mine({ role: "cohost", canModerate: true });
const participants = [
  person(ME, "Aditi Rao", { role: "host" }),
  person("rohan", "Rohan Verma"),
  person("neha", "Neha Kapoor", { role: "cohost" }),
  person("guest", "Vikram Shah", { kind: "guest", guest: true }),
  person("farhan", "Farhan Ali", { removed: true, inCall: false, identities: [] }),
];
const hands: MeetingHand[] = [
  { position: 1, kind: "guest", name: "Vikram Shah", guest: true, mine: false, raisedAt: "2026-12-24T05:00:00Z", participantKey: "g:guest" },
];
const tiles = [
  tile(ME, { hasVideo: true }),
  tile("rohan", { hasVideo: true }, { speaking: true }),
  tile("neha", { micOff: true }),
  tile("guest"),
];
const rows = peopleRows({ participants, tiles, hands, me: ME, myName: "Aditi Rao" });
const stateOf = (me: ModerationMe, more: Partial<ModerationState> = {}) =>
  ({ hostId: ME, hostAvailable: true, locked: false, audioLocked: false, allowUnmute: true, ended: false, me, participants, ...more }) as ModerationState;

const entry = { id: "wait-1", kind: "guest" as const, guest: true, displayName: "Kiran Rao", company: "Rao Steel", state: "waiting" as const, version: 3 };
const lobbyOf = (host: boolean, more: Record<string, unknown> = {}) =>
  ({
    lobby: { lobby: { locked: false, lobbyMode: "guests", capacity: 100, seatsTaken: 4, canManage: host } },
    waiting: [entry],
    inMeeting: [],
    host,
    notice: "",
    busy: "",
    seats: "100",
    seatsTyped: false,
    maxSeats: 150,
    letIn: vi.fn(),
    refuse: vi.fn(),
    setLocked: vi.fn(),
    setMode: vi.fn(),
    setSeats: vi.fn(),
    saveSeats: vi.fn(),
    ...more,
  }) as unknown as MeetingPeopleSheetProps["lobby"];

let root: Root;
let host: HTMLElement;
const draw = (node: ReactNode) => act(async () => root.render(node));
const text = () => host.textContent ?? "";
const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const press = (id: string, index = 0) => act(async () => all(id)[index].click());
const labels = () => all("meeting-person").map((one) => one.getAttribute("aria-label"));

const base = (me: ModerationMe, isHost: boolean): MeetingPeopleSheetProps => ({
  open: true,
  onClose: vi.fn(),
  rows,
  lobby: lobbyOf(isHost),
  moderation: stateOf(me),
  nameOf: () => "Company member",
  canOpen: (row) => hostActions(row, me, ME).length > 0,
  onPerson: vi.fn(),
  onLetBackIn: vi.fn(),
  onMuteAll: vi.fn(),
  onAllowMicrophones: vi.fn(),
  onWhoWaits: vi.fn(),
  onTakeOver: vi.fn(),
  busy: "",
});

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("lists raised hands first and says who does what", () => {
  expect(rows.map(({ name }) => name)).toEqual(["Vikram Shah", "Aditi Rao", "Rohan Verma", "Neha Kapoor"]);
  expect(rows.map(personLine)).toEqual([
    "Hand raised, Guest, mic on, camera off",
    "Host, mic on, camera on",
    "Speaking, camera on",
    "Co-host, mic off, camera off",
  ]);
});

it("never gives the rights over one person to another with the same name", () => {
  const two = peopleRows({
    participants: [person("a", "Rohan Verma", { inCall: false, identities: [] }), person("b", "Rohan Verma", { kind: "guest", guest: true })],
    tiles: [tile("b", {}, { userId: "a" })],
    hands: [],
    me: ME,
    myName: "Aditi Rao",
  });
  expect(two.map(({ id, userId }) => [id, userId])).toEqual([["b", ""]]);
});

it("shows a participant the people and no action of the host", async () => {
  await draw(<MeetingPeopleSheet {...base(mine(), false)} />);
  expect(text()).toContain("In the meeting, 4");
  expect(labels()).toHaveLength(4);
  for (const word of ["Approve", "Reject", "Mute all", "Lock meeting", "Who has to wait", "Removed", "More", "Farhan"])
    expect(text()).not.toContain(word);
  for (const row of rows) expect(hostActions(row, mine(), ME)).toEqual([]);
});

it("lets a host decide, lock, mute all and let somebody back in", async () => {
  const props = base(HOST, true);
  await draw(<MeetingPeopleSheet {...props} />);
  expect(text()).toContain("Waiting to join, 1");
  expect(text()).toContain("Guest, Rao Steel");
  await press("meeting-approve");
  expect(props.lobby.letIn).toHaveBeenCalledWith(entry);
  await press("meeting-reject");
  expect(props.lobby.refuse).toHaveBeenCalledWith(entry);
  await press("meeting-lock");
  expect(props.lobby.setLocked).toHaveBeenCalledWith(true);
  await press("meeting-mute-all");
  expect(props.onMuteAll).toHaveBeenCalledOnce();
  await press("meeting-let-back-in");
  expect(props.onLetBackIn).toHaveBeenCalledWith(participants[4]);
  await press("meeting-person", 0);
  expect(props.onPerson).toHaveBeenCalledWith(rows[0]);
});

it("offers exactly the actions of the server for each role", () => {
  const of = (name: string, me: ModerationMe) =>
    hostActions(rows.find((row) => row.name === name)!, me, ME).map(({ action }) => action);
  expect(of("Rohan Verma", HOST)).toEqual(["mute", "stop_video", "stop_share", "promote_cohost", "transfer_host", "remove"]);
  // A guest never gets a role
  expect(of("Vikram Shah", HOST)).toEqual(["mute", "stop_video", "stop_share", "remove"]);
  expect(of("Rohan Verma", COHOST)).toEqual(["mute", "stop_video", "stop_share", "remove"]);
  // Only the host acts on a co-host
  expect(of("Neha Kapoor", COHOST)).toEqual([]);
});

it("asks before it removes a person, and stays open with the answer when the server refuses", async () => {
  const onAction = vi.fn(async () => false);
  const onClose = vi.fn();
  const row = rows[2];
  const sheet = (error?: string) => (
    <PersonActionsSheet row={row} actions={hostActions(row, HOST, ME)} onClose={onClose} onAction={onAction} busy="" error={error} />
  );
  await draw(sheet());
  await press("person-remove");
  expect(onAction).not.toHaveBeenCalled();
  expect(text()).toContain("Remove Rohan Verma?");
  const buttons = [...host.querySelectorAll<HTMLElement>('[role="button"]')];
  await act(async () => buttons.at(-1)?.click());
  expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ action: "remove" }));
  await draw(sheet("Only the host can do this."));
  expect(text()).toContain("Only the host can do this.");
  expect(onClose).not.toHaveBeenCalled();
});

it("lets everybody see that the host is gone, and only some take over", async () => {
  const gone = (me: ModerationMe) => ({ ...base(me, false), moderation: stateOf(me, { hostAvailable: false }) });
  await draw(<MeetingPeopleSheet {...gone(mine())} />);
  expect(text()).toContain("The host is gone");
  expect(text()).not.toContain("Take over");
  await draw(<MeetingPeopleSheet {...gone(mine({ canClaimHost: true }))} />);
  expect(text()).toContain("Take over");
});

it("changes who has to wait, and closes when the right is gone", async () => {
  const lobby = lobbyOf(true);
  await draw(<WhoWaitsSheet lobby={lobby} onClose={vi.fn()} />);
  expect(text()).toContain("One seat is kept for the host.");
  const everyone = [...host.querySelectorAll<HTMLElement>('[role="radio"]')].find((one) => one.textContent?.includes("Everyone"));
  await act(async () => everyone?.click());
  expect(lobby.setMode).toHaveBeenCalledWith("everyone");
  await draw(<WhoWaitsSheet lobby={lobbyOf(false)} onClose={vi.fn()} />);
  expect(text()).toBe("");
});
