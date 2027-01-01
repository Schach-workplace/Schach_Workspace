// @vitest-environment happy-dom
// The page of a meeting: bar, tiles, notices and sheets with the state of the server.
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createNoteDraft, type NoteDraft } from "../tools/noteDraft";
import { MeetingLayer, type MeetingLayerProps } from "./MeetingLayer";
import { parseMinutes } from "../../../../../shared/communication/meetingMinutes";
import type { MeetingSheet, MeetingToolSheetsProps } from "./MeetingToolSheets";

const env = vi.hoisted(() => ({
  room: {} as any,
  tiles: [] as any[],
  live: {} as any,
  lobby: {} as any,
  asking: {} as any,
  recording: {} as any,
  about: {} as any,
  sheets: {} as any,
  minutes: undefined as any,
  asked: false,
  answer: vi.fn(),
  say: vi.fn(),
  openChat: vi.fn(),
  media: {} as any,
}));
vi.mock("../../calls/engine/callRoomContext", () => ({ useCallRoom: () => env.room }));
vi.mock("../../calls/engine/useCallMedia", () => ({ useCallMedia: () => env.media }));
vi.mock("../../calls/group/useDirectChat", () => ({ useDirectChat: () => env.openChat }));
vi.mock("../../calls/group/useGroupStage", () => ({
  useGroupStage: () => ({ tiles: env.tiles, page: 0, shown: new Set(), trackOf: () => undefined, inCall: env.tiles.length }),
}));
vi.mock("../../calls/parts/CallToolPanel", () => ({
  CallToolPanel: ({ open }: any) => createElement("aside", { "data-panel": open }),
}));
vi.mock("../../calls/sheets/CallSigns", () => ({
  RecordingLine: ({ recording, minutes }: any) => [
    recording.recording ? createElement("b", { key: "r", "data-testid": "recording-sign" }) : null,
    minutes?.state === "listening" ? createElement("b", { key: "m", "data-testid": "minutes-sign" }) : null,
  ],
  CaptionLines: () => null,
}));
// It has its own test
vi.mock("./MeetingToolSheets", () => ({
  MeetingToolSheets: (props: any) => {
    env.sheets.props = props;
    return createElement("aside", { "data-testid": "tool-sheets", "data-sheet": props.sheet });
  },
}));
vi.mock("../tools/SmallGroupLine", () => ({ SmallGroupLine: () => null }));
vi.mock("../guests/useKnocks", () => ({ useKnocks: (options: any) => Object.assign(env.asking, { options }) }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => ({ session: { user: { id: "me" } } }) }));
vi.mock("../useLobby", () => ({ useLobby: () => env.lobby }));
vi.mock("./useOwnRights", () => ({ useOwnRights: () => ({ media: env.media, microphone: true, camera: true }) }));
vi.mock("./useShareRequest", () => ({ useShareRequest: () => ({ asked: env.asked, answer: env.answer }) }));
vi.mock("@livekit/react-native", () => ({ VideoTrack: () => null, isTrackReference: () => false }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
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
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      getRecommendedTimeoutMillis: async (time: number) => time,
    },
  };
});

const tile = (id: string, more: Record<string, unknown> = {}) => ({
  key: `${id}:camera`,
  person: { key: `${id}:camera`, identity: id, name: id, label: id, local: id === "me", source: "camera", hasVideo: false, micOff: false },
  userId: id,
  state: "in_call",
  speaking: false,
  pinned: false,
  weak: false,
  ...more,
});
const screenOf = (id: string) => {
  const one = tile(id);
  return { ...one, key: `${id}:screen_share`, person: { ...one.person, key: `${id}:screen_share`, source: "screen_share", hasVideo: true } };
};
const member = (id: string, name: string, role = "participant") => ({
  kind: "member", id, name, role, guest: false, audioMuted: false, unmuteAllowed: false, videoStopped: false,
  shareStopped: false, removed: false, inCall: true, identities: [id],
});
const me = (more: Record<string, unknown> = {}) => ({
  role: "participant", canModerate: false, canManageRoles: false, canEndForAll: false, canRecord: false, canClaimHost: false,
  canUnmute: true, audioMuted: false, videoStopped: false, shareStopped: false, removed: false, unmuteRequested: false, ...more,
});
const HOST = me({ role: "host", canModerate: true, canManageRoles: true, canEndForAll: true });
const presenter = (more: Record<string, unknown> = {}) =>
  ({ presenting: false, stopping: false, busy: false, problem: "", otherId: "", oneAtATime: true, start: vi.fn(), stop: vi.fn(), ...more }) as unknown as MeetingLayerProps["presenter"];
const share = {
  capability: { visible: true, supported: true, limitation: "" },
  connected: true,
  pickerReady: true,
  guidance: "",
  Picker: null,
  state: { status: "idle", notice: "" },
  controller: { start: vi.fn(), stop: vi.fn() },
} as unknown as MeetingLayerProps["share"];

const run = vi.fn(async (..._args: unknown[]) => true);
function rights(mine: ReturnType<typeof me>, more: Record<string, unknown> = {}) {
  env.room.moderation = {
    state: {
      hostAvailable: true,
      audioLocked: false,
      me: mine,
      participants: [member("me", "Aditi Rao", String(mine.role)), member("rohan", "Rohan Verma"), member("neha", "Neha Kapoor")],
      ...more,
    },
    busy: "",
    notice: "",
    told: "",
    run,
  };
}

let root: Root;
let host: HTMLElement;
let given: MeetingLayerProps["presenter"];
let notes: NoteDraft;
const toolSheets = () => env.sheets.props as MeetingToolSheetsProps;
function Page() {
  const [sheet, setSheet] = useState<MeetingSheet>("");
  return (
    <MeetingLayer
      company="c1"
      meetingId="m1"
      occurrenceId="o1"
      share={share}
      presenter={given}
      people={{ facts: null, gone: false, people: [], nameOf: (id: string) => (id === "rohan" ? "Rohan Verma" : id), myName: "Aditi Rao" }}
      sheet={sheet}
      onSheet={setSheet}
      live={env.live}
      tools={{ recording: env.recording, captions: {} } as unknown as MeetingLayerProps["tools"]}
      minutes={env.minutes}
      notes={notes}
      about={env.about}
    />
  );
}
const draw = () => act(async () => root.render(<Page />));
const text = () => host.textContent ?? "";
const one = (id: string, index = 0) => host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)[index] ?? null;
const press = (id: string, index = 0) =>
  act(async () => {
    const target = one(id, index);
    if (!target) throw new Error(`No ${id}`);
    target.click();
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.room = {
    name: "Site team", video: true, facing: "user", connected: true, reconnecting: false, status: "Connected",
    deviceNotice: "", error: "", canEnd: false, ending: false, publish: undefined,
    media: { notice: "", failure: "" }, interruption: { notice: "" }, breakouts: { view: null, told: "", error: "" },
    connection: { call: { id: "call" } },
    window: { view: { page: 0 }, dispatch: vi.fn(), setMinimized: vi.fn() }, leave: vi.fn(), end: vi.fn(),
  };
  env.tiles = [tile("rohan"), tile("neha"), tile("me")];
  env.live = {
    hands: [], host: false, news: false, problem: "", reactions: [],
    lowerHand: vi.fn(), lowerHandOf: vi.fn(), lowerAllHands: vi.fn(),
  };
  env.asking = { knocks: [], open: false, folded: [], problem: null, sending: null, approve: vi.fn(), reject: vi.fn(), turnOffCaptions: vi.fn() };
  env.recording = { recording: false, notice: null, question: null };
  env.about = { meeting: { title: "Podium drawings review", canManage: false }, problem: null, load: vi.fn() };
  notes = createNoteDraft();
  env.lobby = { lobby: null, waiting: [], inMeeting: [], host: false, notice: "", busy: "" };
  env.media = {
    microphoneOn: true, cameraOn: true, canSwitchCamera: false, problem: "",
    toggleMicrophone: vi.fn(), toggleCamera: vi.fn(), switchCamera: vi.fn(),
  };
  env.asked = false;
  env.minutes = undefined;
  given = presenter();
  rights(me());
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("shows the title, the people, and the tools behind More", async () => {
  await draw();
  expect(text()).toContain("Podium drawings review");
  expect(text()).toContain("3 people");
  expect(one("meeting-tile", 1)).not.toBeNull();
  await press("call-more");
  expect(toolSheets().sheet).toBe("tools");
  expect(toolSheets()).toMatchObject({ canInvite: false, canShare: false, canAskToPresent: false });
});

it("opens the chat of the meeting with the button in the bar", async () => {
  await draw();
  await press("meeting-chat");
  expect(toolSheets().sheet).toBe("chat");
});

it("draws two people as a large and a small picture", async () => {
  env.tiles = [tile("rohan"), tile("me")];
  env.room.moderation.state.participants.pop();
  await draw();
  expect(one("meeting-one-to-one")).not.toBeNull();
  expect(text()).toContain("video call");
});

it("marks a raised hand on the tile", async () => {
  // The room gives the name that the server wrote into the ticket
  const rohan = tile("rohan");
  env.tiles = [{ ...rohan, person: { ...rohan.person, name: "Rohan Verma" } }, tile("me")];
  env.live.hands = [{ position: 1, kind: "member", userId: "rohan", name: "Rohan Verma", guest: false, mine: false, raisedAt: "1" }];
  await draw();
  expect(one("meeting-hand")?.getAttribute("aria-label")).toBe("Rohan Verma, hand raised");
  expect(one("call-notice")?.textContent).toBe("Rohan raised a hand");
});

it("shows what somebody sent on the tile of this person", async () => {
  env.live.reactions = [{ seq: 1, emoji: "👏", kind: "member", userId: "neha", name: "Neha Kapoor", guest: false, mine: false, at: "" }];
  await draw();
  expect(host.querySelectorAll('[data-testid="tile-reaction"]')).toHaveLength(1);
  expect(one("tile-reaction")?.getAttribute("aria-label")).toContain("Neha Kapoor");
});

it("shows the card first when somebody asks to join, and the notice when the card is away", async () => {
  rights(HOST);
  const entry = { id: "w1", kind: "guest", guest: true, displayName: "Kiran Rao" };
  env.lobby = { ...env.lobby, host: true, waiting: [entry] };
  const knock = { key: "w1:1", entry, name: "Kiran Rao", short: "Kiran", second: "Guest" };
  Object.assign(env.asking, { knocks: [knock], open: true });
  await draw();
  expect(one("meeting-people-waiting")).not.toBeNull();
  expect(one("knock-card")?.textContent).toContain("Kiran Rao wants to join");
  expect(one("call-notice")?.textContent ?? "").toBe("");
  await press("knock-approve");
  expect(env.asking.approve).toHaveBeenCalledWith(knock);

  Object.assign(env.asking, { open: false, folded: ["w1"] });
  await draw();
  expect(one("knock-card")).toBeNull();
  const notice = one("call-notice");
  expect(notice?.textContent).toBe("1 person is waiting to joinSee");
  await act(async () => notice?.querySelector<HTMLElement>('[role="button"]')?.click());
  expect(text()).toContain("Waiting to join, 1");
});

it("finds an approved guest in the room by the ID of the server, with the real microphone", async () => {
  env.tiles = [...env.tiles, tile("conn-7", { userId: "" })];
  env.room.moderation.state.participants.push({ ...member("g1", "Kiran Rao"), kind: "guest", guest: true, identities: ["conn-7"] });
  await draw();
  const { inRoom } = env.asking.options;
  expect(inRoom({ entry: { id: "g1", guest: true } })).toEqual({ microphone: true });
  expect(inRoom({ entry: { id: "g2", guest: true } })).toBeNull();
  expect(inRoom({ entry: { id: "e1", guest: false, userId: "rohan" } })).toEqual({ microphone: true });
});

it("keeps the red sign, and lets the notice of a recording come before an open sheet", async () => {
  env.recording = { recording: true, notice: { expiresAt: "" }, question: null };
  await draw();
  expect(one("recording-sign")).not.toBeNull();
  await press("call-more");
  expect(toolSheets()).toMatchObject({ sheet: "", recordingAsks: true });
  env.recording = { ...env.recording, notice: null };
  await draw();
  expect(toolSheets()).toMatchObject({ sheet: "tools", recordingAsks: false });
  expect(one("recording-sign")).not.toBeNull();
});

const writing = (more: object = {}) => {
  const minutes = parseMinutes({ state: "listening", canControl: true, ...more });
  return { minutes, notice: minutes, noticeRead: vi.fn(), busy: "", problem: "" };
};

it("tells about the minutes only when nothing else is open, and after the notice of a recording", async () => {
  env.minutes = writing();
  env.recording = { recording: true, notice: { expiresAt: "" }, question: null };
  await draw();
  expect(one("minutes-sign")).not.toBeNull();
  expect(toolSheets()).toMatchObject({ recordingAsks: true, minutesTell: false });
  env.recording = { ...env.recording, notice: null };
  await draw();
  expect(toolSheets()).toMatchObject({ recordingAsks: false, minutesTell: true });
  await press("call-more");
  expect(toolSheets()).toMatchObject({ sheet: "tools", minutesTell: false });
  await act(async () => toolSheets().onSheet(""));
  expect(toolSheets().minutesTell).toBe(true);
  // The host asks me to present: that question is first
  env.asked = true;
  await draw();
  expect(toolSheets().minutesTell).toBe(false);
  env.asked = false;
  env.minutes = { ...env.minutes, notice: null };
  await draw();
  expect(toolSheets().minutesTell).toBe(false);
  expect(one("minutes-sign")).not.toBeNull();
});

it("closes the question to stop the minutes when somebody else stopped them", async () => {
  env.minutes = writing();
  await draw();
  await act(async () => toolSheets().onSheet("stopMinutes"));
  expect(toolSheets().sheet).toBe("stopMinutes");
  env.minutes = writing({ state: "off", reason: "meeting_switch" });
  await draw();
  expect(toolSheets().sheet).toBe("");
  expect(one("minutes-sign")).toBeNull();
});

it("keeps the sign of the minutes in full screen, over the picture", async () => {
  env.minutes = { ...writing(), notice: null };
  env.tiles = [tile("neha", { pinned: true }), tile("rohan"), tile("me")];
  await draw();
  await press("call-pinned-open-full");
  const around = one("minutes-sign")!.parentElement!;
  expect(getComputedStyle(around).position).toBe("absolute");
});

it("asks about the notes before leaving", async () => {
  notes.write("Check level 4");
  await draw();
  await press("call-end");
  expect(env.room.leave).not.toHaveBeenCalled();
  expect(toolSheets().sheet).toBe("leaveNotes");
  await act(async () => toolSheets().onLeaveWithoutNotes());
  expect(env.room.leave).toHaveBeenCalledOnce();
});

it("gives a participant only Message and Pin, and a host the actions", async () => {
  await draw();
  await press("meeting-tile");
  expect(one("person-message")).not.toBeNull();
  expect(one("person-pin")).not.toBeNull();
  expect(one("person-mute")).toBeNull();
  await act(async () => root.unmount());
  root = createRoot(host);
  rights(HOST);
  await draw();
  await press("meeting-tile");
  await press("person-mute");
  expect(run).toHaveBeenCalledWith("mute:rohan", "mute", { target: expect.objectContaining({ id: "rohan" }) });
  expect(one("person-mute")).toBeNull();
});

it("shows the true result when another host was faster", async () => {
  rights(HOST);
  await draw();
  await press("meeting-tile");
  run.mockImplementationOnce(async () => {
    env.room.moderation = { ...env.room.moderation, notice: "This person was removed from the meeting. Let them back in first." };
    return false;
  });
  await press("person-promote_cohost");
  expect(text()).toContain("This person was removed from the meeting.");
  // Then the list of the server has no such person any more, and the sheet goes away
  env.room.moderation.state.participants[1].removed = true;
  env.tiles = [tile("neha"), tile("me")];
  await draw();
  expect(one("person-message")).toBeNull();
});

it("mutes everybody with the choice of the host", async () => {
  rights(HOST);
  await draw();
  await press("meeting-people");
  await press("meeting-mute-all");
  await act(async () => host.querySelector<HTMLElement>('[role="switch"]')?.click());
  await press("meeting-mute-all-now");
  expect(run).toHaveBeenCalledWith("mute_all", "mute_all", { allowUnmute: false });
});

it("lets others leave at once, and asks a host", async () => {
  await draw();
  await press("call-end");
  expect(env.room.leave).toHaveBeenCalledOnce();
  await act(async () => root.unmount());
  root = createRoot(host);
  env.room.canEnd = true;
  await draw();
  await press("call-end");
  expect(env.room.leave).toHaveBeenCalledOnce();
  await press("call-end-for-everyone");
  expect(env.room.end).toHaveBeenCalledOnce();
});

it("tells what others see before my screen is shown, and asks only the people it can", async () => {
  rights(HOST);
  await draw();
  await press("call-present");
  expect(given.start).not.toHaveBeenCalled();
  expect(text()).toContain("Everybody sees your whole phone screen");
  await press("present-ask");
  expect(run).toHaveBeenCalledWith("request_share:rohan", "request_share", expect.anything());
  await press("present-my-screen");
  expect(given.start).toHaveBeenCalledWith("");
});

it("keeps the notices away from the shared screen, and takes the place only after a question", async () => {
  env.tiles = [screenOf("rohan"), ...env.tiles];
  env.live.hands = [{ position: 1, kind: "member", userId: "neha", name: "Neha Kapoor", guest: false, mine: false, raisedAt: "1" }];
  given = presenter({ otherId: "rohan" });
  await draw();
  expect(text()).toContain("Rohan is presenting");
  expect(one("meeting-presenting-other")?.contains(one("call-notice"))).toBe(false);
  expect(one("call-present")).toBeNull();
  await press("meeting-present-instead");
  expect(given.start).not.toHaveBeenCalled();
  const buttons = [...host.querySelectorAll<HTMLElement>('[role="dialog"] [role="button"]')];
  await act(async () => buttons.at(-1)?.click());
  expect(given.start).toHaveBeenCalledWith("rohan");
});

it("shows the pinned person in the full place and over the whole phone, and everyone again after Unpin", async () => {
  await draw();
  expect(one("call-pinned")).toBeNull();
  env.tiles = [tile("neha", { pinned: true }), tile("rohan"), tile("me")];
  env.room.window.view = { page: 1 };
  await draw();
  const large = one("call-pinned");
  expect(large?.querySelectorAll('[data-testid="meeting-tile"]')).toHaveLength(1);
  expect(large?.querySelector('[data-testid="meeting-tile"]')?.getAttribute("aria-label")).toContain("neha");
  expect(large?.querySelector('[data-testid="meeting-tile-me"]')).not.toBeNull();
  // Only the first page is received
  expect(env.room.window.dispatch).toHaveBeenCalledWith({ type: "page", page: 0 });
  await press("call-pinned-open-full");
  expect(one("call-pinned-full")).not.toBeNull();
  expect(one("call-end")).toBeNull();
  expect(text()).not.toContain("Podium drawings review");
  await press("call-pinned-leave-full");
  expect(text()).toContain("Podium drawings review");
  await press("call-unpin");
  expect(env.room.window.dispatch).toHaveBeenCalledWith({ type: "pin", key: "neha:camera" });
});

it("shows the pinned person before a shared screen, and leaves full screen when the pin is gone", async () => {
  env.tiles = [screenOf("rohan"), tile("neha", { pinned: true }), tile("rohan"), tile("me")];
  await draw();
  expect(one("call-pinned")).not.toBeNull();
  expect(one("meeting-presenting-other")).toBeNull();
  await press("call-pinned-open-full");
  env.tiles = [tile("rohan"), tile("me")];
  await draw();
  expect(one("call-pinned-full")).toBeNull();
  expect(text()).toContain("Podium drawings review");
  env.tiles = [screenOf("rohan"), tile("neha"), tile("rohan"), tile("me")];
  await draw();
  expect(one("meeting-presenting-other")).not.toBeNull();
});

it("has no Present instead and no Ask on an old server", async () => {
  env.tiles = [screenOf("rohan"), ...env.tiles];
  given = presenter({ oneAtATime: false });
  rights(HOST);
  await draw();
  expect(one("meeting-presenting-other")).not.toBeNull();
  expect(one("meeting-present-instead")).toBeNull();
  env.tiles = env.tiles.slice(1);
  await draw();
  await press("call-present");
  expect(one("present-my-screen")).not.toBeNull();
  expect(one("present-ask")).toBeNull();
});

it("asks me when the host wants me to present", async () => {
  env.asked = true;
  await draw();
  expect(text()).toContain("The host asks you to present");
  const buttons = [...host.querySelectorAll<HTMLElement>('[role="dialog"] [role="button"]')];
  await act(async () => buttons.find((button) => button.textContent === "Not now")?.click());
  expect(env.answer).toHaveBeenCalledOnce();
  expect(given.start).not.toHaveBeenCalled();
});
