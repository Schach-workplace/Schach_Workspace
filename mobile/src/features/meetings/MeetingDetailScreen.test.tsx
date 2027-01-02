// @vitest-environment happy-dom
// C-MEET-01: only the rows and buttons that the person may use. Also the states of G-MEET-C35.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { MeetingDetailScreen, type MeetingDetailScreenProps } from "./MeetingDetailScreen";

const env = vi.hoisted(() => ({
  request: vi.fn(),
  ics: vi.fn(),
  share: vi.fn(),
  say: vi.fn(),
  w: {} as any,
  router: { push: vi.fn(), dismissTo: vi.fn() },
}));
vi.mock("expo-router", () => ({ router: env.router }));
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
vi.mock("../../realtime", () => ({ acquireRealtime: () => null }));
vi.mock("../../shareDocument", () => ({ shareDocument: env.share }));
vi.mock("../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ title, subtitle, actions = [], strip, children }: any) =>
    createElement(
      "main", {},
      createElement("h1", {}, title), createElement("h2", {}, subtitle),
      actions.map((one: any) =>
        createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress })),
      children,
      createElement("footer", {}, strip),
    ),
}));
vi.mock("./useMeetingCalendar", () => ({ deviceTimeZone: () => "Asia/Kolkata" }));
// These have their own tests
vi.mock("./WaitingPeople", () => ({
  WaitingPeople: ({ open, onOpen }: any) =>
    createElement("section", open ? { "data-sheet": "people" } : { "data-waiting": "", onClick: onOpen }),
}));
vi.mock("./OutsideChat", () => ({
  OutsideChat: ({ onBack, onGroupChat }: any) =>
    createElement(
      "section", { "data-sheet": "chat" },
      createElement("button", { onClick: onBack }, "Back to the meeting"),
      onGroupChat ? createElement("button", { onClick: onGroupChat }, "Group chat") : null,
    ),
  OutsidePolls: () => createElement("section", { "data-sheet": "polls" }),
}));
vi.mock("../calls/recordings/RecordingsList", () => ({
  RecordingsList: ({ onRecap }: any) =>
    createElement("section", { "data-sheet": "recordings" }, createElement("button", { onClick: () => onRecap("call1") }, "Recap of a recording")),
}));
vi.mock("../guests/HostLinkSheet", () => ({ HostLinkSheet: ({ endAt }: any) => createElement("section", { "data-sheet": `link ${endAt}` }) }));
vi.mock("../guests/GuestListSheet", () => ({ GuestListSheet: () => createElement("section", { "data-sheet": "guests" }) }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const date = (id: string, day: string, more: object = {}) => ({
  id, meetingId: "m", conversationId: "room", recurrenceLocal: `${day}T16:30`, localStart: `${day}T16:30`,
  timeZone: "Asia/Kolkata", startAt: `${day}T11:00:00Z`, endAt: `${day}T11:30:00Z`, resolution: "exact",
  state: "scheduled", overridden: false, version: 7, sequence: 0, canRsvp: true, response: "needs_action",
  capacity: 50, canManageOccurrence: true,
  answers: [
    { userId: "me", response: "accepted" }, { userId: "aditi", response: "tentative" }, { userId: "neha", response: "needs_action" },
  ],
  ...more,
});
const base = {
  id: "m", conversationId: "room", organizerId: "me", title: "Podium drawings review", description: "Bring the drawings",
  kind: "recurring", timeZone: "Asia/Kolkata", localStart: "2026-12-24T16:30", durationMinutes: 30,
  recurrence: { frequency: "weekly", interval: 1, byDay: ["MO", "TH"], count: 12 }, reminderMinutes: 10,
  state: "scheduled", version: 4, invited: true, canManage: true, canJoin: false,
  invitees: [
    { userId: "me", role: "organizer", response: "accepted" },
    { userId: "aditi", role: "attendee", response: "accepted" },
    { userId: "neha", role: "attendee", response: "needs_action" },
  ],
  occurrences: [date("o1", "2026-12-24"), date("o2", "2026-12-31")],
};

let meeting: Record<string, unknown>;
let fail: Error | null;
let minutes: Record<string, object>; // of each call; without one it is an older server
let root: Root;
let host: HTMLElement;
const show = (props: Partial<MeetingDetailScreenProps> = {}) =>
  act(async () => {
    root.render(<MeetingDetailScreen meetingId="m" occurrenceId="o1" {...props} />);
    await vi.advanceTimersByTimeAsync(10);
  });
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label));
/** Also things without a spoken name of their own: the phone reads their words. */
const find = (label: string) => {
  const named = all(label);
  const found = named.length
    ? named
    : [...host.querySelectorAll<HTMLElement>('[role="button"],[role="radio"],button')].filter((one) => one.textContent?.startsWith(label));
  return found.filter((one) => one.closest('[role="dialog"]')).at(-1) ?? found.at(-1);
};
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(500);
  });
const text = () => host.textContent ?? "";
const strip = () => host.querySelector("footer")!.textContent;
const opened = () => host.querySelector("[data-sheet]")?.getAttribute("data-sheet");
const lastRead = () => env.request.mock.calls.map(([path]) => String(path)).filter((path) => path.includes("/meetings/")).at(-1);
const changes = () => env.request.mock.calls.filter(([, method]) => method && method !== "GET");
const asGuest = () => {
  meeting = { ...base, organizerId: "aditi", canManage: false, invitees: [
    { userId: "aditi", role: "organizer", response: "accepted" }, { userId: "me", role: "attendee", response: "accepted" },
  ], occurrences: [date("o1", "2026-12-24", { canManageOccurrence: false }), date("o2", "2026-12-31", { canManageOccurrence: false })] };
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T06:00:00Z") });
  vi.resetAllMocks();
  meeting = base;
  fail = null;
  minutes = {};
  env.w = {
    company: "c", foreground: true, session: { user: { id: "me" } }, select: vi.fn(),
    conversations: [{ id: "room", kind: "group", title: "Phoenix Tower, Package A" }],
    work: { people: [{ id: "me", name: "Rohan Mehta" }, { id: "aditi", name: "Aditi Rao" }, { id: "neha", name: "Neha Kapoor" }] },
  };
  env.request.mockImplementation(async (path: string, method?: string) => {
    if (fail) throw fail;
    if (path.includes("/minutes")) {
      const found = minutes[path.split("/calls/")[1].split("/")[0]];
      if (found) return found;
      throw new NativeApiError(404, "not_found", "Not found");
    }
    if (method) return {};
    if (path.includes("/connect/v2/search/people")) return { people: [{ id: "farida", name: "Farida Shaikh", title: "Accountant" }] };
    if (path.includes("/conversations/"))
      return { members: ["me", "aditi", "neha", "dev"].map((id) => ({ userId: id, displayName: id === "dev" ? "Dev Kulkarni" : "" })) };
    return meeting;
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("who sees what", () => {
  it("gives the organizer everything", async () => {
    await show();
    expect(host.querySelector("h2")?.textContent).toBe("Group video meeting");
    for (const fact of [
      "When, Today, 4:30 to 5:00 pm", "Repeats, Every week on Mon and Thu, 12 times", "Host, Rohan Mehta (you)",
      "Chat, Phoenix Tower, Package A", "Remind, 10 minutes before",
    ]) expect(all(fact)).toHaveLength(1);
    expect(all("Host's time")).toHaveLength(0);
    expect(all("Your answer")).toHaveLength(0);
    expect(text()).toContain("Bring the drawings");
    // The answers of this date, not of the series
    for (const person of ["You, Host", "Aditi Rao, Maybe", "Neha Kapoor, No answer yet"]) expect(all(person)).toHaveLength(1);
    for (const label of ["Edit", "Change, Remind", "Invite people", "Share link", "Open chat", "Guests"])
      expect(find(label), label).toBeDefined();
    expect(strip()).toBe("You can join from 4:15 pm");
    await press("More");
    for (const row of ["Move this date", "Give to another organizer", "Cancel this date", "Cancel meeting", "Add to my calendar", "Meeting chat"])
      expect(find(row), row).toBeDefined();
  });

  it("gives an invited person only what this person may do", async () => {
    asGuest();
    await show();
    expect(all("Host, Aditi Rao")).toHaveLength(1);
    expect(all("Your answer, No answer yet")).toHaveLength(1);
    for (const label of ["Edit", "Change, Remind", "Invite people", "Share link", "Guests"]) expect(find(label), label).toBeUndefined();
    expect(find("Open chat")).toBeDefined();
    await press("More");
    for (const row of ["Move this date", "Give to another organizer", "Cancel this date", "Cancel meeting"])
      expect(find(row), row).toBeUndefined();
    expect(find("Add to my calendar")).toBeDefined();
  });

  it("lets a person change one date that a split series kept, but not the series", async () => {
    asGuest();
    meeting = { ...meeting, occurrences: [date("o1", "2026-12-24", { version: 5, overridden: true, canManageOccurrence: true })] };
    await show();
    for (const label of ["Edit", "Invite people"]) expect(find(label), label).toBeUndefined();
    await press("More");
    expect(find("Move this date")).toBeDefined();
    for (const row of ["Give to another organizer", "Cancel meeting"]) expect(find(row), row).toBeUndefined();
    await press("Cancel this date");
    expect(changes()).toEqual([]);
    await press("Cancel this date");
    expect(changes()).toEqual([["/companies/c/meetings/m/cancel", "POST", { occurrenceId: "o1", expectedVersion: 5 }]]);
  });

  it("opens the link sheet from a list only for the organizer", async () => {
    await show({ initialPanel: "link" });
    expect(opened()).toBe("link 2026-12-24T11:30:00Z");
    asGuest();
    await act(async () => root.render(null));
    await show({ initialPanel: "link" });
    expect(opened()).toBeUndefined();
  });

  it("says that somebody who is not invited cannot join", async () => {
    meeting = { ...base, invited: false, canManage: false, organizerId: "aditi" };
    await show();
    expect(strip()).toContain("You are not invited.");
    expect(all("Your answer")).toHaveLength(0);
  });

  it("shows the time of the host when it is another one, and the seats when they are too few", async () => {
    meeting = { ...base, occurrences: [date("o1", "2026-12-24", { timeZone: "Europe/London", capacity: 2 })] };
    await show();
    expect(all("Host's time, Today, 11:00 to 11:30 am, London")).toHaveLength(1);
    expect(text()).toContain("This meeting has 2 seats");
  });
});

describe("the state of the meeting", () => {
  const joinPage = { pathname: "/meeting/join", params: { company: "c", id: "m", occurrence: "o1" } };
  const canJoin = () => {
    vi.setSystemTime(new Date("2026-12-24T10:50:00Z"));
    meeting = { ...base, canJoin: true };
  };

  it("opens the page before the meeting when it can be joined", async () => {
    canJoin();
    await show();
    expect(env.router.push).not.toHaveBeenCalled();
    await press("Join Podium drawings review");
    expect(env.router.push).toHaveBeenCalledWith(joinPage);
  });

  it("opens that page at once for a notice with Join, one time", async () => {
    canJoin();
    await show({ initialPanel: "join" });
    await show({ initialPanel: "join" });
    expect(env.router.push.mock.calls).toEqual([[joinPage]]);
  });

  it("does not open it too early", async () => {
    await show({ initialPanel: "join" });
    expect(env.router.push).not.toHaveBeenCalled();
  });

  it("opens the people who wait from a notice, from the line on the page and from More", async () => {
    canJoin();
    await show({ initialPanel: "lobby" });
    expect(opened()).toBe("people");
    await act(async () => root.render(null));
    await show();
    expect(opened()).toBeUndefined();
    await act(async () => host.querySelector<HTMLElement>("[data-waiting]")!.click());
    expect(opened()).toBe("people");
    await act(async () => root.render(null));
    await show();
    await press("More");
    await press("People in the meeting");
    expect(opened()).toBe("people");
  });

  it("does not ask who waits before the meeting can be joined", async () => {
    await show();
    expect(host.querySelector("[data-waiting]")).toBeNull();
  });

  it("shows the meeting chat in the place of the page, and the polls", async () => {
    await show();
    await press("More");
    await press("Meeting chat");
    expect(opened()).toBe("chat");
    expect(host.querySelector("main")).toBeNull();
    await press("Group chat");
    expect(env.w.select).toHaveBeenCalledWith("room");
    expect(env.router.push).toHaveBeenCalledWith({ pathname: "/chat/[id]", params: { id: "room", company: "c" } });
    await press("Back to the meeting");
    expect(host.querySelector("main")).not.toBeNull();
    await press("More");
    await press("Polls");
    expect(opened()).toBe("polls");
  });

  it.each([
    ["the date is cancelled", { occurrences: [date("o1", "2026-12-24", { state: "cancelled" })] }, "This date was cancelled."],
    ["the meeting is cancelled", { state: "cancelled" }, "This meeting was cancelled."],
    ["it was moved", { occurrences: [date("o1", "2026-12-24", { overridden: true })] }, "This date was moved."],
    ["it is over", { occurrences: [date("o1", "2026-12-23")] }, "This meeting is over."],
    ["it goes on as another series", { nextSeriesId: "m2" }, "The coming dates are in the new one."],
  ])("says when %s", async (_name, more, words) => {
    meeting = { ...base, ...more };
    await show();
    expect(text()).toContain(words);
    expect(host.querySelector('[data-testid="meeting-join"]')).toBeNull();
  });

  it("names a colleague of another department, whom the workspace does not know", async () => {
    meeting = { ...base, invitees: [...base.invitees, { userId: "farida", role: "attendee", response: "accepted" }] };
    await show();
    expect(text()).toContain("Farida Shaikh");
    expect(text()).not.toContain("Former member");
  });

  it("keeps the guest list after the end, for the people who manage the meeting", async () => {
    const guests = () => host.querySelector('[data-testid="meeting-guests"]');
    meeting = { ...base, occurrences: [date("o1", "2026-12-23")] };
    await show();
    expect(guests()).not.toBeNull();
    await act(async () => guests()!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(opened()).toBe("guests");
    await act(async () => root.render(null));
    meeting = { ...base, state: "cancelled" };
    await show();
    expect(guests()).toBeNull();
  });

  it("shows the next date when the date of the notice is not there any more, and opens no panel for it", async () => {
    vi.setSystemTime(new Date("2026-12-24T10:50:00Z"));
    meeting = { ...base, canJoin: true };
    await show({ occurrenceId: "old", initialPanel: "join" });
    expect(text()).toContain("The date you opened is not in this meeting any more.");
    expect(all("When, Today, 4:30 to 5:00 pm")).toHaveLength(1);
    expect(opened()).toBeUndefined();
    expect(env.router.push).not.toHaveBeenCalled();
    expect(lastRead()).toContain("occurrenceId=o1");
  });

  it("opens the next date for a link without a date", async () => {
    vi.setSystemTime(new Date("2026-12-26T06:00:00Z"));
    await show({ occurrenceId: "" });
    expect(all("When, Thu 31 Dec, 4:30 to 5:00 pm")).toHaveLength(1);
    expect(text()).not.toContain("any more");
  });

  it("has the recap and the recordings after the end", async () => {
    vi.setSystemTime(new Date("2026-12-24T12:00:00Z"));
    meeting = { ...base, occurrences: [date("o1", "2026-12-24", { callId: "call2", callIds: ["call2", "call1"] })] };
    const recapOf = (call: string) => ({ pathname: "/meeting/recap", params: { company: "c", id: "m", occurrence: "o1", call } });
    await show();
    await press("See recap");
    expect(env.router.push).toHaveBeenLastCalledWith(recapOf("call2"));
    await press("Recap, part 1");
    expect(env.router.push).toHaveBeenLastCalledWith(recapOf("call1"));
    env.router.push.mockClear();
    await press("Recordings");
    expect(opened()).toBe("recordings");
    await press("Recap of a recording");
    expect(env.router.push).toHaveBeenLastCalledWith(recapOf("call1"));
    expect(opened()).toBeUndefined();
  });

  describe("the minutes after the end", () => {
    const ended = (calls: string[]) => {
      vi.setSystemTime(new Date("2026-12-24T12:00:00Z"));
      meeting = { ...base, occurrences: [date("o1", "2026-12-24", { callId: calls[0], callIds: calls })] };
    };

    it("shows their state with a button that opens them", async () => {
      ended(["call1"]);
      for (const [state, title, button] of [
        ["writing", "Writing the minutes", "See minutes"],
        ["ready", "The minutes are ready.", "See minutes"],
        ["failed", "Minutes not written", "See minutes"],
        ["off", "Minutes off", "See recap"],
        ["none", "No minutes", ""],
      ]) {
        minutes = { call1: { state } };
        await act(async () => root.render(null));
        await show();
        expect(text()).toContain(title);
        expect(strip()).toBe(button);
      }
      minutes = { call1: { state: "ready" } };
      await act(async () => root.render(null));
      await show();
      await press("See minutes");
      expect(env.router.push).toHaveBeenLastCalledWith({
        pathname: "/meeting/recap", params: { company: "c", id: "m", occurrence: "o1", call: "call1" },
      });
    });

    it("has a row for each part, and the host tries again", async () => {
      ended(["call2", "call1"]);
      minutes = { call2: { state: "ready" }, call1: { state: "failed", canControl: true } };
      await show();
      expect(text()).toContain("Minutes, part 2");
      expect(text()).toContain("Minutes not written, part 1");
      minutes = { ...minutes, call1: { state: "writing", canControl: true } };
      await press("Try again. Write the minutes");
      expect(changes()).toEqual([["/companies/c/calls/call1/minutes/retry?occurrence=o1", "POST", undefined]]);
      expect(text()).toContain("Writing the minutes, part 1");
    });

    it("asks nothing before the end, and changes nothing on an older server", async () => {
      await show();
      const asked = () => env.request.mock.calls.filter(([path]) => String(path).includes("/minutes"));
      expect(asked()).toEqual([]);
      ended(["call1"]);
      await act(async () => root.render(null));
      await show();
      expect(asked()).toHaveLength(1);
      expect(strip()).toBe("See recap");
      expect(text()).not.toMatch(/Minutes|the minutes/);
    });
  });

  it("goes to Meetings when the meeting is gone, and tries again without internet", async () => {
    fail = new Error("Offline");
    await show();
    expect(text()).toContain("We could not load this meeting");
    fail = new NativeApiError(404, "not_found", "Not found");
    await press("Try again");
    expect(text()).toContain("This meeting is not available");
    await press("Open Meetings");
    expect(env.router.dismissTo).toHaveBeenCalledWith({ pathname: "/meetings", params: { company: "c" } });
  });
});

describe("changes", () => {
  it("cancels one date only after a yes", async () => {
    await show();
    await press("More");
    await press("Cancel this date");
    expect(text()).toContain("Cancel this date?");
    expect(text()).toContain("All invited people are told.");
    expect(changes()).toEqual([]);
    await press("Cancel this date");
    expect(changes()).toEqual([["/companies/c/meetings/m/cancel", "POST", { occurrenceId: "o1", expectedVersion: 7 }]]);
    expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "done", title: "Date cancelled" }));
  });

  it("cancels the meeting with the version of the meeting", async () => {
    await show();
    await press("More");
    await press("Cancel meeting");
    await press("Cancel meeting");
    expect(changes()).toEqual([["/companies/c/meetings/m/cancel", "POST", { expectedVersion: 4 }]]);
  });

  it("moves a date only after a yes", async () => {
    await show();
    await press("More");
    await press("Move this date");
    await press("Tomorrow");
    await press("Move");
    expect(changes()).toEqual([]);
    expect(text()).toContain("The new time is tomorrow, 4:30 pm.");
    await press("Move it");
    expect(changes()).toEqual([
      ["/companies/c/meetings/m/occurrences/o1", "PATCH", { expectedVersion: 7, localStart: "2026-12-25T16:30" }],
    ]);
  });

  it("asks one date or all dates before it sends an answer", async () => {
    asGuest();
    await show();
    await press("Change, Your answer");
    await press("Maybe");
    expect(changes()).toEqual([]);
    await press("Only this date");
    expect(changes()).toEqual([
      ["/companies/c/meetings/m/rsvp", "POST", { response: "tentative", occurrenceId: "o1", expectedVersion: 7 }],
    ]);
  });

  it("changes only the reminder", async () => {
    await show();
    await press("Change, Remind");
    expect(text()).toContain("For all people of this meeting");
    await press("1 hour before");
    expect(changes()).toEqual([["/companies/c/meetings/m", "PATCH", { expectedVersion: 4, reminderMinutes: 60 }]]);
  });

  it("takes an invitation back after a yes", async () => {
    await show();
    await press("Neha Kapoor");
    await press("Take back the invitation");
    expect(changes()).toEqual([]);
    await press("Take back");
    expect(changes()).toEqual([["/companies/c/meetings/m", "PATCH", { expectedVersion: 4, inviteeIds: ["aditi"] }]]);
  });

  it("invites only people of the chat who are not invited yet", async () => {
    await show();
    await press("Invite people");
    expect(find("Aditi Rao")?.closest('[role="dialog"]') ?? null).toBeNull();
    await press("Dev Kulkarni");
    await press("Invite 1 person");
    expect(changes()).toEqual([["/companies/c/meetings/m/invite", "POST", { expectedVersion: 4, inviteeIds: ["dev"] }]]);
  });

  it("gives the meeting away and takes it over only after a yes", async () => {
    await show();
    await press("More");
    await press("Give to another organizer");
    await press("Aditi Rao");
    expect(changes()).toEqual([]);
    await press("Give it");
    expect(changes()).toEqual([["/companies/c/meetings/m/organizer", "POST", { expectedVersion: 4, userId: "aditi" }]]);

    env.request.mockClear();
    asGuest();
    meeting = { ...meeting, occurrences: [date("o1", "2026-12-24", { canTakeOver: true })] };
    await act(async () => root.render(null));
    await show();
    await press("Take over this meeting");
    expect(changes()).toEqual([]);
    await press("Take over");
    expect(changes()).toEqual([["/companies/c/meetings/m/organizer", "POST", { expectedVersion: 4, userId: "me" }]]);
  });

  it("says in simple words what the server refused, and reads the meeting again", async () => {
    await show();
    await press("Change, Remind");
    env.request.mockClear();
    env.request.mockRejectedValueOnce(new NativeApiError(409, "version_conflict", "stale"));
    await press("5 minutes before");
    expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "failed", title: "The meeting was changed" }));
    expect(lastRead()).toContain("/companies/c/meetings/m?timeZone=");
  });
});
