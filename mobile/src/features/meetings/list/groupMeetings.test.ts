// C-MEET-03: the groups of the list of meetings, the words of a row, and the time when Join is there.
import { describe, expect, it, vi } from "vitest";
import {
  groupMeetings,
  matchesSearch,
  meetingFacts,
  meetingTimes,
  windowOf,
  type ListMeeting,
  type MeetingContext,
} from "./groupMeetings";

// The rules take the names of the days from the month grid, which draws icons
vi.mock("../../../ui/icons", () => ({ icons: new Proxy({}, { get: (_target, name) => String(name) }) }));
vi.mock("react-native", async () => await vi.importActual("react-native-web"));

const zone = "Asia/Kolkata";
/** Wednesday, 23 December 2026, 4:00 pm in India. */
const now = Date.parse("2026-12-23T16:00:00+05:30");
const at = (local: string) => new Date(`${local}:00+05:30`).toISOString();
const meeting = (id: string, start: string, end: string, more: Partial<ListMeeting> = {}): ListMeeting => ({
  id,
  meetingId: `m-${id}`,
  conversationId: "room",
  recurrenceLocal: "",
  localStart: start,
  timeZone: zone,
  startAt: at(start),
  endAt: at(end),
  resolution: "exact",
  state: "scheduled",
  overridden: false,
  version: 1,
  sequence: 0,
  title: `Meeting ${id}`,
  organizerId: "vikram",
  response: "accepted",
  ...more,
});
const names = new Map([["vikram", "Vikram Desai"], ["dev", "Dev Kulkarni"]]);
const chats = new Map<string, { kind: string; title: string; peerId?: string }>([
  ["room", { kind: "group", title: "Podium site team" }],
  ["direct", { kind: "dm", title: "", peerId: "dev" }],
]);
const context: MeetingContext = {
  zone,
  now,
  me: "me",
  personName: (id) => names.get(id),
  chatOf: (id) => chats.get(id),
};
const shape = (rows: ListMeeting[], side: "next" | "past", time = now) =>
  groupMeetings(rows, side, { zone, now: time }).map((group) => [group.title, group.rows.map((row) => row.id)]);

describe("groups", () => {
  it("puts coming meetings under today, tomorrow, this week, next week and months, the next one first", () => {
    const rows = [
      meeting("march", "2027-03-02T10:00", "2027-03-02T11:00"),
      meeting("next", "2026-12-28T11:00", "2026-12-28T12:00"),
      meeting("sunday", "2026-12-27T11:00", "2026-12-27T12:00"),
      meeting("tomorrow", "2026-12-24T09:30", "2026-12-24T10:00"),
      meeting("later", "2026-12-23T18:00", "2026-12-23T18:30"),
      meeting("soon", "2026-12-23T16:10", "2026-12-23T17:00"),
      meeting("over", "2026-12-23T09:00", "2026-12-23T10:00"),
    ];
    expect(shape(rows, "next")).toEqual([
      ["Today", ["soon", "later"]],
      ["Tomorrow, Thursday 24", ["tomorrow"]],
      ["This week", ["sunday"]],
      ["Next week", ["next"]],
      ["March 2027", ["march"]],
    ]);
    expect(shape(rows, "past")).toEqual([["Today", ["over"]]]);
  });

  it("puts past meetings under yesterday and months, the last one first", () => {
    expect(
      shape(
        [
          meeting("old", "2026-11-05T10:00", "2026-11-05T11:00"),
          meeting("first", "2026-12-22T10:00", "2026-12-22T11:00"),
          meeting("last", "2026-12-22T15:00", "2026-12-22T16:00"),
        ],
        "past",
      ),
    ).toEqual([
      ["Yesterday, Tuesday 22", ["last", "first"]],
      ["November 2026", ["old"]],
    ]);
  });

  it("gives every date of a series its own row, and each row only once", () => {
    const series = { recurring: true, meetingId: "daily" };
    const rows = [
      meeting("d1", "2026-12-23T17:00", "2026-12-23T17:15", series),
      meeting("d2", "2026-12-24T17:00", "2026-12-24T17:15", series),
      meeting("d2", "2026-12-24T17:00", "2026-12-24T17:15", series),
    ];
    expect(shape(rows, "next")).toEqual([
      ["Today", ["d1"]],
      ["Tomorrow, Thursday 24", ["d2"]],
    ]);
  });

  it("keeps a meeting that began yesterday under today while it runs, and uses the time of the phone", () => {
    const night = Date.parse("2026-12-24T00:10:00+05:30");
    expect(shape([meeting("night", "2026-12-23T23:30", "2026-12-24T00:30")], "next", night)).toEqual([["Today", ["night"]]]);
    const london = groupMeetings([meeting("early", "2026-12-24T01:00", "2026-12-24T02:00")], "next", {
      zone: "Europe/London",
      now,
    });
    expect(london.map((group) => group.title)).toEqual(["Today"]);
  });

  it("puts a meeting that the host ended early into the past", () => {
    const ended = meeting("ended", "2026-12-23T15:30", "2026-12-23T17:00", { endedAt: at("2026-12-23T15:50") });
    expect(shape([ended], "next")).toEqual([]);
    expect(shape([ended], "past")).toEqual([["Today", ["ended"]]]);
  });
});

describe("Join", () => {
  const one = meeting("one", "2026-12-23T16:30", "2026-12-23T17:00", { canJoin: true });
  const joins = (time: string) => meetingFacts(one, true, { ...context, now: Date.parse(at(time)) }).join;
  it("is there from 15 minutes before the start until the end", () => {
    expect(joins("2026-12-23T16:14")).toBe(false);
    expect(joins("2026-12-23T16:15")).toBe(true);
    expect(joins("2026-12-23T16:59")).toBe(true);
    expect(joins("2026-12-23T17:00")).toBe(false);
  });
});

describe("words of a row", () => {
  it("says the times", () => {
    const times = (start: string, end: string) => meetingTimes({ startAt: at(start), endAt: at(end) }, zone, "2026-12-23");
    expect(times("2026-12-23T16:30", "2026-12-23T17:00")).toBe("4:30 to 5:00 pm");
    expect(times("2026-12-23T11:30", "2026-12-23T12:15")).toBe("11:30 am to 12:15 pm");
    expect(times("2026-12-23T23:30", "2026-12-24T00:30")).toBe("11:30 pm to Thu 24 Dec, 12:30 am");
  });

  it("asks for an answer and names the host, but not the organizer and not after the end", () => {
    const open = meeting("a", "2026-12-24T09:30", "2026-12-24T10:00", { response: "needs_action", canRsvp: true });
    expect(meetingFacts(open, true, context)).toMatchObject({ asks: true, second: "9:30 to 10:00 am, from Vikram Desai" });
    expect(meetingFacts(open, true, { ...context, me: "vikram" }).asks).toBe(false);
    expect(meetingFacts(open, true, { ...context, now: Date.parse(at("2026-12-25T10:00")) }).asks).toBe(false);
  });

  it("says the number of people only when the server gave it", () => {
    const row = meeting("a", "2026-12-28T11:00", "2026-12-28T12:00", { capacity: 100 });
    expect(meetingFacts(row, false, context).second).toBe("Mon 28 Dec, 11:00 am");
    expect(meetingFacts({ ...row, invitedCount: 9 }, false, context).second).toBe("Mon 28 Dec, 11:00 am, group of 9");
    expect(meetingFacts({ ...row, invitedCount: 4 }, true, context).second).toBe("11:00 am to 12:00 pm, 4 people");
  });

  it("shows the name of the other person for one to one, and an own title as it is", () => {
    const row = meeting("a", "2026-12-23T17:00", "2026-12-23T17:30", { conversationId: "direct", title: "Call with Rohan" });
    expect(meetingFacts(row, true, context)).toMatchObject({ title: "Dev Kulkarni", oneToOne: true });
    expect(meetingFacts({ ...row, title: "Salary talk" }, true, context).title).toBe("Salary talk");
  });

  it("says cancelled, moved and the own answer in words", () => {
    const row = meeting("a", "2026-12-24T09:30", "2026-12-24T10:00", { overridden: true, response: "tentative" });
    expect(meetingFacts(row, true, context).second).toBe("9:30 to 10:00 am, Moved, Maybe");
    expect(meetingFacts({ ...row, state: "cancelled", response: "accepted" }, true, context).second).toBe(
      "9:30 to 10:00 am, Cancelled",
    );
  });
});

it("searches the title, the host and the chat", () => {
  const row = meeting("a", "2026-12-24T09:30", "2026-12-24T10:00", { title: "Drawings review" });
  for (const words of ["", "drawings", " VIKRAM ", "podium site"]) expect(matchesSearch(row, words, context)).toBe(true);
  expect(matchesSearch(row, "budget", context)).toBe(false);
  expect(matchesSearch({ ...row, conversationId: "direct" }, "dev", context)).toBe(true);
});

it("reads 62 days at a time, one step beside the other", () => {
  expect(windowOf("next", "2026-12-23")).toEqual({ from: "2026-12-23", to: "2027-02-22" });
  expect(windowOf("next", "2026-12-23", 1).from).toBe("2027-02-23");
  expect(windowOf("past", "2026-12-23")).toEqual({ from: "2026-10-23", to: "2026-12-23" });
  expect(windowOf("past", "2026-12-23", 1)).toEqual({ from: "2026-08-22", to: "2026-10-22" });
});
