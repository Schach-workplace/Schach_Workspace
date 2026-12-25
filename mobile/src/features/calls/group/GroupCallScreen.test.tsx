// @vitest-environment happy-dom
// The page of a group call: a pinned person and a shared screen get the full place, and the whole phone when asked.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GroupCallScreen, type GroupCallScreenProps } from "./GroupCallScreen";

const env = vi.hoisted(() => ({ room: {} as any, tiles: [] as any[], recording: { recording: false } as any }));
vi.mock("../engine/callRoomContext", () => ({ useCallRoom: () => env.room }));
vi.mock("../engine/useCallMedia", () => ({
  useCallMedia: () => ({ microphoneOn: true, cameraOn: true, problem: "", toggleCamera: vi.fn(), toggleMicrophone: vi.fn() }),
}));
vi.mock("./useDirectChat", () => ({ useDirectChat: () => vi.fn() }));
vi.mock("../one/useOpenChat", () => ({ useOpenChat: () => vi.fn() }));
vi.mock("../parts/useNewMessages", () => ({ useNewMessages: () => false }));
vi.mock("./useGroupStage", () => ({
  useGroupStage: () => ({
    tiles: env.tiles, away: [], page: 0, shown: new Set(), trackOf: () => undefined, inCall: env.tiles.length, otherPresents: false,
  }),
}));
vi.mock("./CallPeopleSheet", () => ({ CallPeopleSheet: () => null }));
vi.mock("../../meetings/webinar/StageSheet", () => ({ StageSheet: () => null }));
vi.mock("../sheets/CallToolSheets", () => ({ CallToolSheets: () => null }));
vi.mock("../sheets/CallSigns", () => ({
  RecordingLine: ({ recording }: any) => (recording.recording ? createElement("b", { "data-testid": "recording-sign" }) : null),
  CaptionLines: () => null,
}));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => ({ session: { user: { id: "me" } } }) }));
vi.mock("@livekit/react-native", () => ({ VideoTrack: () => null, isTrackReference: () => false }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => vi.fn(), MessageLayer: () => null }));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }) }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return { ...web, AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true } };
});

const tile = (id: string, more: Record<string, unknown> = {}, source = "camera") => ({
  key: `${id}:${source}`,
  person: { key: `${id}:${source}`, identity: id, name: id, label: id, local: id === "me", source, hasVideo: true, micOff: false },
  userId: id, state: "in_call", speaking: false, pinned: false, weak: false, ...more,
});
const props = {
  group: { facts: null, people: [], nameOf: (id: string) => id, myName: "Rohan Mehta" },
  requests: { present: { state: { notice: "" } }, told: "", problem: "", mayPresent: false },
  tools: { recording: env.recording, captions: {} },
} as unknown as GroupCallScreenProps;

let root: Root;
let host: HTMLElement;
const draw = () => act(async () => root.render(<GroupCallScreen {...props} />));
const one = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) =>
  act(async () => {
    const target = one(id);
    if (!target) throw new Error(`No ${id}`);
    target.click();
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.recording.recording = false;
  env.room = {
    name: "Site team", video: true, facing: "user", connected: true, reconnecting: false, status: "Connected", company: "c1",
    deviceNotice: "", error: "", canEnd: false, ending: false, publish: undefined, leave: vi.fn(), end: vi.fn(),
    media: { notice: "", failure: "" }, interruption: { notice: "" }, connection: { call: { conversationId: "chat" } },
    window: { view: { page: 0 }, dispatch: vi.fn(), setMinimized: vi.fn() },
  };
  env.tiles = [tile("aditi"), tile("neha"), tile("me")];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("gives a pinned person the full place, then the whole phone, and everyone again after Unpin", async () => {
  await draw();
  expect(one("group-page-1")).not.toBeNull();
  env.tiles = [tile("neha", { pinned: true }), tile("aditi"), tile("me")];
  await draw();
  expect(one("group-page-1")).toBeNull();
  expect(one("call-pinned")?.querySelectorAll('[data-testid="meeting-tile"]')).toHaveLength(1);
  await press("call-pinned-open-full");
  expect(one("call-end")).toBeNull();
  expect(host.textContent).not.toContain("Site team");
  await press("call-pinned-leave-full");
  expect(one("call-end")).not.toBeNull();
  await press("call-unpin");
  expect(env.room.window.dispatch).toHaveBeenCalledWith({ type: "pin", key: "neha:camera" });
});

it("shows a shared screen large by itself, with the people small below and full screen", async () => {
  env.tiles = [tile("aditi", {}, "screen_share"), ...env.tiles];
  env.room.window.view = { page: 1 };
  env.recording.recording = true;
  await draw();
  expect(host.textContent).toContain("aditi is presenting");
  expect(one("meeting-small-tiles")?.querySelectorAll('[data-testid^="meeting-tile"]')).toHaveLength(3);
  expect(env.room.window.dispatch).toHaveBeenCalledWith({ type: "page", page: 0 });
  await press("meeting-full");
  expect(one("meeting-full-screen")).not.toBeNull();
  expect(one("call-end")).toBeNull();
  // The red sign stays
  expect(one("recording-sign")).not.toBeNull();
  // The person stops: the call is back by itself
  env.tiles = env.tiles.slice(1);
  await draw();
  expect(one("call-end")).not.toBeNull();
  expect(one("group-page-1")).not.toBeNull();
});

it("shows my own shared screen to nobody but the others", async () => {
  env.tiles = [...env.tiles, tile("me", {}, "screen_share")];
  await draw();
  expect(one("meeting-presenting-other")).toBeNull();
});
