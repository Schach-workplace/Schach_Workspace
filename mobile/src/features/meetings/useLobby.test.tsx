// @vitest-environment happy-dom
// U-MEET-05: the buttons of the waiting room are there only when the server allows it.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { useLobby } from "./useLobby";

const env = vi.hoisted(() => ({ request: vi.fn(), sent: vi.fn() }));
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
vi.mock("../shell/unsavedForm", () => ({ useUnsavedForm: () => env.sent }));

const view = (canManage: boolean) => ({
  lobby: { occurrenceId: "o", locked: false, lobbyMode: "guests", capacity: 10, maxCapacity: 10, seatsTaken: 2, version: 3, canManage },
  you: { state: canManage ? "host" : "waiting", canRequest: true },
  entries: [
    { id: "in", kind: "member", userId: "alice", guest: false, state: "admitted", version: 2 },
    { id: "waits", kind: "guest", displayName: "Sam", guest: true, state: "waiting", version: 5 },
  ],
});
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST");

let state: ReturnType<typeof useLobby>;
let root: Root;
function Probe({ reconnecting }: { reconnecting?: boolean }) {
  const lobby = useLobby({ company: "co", meetingId: "m", occurrenceId: "o", pollMs: 60_000, reconnecting });
  useLayoutEffect(() => {
    state = lobby;
  });
  return null;
}
const render = (reconnecting?: boolean) => act(async () => root.render(createElement(Probe, { reconnecting })));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.resetAllMocks();
  env.request.mockImplementation(async (_path: string, method?: string) => (method ? {} : view(true)));
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
});

it("lets a person who waits see the people, but not decide", async () => {
  env.request.mockResolvedValue(view(false));
  await render();
  expect(state.host).toBe(false);
  expect(state.lobby?.you.state).toBe("waiting");
  expect(state.waiting.map((e) => e.id)).toEqual(["waits"]);
  expect(state.inMeeting.map((e) => e.id)).toEqual(["in"]);
});

it("takes the buttons away while the right of the host is not sure", async () => {
  await render();
  expect(state.host).toBe(true);
  await render(true);
  expect(state.host).toBe(false);
  await render(false);
  expect(state.host).toBe(true);
  env.request.mockRejectedValueOnce(new Error("Offline"));
  await act(async () => state.refresh());
  expect(state).toMatchObject({ host: false, readError: "Offline" });
  env.request.mockRejectedValueOnce(new NativeApiError(403, "forbidden", "Denied"));
  await act(async () => state.refresh());
  expect(state).toMatchObject({ host: false, lobby: null, waiting: [], readError: "This is not available any more." });
});

it("decides with the version of the person and changes the rules of the waiting room", async () => {
  await render();
  await act(async () => state.letIn(state.waiting[0]));
  await act(async () => state.refuse(state.waiting[0]));
  await act(async () => state.remove(state.inMeeting[0]));
  await act(async () => state.setLocked(true));
  await act(async () => state.setMode("everyone"));
  const lobby = "/companies/co/meetings/m/lobby";
  expect(posts()).toEqual([
    [`${lobby}/waits/admit`, "POST", { expectedVersion: 5 }, expect.anything()],
    [`${lobby}/waits/reject`, "POST", { expectedVersion: 5 }, expect.anything()],
    [`${lobby}/in/remove`, "POST", { expectedVersion: 2 }, expect.anything()],
    [`${lobby}/lock`, "POST", { occurrenceId: "o", locked: true }],
    [`${lobby}/settings`, "POST", { occurrenceId: "o", lobbyMode: "everyone" }],
  ]);
});

it("says why a decision was refused and reads the people again", async () => {
  await render();
  const reads = () => env.request.mock.calls.length - posts().length;
  const before = reads();
  env.request.mockRejectedValueOnce(new NativeApiError(409, "version_conflict", "stale"));
  await act(async () => state.letIn(state.waiting[0]));
  expect(state).toMatchObject({ busy: "", notice: "The lobby changed. It has been refreshed." });
  expect(reads()).toBe(before + 1);
  expect(posts()).toHaveLength(1);
});

it("saves only a number of seats that the server allows", async () => {
  await render();
  expect(state).toMatchObject({ seats: "10", seatsTyped: false, maxSeats: 10 });
  await act(async () => state.saveSeats());
  await act(async () => state.setSeats("11"));
  await act(async () => state.saveSeats());
  expect(state.notice).toContain("2 to 10");
  expect(posts()).toEqual([]);
  await act(async () => state.setSeats("8"));
  await act(async () => state.saveSeats());
  expect(posts()[0][2]).toEqual({ occurrenceId: "o", capacity: 8 });
  expect(env.sent).toHaveBeenCalledOnce();
  expect(state).toMatchObject({ seatsTyped: false, notice: "" });
});
