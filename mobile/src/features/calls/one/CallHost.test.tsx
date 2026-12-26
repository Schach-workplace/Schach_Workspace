// @vitest-environment happy-dom
// U-CALL-17: every kind of call has its new page, in one connection. After the call there is the card.
import { act, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CallConnection } from "../../shell/workspaceTypes";
import { CallHost } from "./CallHost";
import type { CallTrace } from "./OneCall";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  opened: 0,
  ending: null as object | null,
}));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../../calls/stage/callOutlet", () => ({ CallOutlet: () => null }));
vi.mock("../engine/CallRoom", () => ({
  CallRoom: ({ children }: { children: ReactNode }) => {
    useEffect(() => void env.opened++, []);
    return children;
  },
}));
vi.mock("../group/GroupCall", () => ({ GroupCall: () => "tiles" }));
vi.mock("../parts/MeetingSlot", () => ({ MeetingSlot: () => "meeting" }));
vi.mock("./OneCall", () => ({
  OneCall: ({ person, note }: { person: { name: string }; note: (news: CallTrace) => void }) => {
    useEffect(() => note({ startedByMe: true }), [note]);
    return `with ${person.name}`;
  },
}));
vi.mock("../parts/CallSurface", () => ({ CallSurface: ({ children }: { children: ReactNode }) => children }));
vi.mock("../incoming/ConsentSheet", () => ({ ConsentSheet: () => null }));
vi.mock("./CallEndedScreen", () => ({ CallEndedScreen: ({ person, ending }: { person: { name: string }; ending: string }) => `${person.name} ${ending}` }));
vi.mock("./CallBlockedScreen", () => ({ CallBlockedScreen: () => "blocked" }));
vi.mock("./callTrace", () => ({ completeTrace: async (trace: object) => trace, traceEnding: () => env.ending }));
vi.mock("./useCallAgain", () => ({ useCallAgain: () => ({ start: vi.fn(), starting: false, consent: { view: null, onAnswer: vi.fn() } }) }));
vi.mock("./useOpenChat", () => ({ useOpenChat: () => vi.fn() }));
const takeBack = vi.hoisted(() => vi.fn());
vi.mock("../../../ui/Message", () => ({ useTakeBack: () => takeBack }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const chats = [
  { id: "direct", kind: "dm", title: "Aditi Rao", peerId: "aditi" },
  { id: "group", kind: "group", title: "Site B" },
];
const people = [{ id: "aditi", name: "Aditi Rao" }];
const connection = (conversationId: string, call: Partial<CallConnection["call"]> = {}, more: Partial<CallConnection> = {}): CallConnection => ({
  token: "t",
  url: "u",
  call: { id: "call-" + conversationId, kind: "audio", version: 1, conversationId, ...call },
  ...more,
});

let root: Root;
let host: HTMLElement;
const show = (call: CallConnection | null, changes: object = {}) => {
  env.w = { company: "c", session: { user: { id: "me" } }, work: { people, me: { role: "member" } }, conversations: chats, call, ...changes };
  return act(async () => root.render(<CallHost />));
};

beforeEach(() => {
  env.opened = 0;
  env.ending = null;
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => act(async () => root.unmount()));

it("takes an old Could not call back as soon as a call runs", async () => {
  takeBack.mockClear();
  await show(null);
  expect(takeBack).not.toHaveBeenCalled();
  await show(connection("direct"));
  expect(takeBack).toHaveBeenCalledExactlyOnceWith("call");
});

it("has a page for two people and tiles for a group", async () => {
  await show(null);
  expect(host.textContent).toBe("");
  await show(connection("direct"));
  expect(host.textContent).toBe("with Aditi Rao");
  await show(connection("group"));
  expect(host.textContent).toBe("tiles");
});

it.each([
  ["a huddle", { mode: "huddle" }],
  ["a voice room", { mode: "voice_room" }],
  ["a stage", { mode: "voice_room", stage: true }],
])("has tiles for %s, also in a direct chat", async (_name, call) => {
  await show(connection("direct", call));
  expect(host.textContent).toBe("tiles");
});

it("gives a meeting its own room, tools and small groups", async () => {
  await show(connection("group", {}, { meeting: { meetingId: "m", occurrenceId: "o", publishSources: ["microphone"] } }));
  expect(host.textContent).toBe("meeting");
  // MeetingSlot brings the connection itself
  expect(env.opened).toBe(0);
});

it("keeps the connection when the chat is read later, and the page when the chat goes away", async () => {
  await show(connection("direct"), { conversations: [] });
  expect(host.textContent).toBe("tiles");
  await show(connection("direct"));
  expect(host.textContent).toBe("with Aditi Rao");
  await show(connection("direct"), { conversations: [] });
  expect(host.textContent).toBe("with Aditi Rao");
  expect(env.opened).toBe(1);
});

it("shows the card after a call between two, and none when there is nothing to tell", async () => {
  env.ending = { ending: "busy", talked: "" };
  await show(connection("direct"));
  await show(null);
  expect(host.textContent).toBe("Aditi Rao busy");
  // The next call takes its place
  env.ending = null;
  await show(connection("direct", { id: "next" }));
  expect(host.textContent).toBe("with Aditi Rao");
  await show(null);
  expect(host.textContent).toBe("");
});

it("never shows the card of another company", async () => {
  env.ending = { ending: "ended", talked: "" };
  await show(connection("direct"));
  await show(null, { company: "other" });
  expect(host.textContent).toBe("");
});
