// @vitest-environment happy-dom
// T042 on mobile: the call follows its person between rooms with the
// microphone as it was; a host runs the rooms from a sheet.
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ request: vi.fn(), listeners: [] as ((m: any) => void)[] }));
vi.mock("@livekit/react-native", () => ({ useLocalParticipant: () => ({ isMicrophoneEnabled: false, isCameraEnabled: false }) }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key-1" }));
vi.mock("./client", () => {
  class NativeApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { NativeApiError, client: { request: h.request, requestCall: h.request } };
});
vi.mock("./realtime", () => ({
  acquireRealtime: () => ({
    connection: {
      onModeration: (l: (m: any) => void) => {
        h.listeners.push(l);
        return () => (h.listeners = h.listeners.filter((x) => x !== l));
      },
    },
    release: () => undefined,
  }),
}));
vi.mock("./GluestackUI", () => ({
  Text: ({ children }: any) => createElement("span", {}, children),
  Box: ({ children }: any) => createElement("div", {}, children),
  TextInput: ({ value, onChangeText }: any) => createElement("textarea", { value, onChange: (e: any) => onChangeText(e.target.value) }),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Sheet: ({ children, title }: any) => createElement("section", { "aria-label": title }, children),
  Action: ({ title, onPress, disabled }: any) => createElement("button", { onClick: onPress, disabled }, title),
}));
vi.mock("./MobileUI", () => ({ StatusNotice: ({ children }: any) => createElement("p", { role: "alert" }, children) }));
vi.mock("./copy", () => ({ copy: {} }));

import { NativeApiError } from "./client";
import { BreakoutStatus, LocalCallMedia, useCallBreakouts } from "./CallBreakouts";
import { joinNativePlace } from "./callPlace";
import type { CallConnection } from "./Workspace";

const BASE = "/companies/co/meetings/m1/occurrences/o1/breakouts";
const MAIN = { place: "main", generation: 0 };
const ROOM = { place: "room", roomId: "r1", roomName: "Blue", generation: 2, canReturn: true };
const view = (extra: Record<string, unknown> = {}) => ({ meetingId: "m1", occurrenceId: "o1", callId: "c1", state: "open", generation: 1, version: 3, me: MAIN, ...extra });
const call = { id: "c1", kind: "audio", version: 1 };

let state: Record<string, unknown>;
let sent: { path: string; body: any }[];
let roomToken = "room-jwt";
let container: HTMLElement;
let root: ReturnType<typeof createRoot>;
let shown: { connection: CallConnection | null; audio?: boolean; disconnected: (token: string, reason?: number) => Promise<void> };
const meeting = (...publishSources: string[]) => ({ meetingId: "m1", occurrenceId: "o1", publishSources });

function Call({ first }: { first: CallConnection }) {
  const [connection, setConnection] = useState<CallConnection | null>(first);
  const breakouts = useCallBreakouts({ company: "co", device: "d1", connection, onMove: setConnection, onOver: () => setConnection(null) });
  shown = { connection, audio: breakouts.startWith?.audio, disconnected: breakouts.disconnected };
  return createElement(
    "div",
    {},
    connection && breakouts.remember ? createElement(LocalCallMedia, { onChange: breakouts.remember }) : null,
    createElement(BreakoutStatus, { company: "co", state: breakouts }),
  );
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const start = async () => {
  const first = await joinNativePlace("co", "d1", "c1");
  await act(async () => root.render(createElement(Call, { first })));
  await settle();
};
const press = async (title: string) => {
  const button = [...container.querySelectorAll("button")].find((b) => b.textContent === title);
  if (!button) throw new Error(`no button ${title} in ${container.textContent}`);
  await act(async () => button.click());
  await settle();
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  h.listeners = [];
  sent = [];
  roomToken = "room-jwt";
  state = view({ state: "none" });
  h.request.mockReset();
  h.request.mockImplementation(async (path: string, method = "GET", body?: unknown) => {
    if (method === "GET") return state;
    sent.push({ path, body });
    if (path.endsWith("/calls/c1/token")) return { token: "main-jwt", url: "wss://main", call, meeting: meeting("microphone") };
    if (path === `${BASE}/token`) return { token: roomToken, url: "wss://room", call, meeting: meeting("microphone") };
    return { changed: true, breakouts: state };
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it("follows a move with the microphone as it was, and returns", async () => {
  await start();
  expect(sent[0]).toEqual({ path: "/companies/co/calls/c1/token", body: { deviceId: "d1", breakouts: true } });
  expect([shown.connection?.token, shown.audio]).toEqual(["main-jwt", undefined]);
  state = view({ me: ROOM, announcements: [{ id: "n", text: "Wrap up", authorName: "Hana" }] });
  await act(async () => h.listeners.forEach((l) => l({ action: "breakout_moved", callId: "c1" })));
  await settle();
  expect([shown.connection?.token, shown.audio]).toEqual(["room-jwt", false]);
  expect(sent.at(-1)?.body).toEqual({ deviceId: "d1", roomId: "r1", generation: 2 });
  expect(container.textContent).toContain("Breakout room: Blue");
  expect(container.textContent).toContain("Hana: Wrap up");
  await press("Return to the main room");
  expect(sent.find((s) => s.path === `${BASE}/return`)?.body).toEqual({ generation: 2 });
  // The rooms close and the server ends the old transport.
  state = view({ state: "closed" });
  await act(async () => shown.disconnected("room-jwt", 4));
  await settle();
  expect(shown.connection?.token).toBe("main-jwt");
});

it("ends the call screen when the call is over, not when an older room reports", async () => {
  await start();
  await act(async () => shown.disconnected("some-older-jwt"));
  expect(shown.connection?.token).toBe("main-jwt");
  await act(async () => shown.disconnected("main-jwt", 4));
  expect(shown.connection).toBeNull();
});

it("gets a fresh token for the same room when the old one is refused (T039)", async () => {
  state = view({ me: ROOM });
  await start();
  expect(shown.connection?.token).toBe("room-jwt");
  roomToken = "fresh-jwt";
  await act(async () => shown.disconnected("room-jwt", undefined));
  await settle();
  expect(shown.connection?.token).toBe("fresh-jwt");
  expect(sent.some((s) => s.path.endsWith("/calls/c1/token"))).toBe(false);
});

it("joins an ordinary call as before", async () => {
  h.request.mockImplementation(async (path: string, method = "GET", body?: unknown) => {
    if (method === "GET") throw new NativeApiError(404, "not_found", "Not found.");
    sent.push({ path, body });
    return { token: "jwt", url: "wss://x", call };
  });
  const first = await joinNativePlace("co", "d1", "c1");
  expect([first.place, sent]).toEqual([null, [{ path: "/companies/co/calls/c1/token", body: { deviceId: "d1" } }]]);
  await act(async () => root.render(createElement(Call, { first })));
  expect(h.listeners.length).toBe(0);
  expect(container.textContent).toBe("");
});

it("lets a host split, open, move and close", async () => {
  const people = [
    { kind: "member", id: "me", name: "Hana", role: "host" },
    { kind: "member", id: "ana", name: "Ana", role: "participant", generation: 5 },
    { kind: "member", id: "old", name: "Olaf", role: "participant", supported: false },
  ];
  state = view({ state: "none", version: 0, canManage: true, people });
  await start();
  await press("Breakout rooms");
  await press("Split people evenly");
  const open = view({ canManage: true, version: 2, rooms: [{ id: "r1", name: "Room 1" }, { id: "r2", name: "Room 2" }], people: people.map((p) => (p.id === "ana" ? { ...p, roomId: "r1", inRoom: true } : p)) });
  state = open;
  await press("Open rooms");
  expect(sent.slice(1).map((s) => s.path)).toEqual([BASE, `${BASE}/open`]);
  expect(sent[1].body.rooms.map((r: any) => r.people)).toEqual([[{ kind: "member", id: "ana" }], []]);
  const olaf = [...container.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Olaf"));
  expect(olaf?.disabled).toBe(true);
  await press("Ana · Room 1");
  await press("Put in Room 2");
  expect(sent.at(-1)).toEqual({ path: `${BASE}/move`, body: { kind: "member", id: "ana", roomId: "r2", generation: 5 } });
  await press("Close in 1 min");
  expect(sent.at(-1)).toEqual({ path: `${BASE}/close`, body: { generation: 1, afterSeconds: 60 } });
});
