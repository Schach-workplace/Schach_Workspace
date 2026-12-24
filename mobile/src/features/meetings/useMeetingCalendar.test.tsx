// @vitest-environment happy-dom
// U-MEET-02: loaded meetings stay after a failed read, and a new try asks only for what is missing.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { useMeetingCalendar } from "./useMeetingCalendar";

const env = vi.hoisted(() => ({ request: vi.fn() }));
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

const row = (id: string, day: string, over: Record<string, unknown> = {}) => ({
  id,
  meetingId: "m",
  conversationId: "room",
  startAt: `${day}T14:00:00Z`,
  endAt: `${day}T14:30:00Z`,
  viewerLocalStart: `${day}T14:00`,
  viewerLocalEnd: `${day}T14:30`,
  state: "scheduled",
  title: id,
  ...over,
});
const list = (...occurrences: unknown[]) => ({ timeZone: "UTC", complete: true, occurrences });
const now = () => Date.parse("2027-03-01T00:00:00Z");
const down = () => new NativeApiError(503, "offline", "Offline");

let state: ReturnType<typeof useMeetingCalendar>;
let root: Root;
function Probe({ from }: { from: string }) {
  const calendar = useMeetingCalendar({ company: "co", from, to: "2027-03-31", fallbackZone: "UTC", now });
  useLayoutEffect(() => {
    state = calendar;
  });
  return null;
}
const render = (from = "2027-03-01") => act(async () => root.render(createElement(Probe, { from })));
const titles = () => [...state.days.values()].flat().map((o) => o.title);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.request.mockReset();
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("asks only for the missing part when the person tries again, and for everything at a normal read", async () => {
  const first = { ...list(row("a", "2027-03-03")), complete: false, nextCursor: "next" };
  env.request.mockResolvedValueOnce(first).mockRejectedValueOnce(down());
  await render();
  expect(state).toMatchObject({ calendar: null, loading: false, refused: false });
  expect(state.error).toContain("Offline");

  env.request.mockResolvedValueOnce(list(row("b", "2027-03-04")));
  await act(async () => state.retry());
  expect(env.request).toHaveBeenCalledTimes(3);
  expect(env.request.mock.calls[2][0]).toContain("cursor=next");
  expect(titles()).toEqual(["a", "b"]);
  expect(state).toMatchObject({ error: "", loading: false });

  env.request.mockResolvedValueOnce(list(row("c", "2027-03-05")));
  await act(async () => state.load());
  expect(env.request.mock.calls[3][0]).not.toContain("cursor=");
  expect(titles()).toEqual(["c"]);
});

it("keeps the loaded meetings after a failure and drops them after a refusal", async () => {
  env.request.mockResolvedValue(list(row("a", "2027-03-03")));
  await render();
  env.request.mockRejectedValueOnce(down());
  await act(async () => state.load());
  expect(titles()).toEqual(["a"]);
  expect(state.error).toContain("may be out of date");
  env.request.mockRejectedValueOnce(new NativeApiError(403, "forbidden", "Denied"));
  await act(async () => state.load());
  expect(titles()).toEqual([]);
  expect(state).toMatchObject({ refused: true, calendar: null, error: "This is not available any more." });
  await act(async () => state.load());
  expect(state).toMatchObject({ refused: false, error: "" });
  expect(titles()).toEqual(["a"]);
});

it("shows a meeting over midnight on both days, and nothing of another range", async () => {
  env.request.mockResolvedValueOnce(
    list(row("night", "2027-03-16", { viewerLocalStart: "2027-03-16T23:30", viewerLocalEnd: "2027-03-17T00:30" })),
  );
  await render();
  expect([...state.days.keys()]).toEqual(["2027-03-16", "2027-03-17"]);

  let late!: (answer: unknown) => void;
  env.request.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
  await render("2027-03-02");
  expect(state).toMatchObject({ calendar: null, loading: true });
  env.request.mockResolvedValueOnce(list(row("new", "2027-03-05")));
  await render("2027-03-03");
  await act(async () => late(list(row("old", "2027-03-04"))));
  expect(titles()).toEqual(["new"]);
});

it("reads again every minute, but not a range that is too large", async () => {
  vi.useFakeTimers();
  env.request.mockResolvedValue(list(row("a", "2027-03-03")));
  await render();
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(env.request).toHaveBeenCalledTimes(2);
  env.request.mockRejectedValue(new NativeApiError(422, "range_too_large", "Too many meetings"));
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  const asked = env.request.mock.calls.length;
  await act(async () => vi.advanceTimersByTimeAsync(180_000));
  expect(env.request).toHaveBeenCalledTimes(asked);
  expect(titles()).toEqual(["a"]);
});
