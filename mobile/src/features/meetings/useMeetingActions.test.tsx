// @vitest-environment happy-dom
// U-MEET-04: an action on an old version changes nothing, the page loads the new state and the person decides again.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MeetingOccurrence } from "../../../../shared/communication/meetings";
import { NativeApiError } from "../../client";
import { useInvitePeople, useMeetingActions, useMoveMeeting } from "./useMeetingActions";

const env = vi.hoisted(() => ({ request: vi.fn(), ics: vi.fn(), share: vi.fn(), sent: vi.fn() }));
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
  return { NativeApiError, client: { generation: 1, request: env.request, requestMeetingIcs: env.ics } };
});
vi.mock("../../shareDocument", () => ({ shareDocument: env.share }));
vi.mock("../shell/unsavedForm", () => ({ useUnsavedForm: () => env.sent }));

const occurrence: MeetingOccurrence = {
  id: "o",
  meetingId: "m",
  conversationId: "room",
  recurrenceLocal: "2027-03-17T19:30",
  localStart: "2027-03-17T19:30",
  timeZone: "Asia/Kolkata",
  startAt: "2027-03-17T14:00:00Z",
  endAt: "2027-03-17T14:30:00Z",
  resolution: "exact",
  state: "scheduled",
  overridden: false,
  version: 3,
  sequence: 1,
  meetingVersion: 7,
};
const conflict = () => new NativeApiError(409, "version_conflict", "stale");
const onSettled = vi.fn();
const onSaved = vi.fn();

let root: Root;
/** Runs a hook and gives a way to read its newest answer. */
async function mount<T>(useIt: () => T) {
  let latest!: T;
  function Probe() {
    const value = useIt();
    useLayoutEffect(() => {
      latest = value;
    });
    return null;
  }
  await act(async () => root.render(createElement(Probe)));
  return () => latest;
}
const actions = () => mount(() => useMeetingActions({ company: "co", userId: "me", onSettled }));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.resetAllMocks();
  env.request.mockResolvedValue({});
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
});

it("sends nothing again after a conflict, loads the new state and then uses the new version", async () => {
  const get = await actions();
  env.request.mockRejectedValueOnce(conflict());
  await act(async () => {
    expect(await get().answer(occurrence, "accepted", false)).toBe(false);
  });
  expect(get().problem).toMatchObject({ refresh: true, text: expect.stringContaining("changed since you opened it") });
  expect(get().busy).toBe("");
  expect(env.request).toHaveBeenCalledOnce();
  expect(onSettled).toHaveBeenCalledOnce();
  await act(async () => {
    expect(await get().answer({ ...occurrence, version: 4 }, "accepted", false)).toBe(true);
  });
  expect(env.request).toHaveBeenLastCalledWith("/companies/co/meetings/m/rsvp", "POST", {
    response: "accepted",
    occurrenceId: "o",
    expectedVersion: 4,
  });
  expect(get().problem).toBeNull();
});

it("uses the version of the date for one date and the version of the meeting for all of it", async () => {
  const get = await actions();
  await act(async () => get().answer(occurrence, "declined", true));
  await act(async () => get().cancel(occurrence, false));
  await act(async () => get().cancel(occurrence, true));
  await act(async () => get().takeOver(occurrence));
  await act(async () => get().giveTo({ id: "m", version: 8 }, "peer"));
  expect(env.request.mock.calls).toEqual([
    ["/companies/co/meetings/m/rsvp", "POST", { response: "declined", expectedVersion: 7 }],
    ["/companies/co/meetings/m/cancel", "POST", { occurrenceId: "o", expectedVersion: 3 }],
    ["/companies/co/meetings/m/cancel", "POST", { expectedVersion: 7 }],
    ["/companies/co/meetings/m/organizer", "POST", { expectedVersion: 7, userId: "me" }],
    ["/companies/co/meetings/m/organizer", "POST", { expectedVersion: 8, userId: "peer" }],
  ]);
});

it("sends one request for two presses", async () => {
  const get = await actions();
  let answer!: (value: unknown) => void;
  env.request.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  await act(async () => {
    void get().cancel(occurrence, false);
    void get().cancel(occurrence, false);
  });
  expect(env.request).toHaveBeenCalledOnce();
  expect(get().busy).toBe("ocancel");
  await act(async () => answer({}));
  expect(get().busy).toBe("");
});

it("shares the file of the server, and tells when that failed", async () => {
  const get = await actions();
  env.ics.mockResolvedValue("BEGIN:VCALENDAR");
  await act(async () => get().shareFile(occurrence));
  expect(env.ics).toHaveBeenCalledWith("co", "m");
  expect(env.share.mock.calls[0].slice(0, 2)).toEqual(["meeting.ics", "BEGIN:VCALENDAR"]);
  expect(env.share.mock.calls[0][2]()).toBe(true);
  env.share.mockRejectedValueOnce(new Error("Sharing is unavailable on this device."));
  await act(async () => get().shareFile(occurrence));
  expect(get().problem).toEqual({ text: "Sharing is unavailable on this device.", refresh: false });
});

it("moves a date only with a valid time and length, and stays open after a conflict", async () => {
  const get = await mount(() => useMoveMeeting({ company: "co", occurrence, onSaved }));
  expect(get()).toMatchObject({ date: "2027-03-17", time: "19:30", duration: "30" });
  await act(async () => get().set({ time: "" }));
  await act(async () => get().submit());
  expect(get().problem?.text).toBe("Choose a valid date and time.");
  await act(async () => get().set({ time: "20:00", duration: "1.5" }));
  await act(async () => get().submit());
  expect(get().problem?.text).toContain("whole minutes");
  expect(env.request).not.toHaveBeenCalled();

  await act(async () => get().set({ duration: "45" }));
  env.request.mockRejectedValueOnce(conflict());
  await act(async () => get().submit());
  expect(get().problem?.refresh).toBe(true);
  expect(onSaved).not.toHaveBeenCalled();
  await act(async () => get().submit());
  expect(env.request).toHaveBeenLastCalledWith("/companies/co/meetings/m/occurrences/o", "PATCH", {
    expectedVersion: 3,
    localStart: "2027-03-17T20:00",
    durationMinutes: 45,
  });
  expect(env.sent).toHaveBeenCalledOnce();
  expect(onSaved).toHaveBeenCalledOnce();
});

it("invites only people of the chat who are not invited, and loads again when the organizer changed", async () => {
  const meeting = {
    id: "m",
    conversationId: "room",
    organizerId: "me",
    title: "Weekly sync",
    kind: "one_time",
    state: "scheduled",
    version: 4,
    canManage: true,
    invitees: [{ userId: "alice", role: "attendee", response: "accepted" }],
  };
  let canManage = true;
  env.request.mockImplementation(async (path: string) =>
    path.endsWith("/conversations/room")
      ? { members: [{ userId: "me" }, { userId: "alice" }, { userId: "peer" }, { userId: "gone", active: false }] }
      : { ...meeting, canManage },
  );
  const get = await mount(() =>
    useInvitePeople({ company: "co", meetingId: "m", conversationId: "room", onSaved }),
  );
  expect(get().candidates.map((m) => m.userId)).toEqual(["peer"]);
  expect(get()).toMatchObject({ existing: 1, allowed: true, canSend: false });
  await act(async () => get().setChosen(["peer", "alice"]));
  expect(get()).toMatchObject({ outdated: true, canSend: false });
  await act(async () => get().dropOutdated());
  expect(get()).toMatchObject({ chosen: ["peer"], canSend: true });

  env.request.mockRejectedValueOnce(new NativeApiError(403, "forbidden", "Only the organizer can invite."));
  await act(async () => get().submit());
  expect(get()).toMatchObject({ problem: { refresh: true }, canSend: false });
  expect(onSaved).not.toHaveBeenCalled();
  canManage = false;
  await act(async () => get().refresh());
  expect(get()).toMatchObject({ problem: null, allowed: false, canSend: false });
});

it.each([498, 499])("invites 499 people at most, without the organizer: %i are invited already", async (already) => {
  const meeting = {
    id: "m",
    conversationId: "room",
    organizerId: "me",
    title: "Weekly sync",
    kind: "one_time",
    state: "scheduled",
    version: 4,
    canManage: true,
    invitees: [
      { userId: "me", role: "organizer", response: "accepted" },
      ...Array.from({ length: already }, (_, i) => ({ userId: `person-${i}`, role: "attendee", response: "needs_action" })),
    ],
  };
  env.request.mockImplementation(async (path: string) =>
    path.endsWith("/conversations/room") ? { members: [{ userId: "ada" }, { userId: "bob" }] } : meeting,
  );
  const get = await mount(() => useInvitePeople({ company: "co", meetingId: "m", conversationId: "room", onSaved }));
  await act(async () => get().setChosen(["ada"]));
  const allowed = already === 498;
  expect(get()).toMatchObject({ existing: already, tooMany: !allowed, canSend: allowed });
  await act(async () => get().setChosen(["ada", "bob"]));
  expect(get()).toMatchObject({ tooMany: true, canSend: false });
  env.request.mockClear();
  await act(async () => get().submit());
  expect(env.request).not.toHaveBeenCalled();
});
