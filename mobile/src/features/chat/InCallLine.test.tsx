// @vitest-environment happy-dom
// C-CHAT-23: a chat during a call: Return opens the call, and a voice note waits until the call is over.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { holdCallAudio, releaseCallAudio } from "../../callAudio";
import type { Conversation } from "../shell/workspaceTypes";
import { InCallSlot } from "./slots/InCallSlot";
import { VoiceNote } from "./VoiceNote";

const env = vi.hoisted(() => ({
  w: {} as any, huddle: null as any, say: vi.fn(), openCall: vi.fn(() => true), onOpen: vi.fn(), onPlay: vi.fn(), push: vi.fn(),
}));
vi.mock("expo-router", () => ({ useFocusEffect: () => {}, router: { push: env.push } }));
vi.mock("../../client", () => ({ client: { endpoint: "https://fixture.test", token: "t" } }));
vi.mock("../../huddle", () => ({ useHuddle: () => ({ state: env.huddle, reload: vi.fn() }) }));
vi.mock("../calls/engine/useRecordingConsent", () => ({ useRecordingConsent: () => ({ ask: vi.fn(), view: null, answer: vi.fn() }) }));
vi.mock("../calls/huddle/VoiceRoomCard", () => ({ VoiceRoomCard: () => null }));
vi.mock("../calls/incoming/ConsentSheet", () => ({ ConsentSheet: () => null }));
vi.mock("../calls/start/RunningCallLine", () => ({ RunningCallLine: () => null }));
vi.mock("../calls/start/useJoinCall", () => ({ useJoinCall: () => ({}) }));
vi.mock("../calls/mini/callView", () => ({ openCall: env.openCall, showCallLine: () => () => {} }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("./logic/useVoicePlayer", () => ({ useVoicePlayer: () => ({ toggle: vi.fn(), seek: vi.fn(), playing: true }) }));
vi.mock("./parts/VoiceWaveforms", () => ({ useVoiceWaveform: () => ({ duration: 12 }) }));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", () => vi.importActual("react-native-web"));

const chat = { id: "r", title: "", kind: "dm", peerId: "aditi", archived: false } as Conversation;
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.huddle = null;
  let clock = Date.parse("2026-12-24T08:00:00Z");
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
  env.w = {
    company: "c", foreground: true, call: { call: { id: "call", kind: "audio", version: 1, conversationId: "r" } },
    work: { me: { role: "member" }, people: [{ id: "aditi", name: "Aditi Rao" }] },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});
const press = (start: string) =>
  act(async () => host.querySelector<HTMLElement>(`[aria-label^="${start}"]`)!.click());

it("leads back to the call, and to the page of the calls when no window answers", async () => {
  await act(async () => root.render(<InCallSlot conversation={chat} onOpen={env.onOpen} />));
  expect(host.textContent).toContain("Call with Aditi");
  expect(host.textContent).toContain("You are still in this call");
  await press("Return");
  expect(env.openCall).toHaveBeenCalledOnce();
  expect(env.onOpen).not.toHaveBeenCalled();
  env.openCall.mockReturnValueOnce(false);
  await press("Return");
  expect(env.onOpen).toHaveBeenCalledOnce();
});

it("leads from the chat of a group back to its meeting, and says that guests do not read here", async () => {
  env.w.call.meeting = { meetingId: "m", occurrenceId: "o", publishSources: [] };
  const team = { id: "r", title: "Site team", kind: "group", archived: false } as Conversation;
  await act(async () => root.render(<InCallSlot conversation={team} onOpen={env.onOpen} />));
  expect(host.textContent).toContain("Meeting with Site team");
  expect(host.textContent).toContain("Guests of the meeting do not see it.");
  await press("Return");
  expect(env.openCall).toHaveBeenCalledOnce();
});

it("leads to the webinar of a stage", async () => {
  env.w.call = null;
  env.w.session = { user: { id: "me" } };
  env.huddle = { voiceRoom: { stage: true }, session: null };
  const channel = { id: "s", title: "Safety talks", kind: "channel", archived: false } as Conversation;
  await act(async () => root.render(<InCallSlot conversation={channel} onOpen={env.onOpen} />));
  await act(async () => host.querySelector<HTMLElement>('[data-testid="chat-webinar"]')!.click());
  expect(env.push).toHaveBeenCalledWith({ pathname: "/meeting/webinar", params: { company: "c", id: "s" } });
  env.huddle = { voiceRoom: { stage: false }, session: null };
  await act(async () => root.render(<InCallSlot conversation={{ ...channel, id: "v" }} onOpen={env.onOpen} />));
  expect(host.querySelector('[data-testid="chat-webinar"]')).toBeNull();
});

it("does not play a voice note during the call and says when it can", async () => {
  await act(async () =>
    root.render(
      <VoiceNote
        name="Aditi Rao"
        time="4:12 pm"
        company="c"
        conversation="r"
        recording={{ id: "v1", kind: "audio", fileName: "note.m4a", size: 100 } as any}
        active={false}
        onPlay={env.onPlay}
      />,
    ),
  );
  await act(async () => holdCallAudio());
  await press("Play voice note from Aditi Rao");
  expect(env.onPlay).not.toHaveBeenCalled();
  expect(env.say).toHaveBeenCalledWith({ kind: "info", title: "You can play voice notes after the call" });

  await act(async () => releaseCallAudio(Promise.resolve()));
  await press("Play voice note from Aditi Rao");
  expect(env.onPlay).toHaveBeenCalledOnce();
});
