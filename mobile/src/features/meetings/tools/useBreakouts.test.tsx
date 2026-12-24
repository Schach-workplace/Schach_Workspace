// @vitest-environment happy-dom
// M9-T13.1: the cases of the old CallBreakouts, for the hook: the call follows its person between the rooms.
import { act, createElement, useLayoutEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { joinNativePlace } from "../../../callPlace";
import { NativeApiError } from "../../../client";
import type { CallConnection } from "../../shell/workspaceTypes";
import { LocalCallMedia, useCallBreakouts, type CallBreakouts } from "./useBreakouts";

const env = vi.hoisted(() => ({ request: vi.fn(), listeners: [] as ((notice: { action: string; callId: string }) => void)[] }));
vi.mock("@livekit/react-native", () => ({ useLocalParticipant: () => ({ isMicrophoneEnabled: false, isCameraEnabled: false }) }));
vi.mock("../../../client", () => {
  class NativeApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { NativeApiError, client: { request: env.request, requestCall: env.request } };
});
vi.mock("../../../realtime", () => ({
  acquireRealtime: () => ({
    connection: {
      onModeration: (listener: (typeof env.listeners)[number]) => {
        env.listeners.push(listener);
        return () => (env.listeners = env.listeners.filter((one) => one !== listener));
      },
    },
    release: () => undefined,
  }),
}));

const BASE = "/companies/co/meetings/m1/occurrences/o1/breakouts";
const ROOM = { place: "room", roomId: "r1", roomName: "Blue", generation: 2, canReturn: true };
const view = (more: Record<string, unknown> = {}) => ({
  meetingId: "m1", occurrenceId: "o1", callId: "c1", state: "open", generation: 1, version: 3,
  me: { place: "main", generation: 0 }, ...more,
});
const call = { id: "c1", kind: "audio", version: 1 };
const meeting = { meetingId: "m1", occurrenceId: "o1", publishSources: ["microphone"] };

let state: Record<string, unknown>;
let sent: { path: string; body: unknown }[];
let roomToken: string;
let now: { connection: CallConnection | null; breakouts: CallBreakouts };
let root: Root;

function Call({ first }: { first: CallConnection }) {
  const [connection, setConnection] = useState<CallConnection | null>(first);
  const breakouts = useCallBreakouts({
    company: "co", device: "d1", connection, onMove: setConnection, onOver: () => setConnection(null),
  });
  useLayoutEffect(() => {
    now = { connection, breakouts };
  });
  return connection && breakouts.remember ? createElement(LocalCallMedia, { onChange: breakouts.remember }) : null;
}
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));
const start = async () => {
  const first = await joinNativePlace("co", "d1", "c1");
  await act(async () => root.render(createElement(Call, { first })));
  await settle();
};
const tell = async (action: string) => {
  await act(async () => env.listeners.forEach((listener) => listener({ action, callId: "c1" })));
  await settle();
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.listeners = [];
  sent = [];
  roomToken = "room-jwt";
  state = view({ state: "none" });
  env.request.mockReset();
  env.request.mockImplementation(async (path: string, method = "GET", body?: unknown) => {
    if (method === "GET") return state;
    sent.push({ path, body });
    if (path.endsWith("/calls/c1/token")) return { token: "main-jwt", url: "wss://main", call, meeting };
    if (path === `${BASE}/token`) return { token: roomToken, url: "wss://room", call, meeting };
    return { changed: true, breakouts: state };
  });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
});

it("follows a move with the microphone as it was, and comes back when the rooms close", async () => {
  await start();
  expect(now.connection?.token).toBe("main-jwt");
  expect(now.breakouts.startWith).toBeUndefined();
  state = view({ me: ROOM });
  await tell("breakout_moved");
  expect(now.connection?.token).toBe("room-jwt");
  expect(now.breakouts.startWith).toEqual({ audio: false, video: false });
  expect(now.breakouts.view?.me.roomName).toBe("Blue");
  expect(sent.at(-1)?.body).toEqual({ deviceId: "d1", roomId: "r1", generation: 2 });
  // The rooms close and the server ends the old connection
  state = view({ state: "closed" });
  await act(async () => now.breakouts.disconnected("room-jwt", 4));
  await settle();
  expect(now.connection?.token).toBe("main-jwt");
});

it("says that the groups closed in the words of the app", async () => {
  await start();
  state = view({ state: "closed" });
  await tell("breakout_closed");
  expect(now.breakouts.told).toBe("The small groups are closed. You are back in the main room.");
});

it("ends the call when it is over, not when an older room reports", async () => {
  await start();
  await act(async () => now.breakouts.disconnected("some-older-jwt"));
  expect(now.connection?.token).toBe("main-jwt");
  await act(async () => now.breakouts.disconnected("main-jwt", 4));
  expect(now.connection).toBeNull();
});

it("gets a new token for the same room when the old one is refused (T039)", async () => {
  state = view({ me: ROOM });
  await start();
  expect(now.connection?.token).toBe("room-jwt");
  roomToken = "fresh-jwt";
  await act(async () => now.breakouts.disconnected("room-jwt", undefined));
  await settle();
  expect(now.connection?.token).toBe("fresh-jwt");
  expect(sent.some(({ path }) => path.endsWith("/calls/c1/token"))).toBe(false);
});

it("does nothing in an ordinary call", async () => {
  env.request.mockImplementation(async (path: string, method = "GET", body?: unknown) => {
    if (method === "GET") throw new NativeApiError(404, "not_found", "Not found.");
    sent.push({ path, body });
    return { token: "jwt", url: "wss://x", call };
  });
  await start();
  expect(sent).toEqual([{ path: "/companies/co/calls/c1/token", body: { deviceId: "d1" } }]);
  expect(env.listeners).toHaveLength(0);
  expect(now.breakouts).toMatchObject({ view: null, told: "", error: "", remember: undefined });
});
