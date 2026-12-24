// @vitest-environment happy-dom
// U-CHAT-08: who is typing and the status of the other person, over a socket that this test plays.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TYPING_TTL_MS } from "../../../../../shared/communication/presence";
import { RealtimeConnection, type RealtimeSocket } from "../../../../../shared/communication/realtime";
import { clearAllDrafts, writeDraft } from "../../../conversationDrafts";
import { useActivity, type Activity } from "./useActivity";

class FakeSocket implements RealtimeSocket {
  onopen: ((event?: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code?: number }) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  sent: Record<string, unknown>[] = [];
  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close() {}
  server(frame: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify({ v: 2, ...frame }) });
  }
}
const live = vi.hoisted(() => ({ connection: null as unknown, release: vi.fn() }));
vi.mock("../../../realtime", () => ({
  acquireRealtime: () => (live.connection ? { connection: live.connection, release: live.release } : null),
}));

const scope = { serverOrigin: "https://one.test", companyId: "c", userId: "me", conversationId: "room" };
const quiet = { typists: [], typing: "", status: "" };
let socket: FakeSocket;
let connection: RealtimeConnection;
let state: Activity;
let root: Root;

function Probe() {
  const activity = useActivity({
    company: "c",
    room: "room",
    draftScope: scope,
    names: { alex: "Alex" },
    peerId: "alex",
  });
  useLayoutEffect(() => {
    state = activity;
  });
  return null;
}
const render = () => act(async () => root.render(createElement(Probe)));
const server = (frame: Record<string, unknown>) => act(async () => socket.server(frame));
const typing = (userId: string, conversationId = "room", ttlMs = TYPING_TTL_MS) =>
  server({ type: "typing", conversationId, userId, state: "start", ttlMs });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  live.release.mockClear();
  connection = new RealtimeConnection({
    open: () => {
      socket = new FakeSocket();
      return socket;
    },
  });
  live.connection = connection;
  socket.server({ type: "hello" });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  connection.close();
  clearAllDrafts();
  vi.useRealTimers();
});

it("ends typing after 6 seconds, also when the end never arrives", async () => {
  await render();
  // The server cannot make it longer.
  await typing("alex", "room", 60_000);
  expect(state).toMatchObject({ typists: ["Alex"], typing: "Alex is typing…" });
  await act(async () => vi.advanceTimersByTimeAsync(5_990));
  expect(state.typing).toBe("Alex is typing…");
  await act(async () => vi.advanceTimersByTimeAsync(20));
  expect(state).toMatchObject({ typists: [], typing: "" });
});

it("names everybody who is typing in this chat only", async () => {
  await render();
  await typing("alex", "another-room");
  expect(state.typists).toEqual([]);
  await typing("alex");
  await act(async () => vi.advanceTimersByTimeAsync(10));
  await typing("stranger");
  expect(state.typists).toEqual(["Alex", "Someone"]);
});

it.each([
  ["online", "Online"],
  ["away", "Away"],
  ["dnd", "Do not disturb"],
  ["in_call", "In a call"],
  ["offline", "Offline"],
  ["sleeping", ""],
])("says %s as %j", async (status, words) => {
  await render();
  expect(state.status).toBe("");
  await server({ type: "presence", snapshot: true, users: [{ userId: "alex", status }] });
  expect(state.status).toBe(words);
});

it("sends typing from the draft of this chat", async () => {
  await render();
  await act(async () => {
    writeDraft(scope, { body: "On my way" });
    writeDraft(scope, { body: "" });
  });
  expect(socket.sent.filter((frame) => frame.type === "typing")).toEqual([
    { type: "typing", conversationId: "room", state: "start" },
    { type: "typing", conversationId: "room", state: "stop" },
  ]);
});

it("shows nothing without a live connection, and gives it back at the end", async () => {
  await render();
  await server({ type: "presence", snapshot: true, users: [{ userId: "alex", status: "online" }] });
  await act(async () => socket.onclose?.({ code: 1006 }));
  expect(state).toEqual(quiet);
  await act(async () => root.unmount());
  expect(live.release).toHaveBeenCalledOnce();
  live.connection = null;
  root = createRoot(document.createElement("div"));
  await render();
  expect(state).toEqual(quiet);
});
