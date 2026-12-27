// @vitest-environment happy-dom
// M9-T19: the route /meeting/join. Nothing from the link is believed except the IDs.
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JoinMeetingRoute from "../../../app/meeting/join";
import { NativeApiError } from "../../../client";

const env = vi.hoisted(() => ({
  request: vi.fn(),
  router: { push: vi.fn(), back: vi.fn(), replace: vi.fn(), dismissTo: vi.fn(), canGoBack: vi.fn() },
  params: {} as Record<string, string>,
  w: {} as any,
  leave: undefined as (() => void) | undefined,
  join: null as any,
  openCall: vi.fn(),
  gone: vi.fn(),
}));
vi.mock("../useCompanyPeople", () => ({ useMeetingNames: () => (id: string) => (id === "aditi" ? "Aditi Rao" : undefined) }));
vi.mock("expo-router", () => ({
  router: env.router,
  Redirect: ({ href }: { href: string }) => createElement("i", { "data-redirect": href }),
  useLocalSearchParams: () => env.params,
  useFocusEffect: (callback: () => void | (() => void)) =>
    useEffect(() => {
      const left = callback();
      env.leave = left || undefined;
      return left;
    }, [callback]),
}));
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
  return { NativeApiError, client: { generation: 1, request: env.request } };
});
vi.mock("../../../realtime", () => ({ acquireRealtime: () => null }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/PageFrame", () => ({
  PageFrame: ({ title, children }: { title: string; children: ReactNode }) =>
    createElement("main", {}, createElement("h1", {}, title), children),
}));
vi.mock("../../../ui/Loading", () => ({ Loading: ({ label }: { label: string }) => createElement("p", {}, label) }));
vi.mock("../../../ui/ScreenState", () => ({
  ScreenState: ({ title, detail, action }: any) =>
    createElement("section", {}, title, " ", detail, action ? createElement("button", { onClick: action.onPress }, action.label) : null),
}));
vi.mock("../../../ui/icons", () => ({ icons: new Proxy({}, { get: () => () => null }) }));
vi.mock("../../calls/mini/callView", () => ({ openCall: env.openCall }));
vi.mock("../useMeetingCalendar", () => ({ deviceTimeZone: () => "Asia/Kolkata" }));
vi.mock("../../../ui/MonthGrid", () => ({ dayLabel: (day: string) => day }));
vi.mock("../../../ui/TimeField", () => ({ timeLabel: (time: string) => time }));
// The page itself has its own tests
vi.mock("./JoinMeetingScreen", () => ({
  JoinMeetingScreen: (props: any) => {
    env.join = props;
    useEffect(() => () => env.gone(), []);
    return createElement("article", {}, props.title);
  },
}));

const date = (more: object = {}) => ({
  id: "o1", meetingId: "m", conversationId: "room", recurrenceLocal: "2026-12-24T16:30", localStart: "2026-12-24T16:30",
  timeZone: "Asia/Kolkata", startAt: "2026-12-24T11:00:00Z", endAt: "2026-12-24T11:30:00Z", resolution: "exact",
  state: "scheduled", overridden: false, version: 7, sequence: 0, canRsvp: true, response: "accepted", capacity: 50, ...more,
});
const base = {
  id: "m", conversationId: "room", organizerId: "aditi", title: "Podium drawings review", description: "", kind: "one_time",
  timeZone: "Asia/Kolkata", localStart: "2026-12-24T16:30", durationMinutes: 30, reminderMinutes: 10, state: "scheduled",
  version: 4, invited: true, canManage: false, canJoin: true, callKind: "video",
  invitees: [{ userId: "aditi", role: "organizer", response: "accepted" }, { userId: "me", role: "attendee", response: "accepted" }],
  occurrences: [date()],
};

let meeting: object;
let root: Root;
let host: HTMLElement;
const render = () =>
  act(async () => {
    root.render(<JoinMeetingRoute />);
    await vi.advanceTimersByTimeAsync(10);
  });
const press = (label: string) =>
  act(async () => {
    const button = [...host.querySelectorAll("button")].find((one) => one.textContent === label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(10);
  });
const page = { pathname: "/meeting/[id]", params: { company: "c", id: "m", occurrence: "o1" } };

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T10:50:00Z") });
  vi.resetAllMocks();
  meeting = base;
  env.join = null;
  env.params = { company: "c", id: "m", occurrence: "o1", title: "A title from a link" };
  env.w = {
    company: "c", foreground: true, restoring: false, policyEpoch: 1, session: { user: { id: "me" } }, call: null,
    select: vi.fn(), conversations: [{ id: "room", kind: "group" }], work: { people: [{ id: "aditi", name: "Aditi Rao" }] },
  };
  env.request.mockImplementation(async () => meeting);
  env.router.canGoBack.mockReturnValue(true);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("the page before a meeting", () => {
  it("reads the meeting again and shows its own title", async () => {
    await render();
    expect(env.request.mock.calls[0][0]).toContain("/companies/c/meetings/m?");
    expect(host.textContent).toBe("Podium drawings review");
    expect(env.join).toMatchObject({
      company: "c", meetingId: "m", occurrenceId: "o1", conversationId: "room", startAt: "2026-12-24T11:00:00Z",
      zone: "Asia/Kolkata", oneToOne: false, roomKind: "video", hostName: "Aditi Rao", mayBeOver: true,
    });
  });

  it("joins the call of an instant meeting without asking for another one", async () => {
    meeting = { ...base, kind: "instant", occurrences: [date({ callId: "c1" })] };
    await render();
    expect(env.join).toMatchObject({ callId: "c1", mayBeOver: false });
  });

  it("chooses the chat and leaves the page after joining", async () => {
    await render();
    act(() => env.join.onJoined("room"));
    expect(env.w.select).toHaveBeenCalledWith("room");
    expect(env.router.back).toHaveBeenCalledTimes(1);
  });

  it("goes to the meeting when there is no page before", async () => {
    env.router.canGoBack.mockReturnValue(false);
    await render();
    act(() => env.join.onClose());
    expect(env.router.replace).toHaveBeenCalledWith(page);
  });

  it("stays while the app is in the background and when the time of the meeting is over", async () => {
    await render();
    env.w = { ...env.w, foreground: false, policyEpoch: 2 };
    await render();
    vi.setSystemTime(new Date("2026-12-24T11:40:00Z"));
    env.w = { ...env.w, foreground: true };
    await render();
    expect(env.gone).not.toHaveBeenCalled();
  });

  it("goes away with the page, so that the request is taken back", async () => {
    await render();
    await act(async () => env.leave?.());
    expect(env.gone).toHaveBeenCalledTimes(1);
  });

  it("shows nothing of the meeting any more after a refusal", async () => {
    await render();
    env.request.mockRejectedValue(new NativeApiError(404, "not_found", "Not found"));
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(host.textContent).not.toContain("Podium");
    expect(host.textContent).toContain("This meeting is not available");
  });
});

describe("when nobody can join", () => {
  it.each([
    ["it is too early", { occurrences: [date({ startAt: "2026-12-24T12:00:00Z", endAt: "2026-12-24T12:30:00Z" })] }, "You can join from 17:15"],
    ["the date is cancelled", { occurrences: [date({ state: "cancelled" })] }, "This date was cancelled or moved"],
    ["the date was moved away", { occurrences: [date({ id: "o2" })] }, "This date was cancelled or moved"],
    ["it is over", { occurrences: [date({ startAt: "2026-12-24T09:00:00Z", endAt: "2026-12-24T09:30:00Z" })] }, "This meeting is over"],
    ["the person is not invited", { invited: false, canJoin: false }, "You are not invited"],
  ])("says that %s", async (_name, more, words) => {
    meeting = { ...base, ...more };
    await render();
    expect(host.textContent).toContain(words);
    expect(env.join).toBeNull();
    await press("See the meeting");
    expect(env.router.dismissTo).toHaveBeenCalledWith(page);
  });

  it("offers the running meeting to a person who is in it", async () => {
    env.w = { ...env.w, call: { call: { id: "c1" }, meeting: { meetingId: "m", occurrenceId: "o1" } } };
    await render();
    expect(env.join).toBeNull();
    await press("Open the meeting");
    expect(env.openCall).toHaveBeenCalledTimes(1);
  });

  it("tries again without internet", async () => {
    env.request.mockRejectedValueOnce(new Error("Offline"));
    await render();
    expect(host.textContent).toContain("We could not load this meeting");
    await press("Try again");
    expect(host.textContent).toBe("Podium drawings review");
  });

  it("shows nothing for another company and without a session", async () => {
    env.params = { ...env.params, company: "other" };
    await render();
    expect(host.querySelector('[data-redirect="/(tabs)/work"]')).not.toBeNull();
    env.w = { ...env.w, session: null };
    await render();
    expect(host.querySelector('[data-redirect="/login"]')).not.toBeNull();
    expect(env.request).not.toHaveBeenCalled();
  });
});
