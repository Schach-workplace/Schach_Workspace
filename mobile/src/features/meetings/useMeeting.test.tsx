// @vitest-environment happy-dom
// U-MEET-02 for one date of a meeting (G-MEET-C35).
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { useMeeting } from "./useMeeting";

const env = vi.hoisted(() => ({
  request: vi.fn(),
  release: vi.fn(),
  tell: undefined as ((hint: unknown) => void) | undefined,
}));
vi.mock("../../client", () => {
  class NativeApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { NativeApiError, client: { request: env.request } };
});
vi.mock("../../realtime", () => ({
  acquireRealtime: () => ({
    connection: {
      subscribe: (_room: string, listener: (hint: unknown) => void) => {
        env.tell = listener;
        return () => {
          env.tell = undefined;
        };
      },
    },
    release: env.release,
  }),
}));

const meeting = (occurrence: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => ({
  id: "m",
  conversationId: "room",
  title: "Weekly sync",
  kind: "one_time",
  state: "scheduled",
  canJoin: true,
  invitees: [],
  occurrences: [
    {
      id: "o",
      meetingId: "m",
      conversationId: "room",
      startAt: "2027-03-17T14:00:00Z",
      endAt: "2027-03-17T14:30:00Z",
      state: "scheduled",
      ...occurrence,
    },
  ],
  ...over,
});

let time: string;
const now = () => Date.parse(time);
let state: ReturnType<typeof useMeeting>;
let root: Root;
function Probe({ foreground, clock }: { foreground?: boolean; clock?: () => number }) {
  const view = useMeeting({
    company: "co",
    meetingId: "m",
    occurrenceId: "o",
    fallbackZone: "UTC",
    foreground,
    now: clock,
  });
  useLayoutEffect(() => {
    state = view;
  });
  return null;
}
const render = (props: Parameters<typeof Probe>[0] = { clock: now }) =>
  act(async () => root.render(createElement(Probe, props)));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  time = "2027-03-17T13:00:00Z";
  env.request.mockReset().mockResolvedValue(meeting());
  env.release.mockReset();
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("keeps the meeting after a failed read, says that it may be old, and drops it after a refusal", async () => {
  await render();
  expect(state).toMatchObject({ stale: false, refused: false, problem: null });
  env.request.mockRejectedValueOnce(new Error("Offline"));
  await act(async () => state.load());
  expect(state.meeting?.title).toBe("Weekly sync");
  expect(state).toMatchObject({ stale: true, refused: false, problem: { text: "Offline", refresh: false } });
  env.request.mockRejectedValueOnce(new NativeApiError(404, "not_found", "Not found"));
  await act(async () => state.load());
  expect(state).toMatchObject({
    meeting: null,
    refused: true,
    problem: { text: "This is not available any more.", refresh: false },
  });
  await act(async () => state.load());
  expect(state).toMatchObject({ stale: false, refused: false, problem: null });
});

it.each([
  ["2027-03-17T13:44:00Z", {}, { open: false, cancelled: false, ended: false }],
  ["2027-03-17T13:45:00Z", {}, { open: true, cancelled: false, ended: false }],
  ["2027-03-17T14:30:00Z", {}, { open: false, cancelled: false, ended: true }],
  ["2027-03-17T13:50:00Z", { state: "cancelled" }, { open: false, cancelled: true, ended: false }],
  ["2027-03-17T13:50:00Z", { id: "moved" }, { open: false, cancelled: true, ended: false }],
])("at %s with %o it is %o", async (at, occurrence, expected) => {
  time = at;
  env.request.mockResolvedValue(meeting(occurrence));
  await render();
  expect(state).toMatchObject(expected);
});

it("reads again when the server says that the meeting changed, but not in the background", async () => {
  await render();
  await act(async () => env.tell?.({ kind: "changed", eventKind: "message_created" }));
  expect(env.request).toHaveBeenCalledTimes(1);
  env.request.mockResolvedValue(meeting({}, { title: "Renamed" }));
  await act(async () => env.tell?.({ kind: "changed", eventKind: "meeting_updated" }));
  expect(state.meeting?.title).toBe("Renamed");
  await render({ clock: now, foreground: false });
  expect(env.tell).toBeUndefined();
  expect(env.release).toHaveBeenCalledOnce();
});

it("reads again every 30 seconds and opens by itself 15 minutes before the start", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-03-17T13:44:20Z"));
  await render({});
  expect(state.open).toBe(false);
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  expect(env.request).toHaveBeenCalledTimes(2);
  expect(state.open).toBe(false);
  await act(async () => vi.advanceTimersByTimeAsync(11_000));
  expect(state.open).toBe(true);
});
