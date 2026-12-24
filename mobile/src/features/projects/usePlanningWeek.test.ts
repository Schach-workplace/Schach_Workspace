// @vitest-environment happy-dom
// U-PROJ-06: seven days in the company time zone. Today is the day of the company, and everything is on the right day.
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MeetingOccurrence } from "../../../../shared/communication/meetings";
import type { AgendaTask } from "../../deadlineAgenda";
import { buildWeek, usePlanningWeek, type WeekMilestone } from "./usePlanningWeek";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  read: {} as Record<string, unknown>,
  calendar: {} as Record<string, unknown>,
  paths: [] as string[],
  ranges: [] as unknown[],
}));
vi.mock("../../execution", () => ({
  useExecutionRead: (path: string) => {
    env.paths.push(path);
    return env.read;
  },
}));
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../meetings/useMeetingCalendar", () => ({
  useMeetingCalendar: (range: unknown) => {
    env.ranges.push(range);
    return env.calendar;
  },
}));

const ZONE = "Asia/Kolkata"; // 5 hours 30 minutes before UTC
const now = new Date("2026-12-24T12:00:00Z");
const task = (id: string, more: Partial<AgendaTask> = {}): AgendaTask => ({
  id, title: id, status: "todo", ownerId: "me", dueDate: "2026-12-25", deadlineMode: "all_day", dueAt: "", ...more,
});
const meeting = (id: string, startAt: string, endAt: string, more: Partial<MeetingOccurrence> = {}) =>
  ({ id, meetingId: `m-${id}`, title: id, startAt, endAt, state: "scheduled", ...more }) as MeetingOccurrence;
const milestone = (id: string, more: Partial<WeekMilestone> = {}): WeekMilestone => ({
  id, projectId: "p", projectName: "Phoenix Tower", title: "Slab pour", state: "draft", dueDate: "2026-12-28",
  deadlineMode: "all_day", dueAt: "", ...more,
});
const on = (days: ReturnType<typeof buildWeek>, date: string) => days.find((day) => day.date === date)?.rows ?? [];

describe("the days", () => {
  it("are seven, and start with the day of the company", () => {
    expect(buildWeek({}, ZONE, now).map(({ date }) => date)).toEqual([
      "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30",
    ]);
    // Midnight in India is 18:30 in UTC
    expect(buildWeek({}, ZONE, new Date("2026-12-24T18:29:59Z"))[0].date).toBe("2026-12-24");
    expect(buildWeek({}, ZONE, new Date("2026-12-24T18:30:00Z"))[0].date).toBe("2026-12-25");
  });
});

describe("what is on a day", () => {
  it("puts tasks and meetings on the day of the company, by time", () => {
    const days = buildWeek({
      tasks: [
        task("whole day"),
        task("evening in UTC", { deadlineMode: "timed", dueDate: "2026-12-24", dueAt: "2026-12-24T19:30:00Z" }),
        task("next month", { dueDate: "2027-01-20" }),
      ],
      meetings: [
        // The phone is in another time zone: its own days do not count here
        meeting("review", "2026-12-25T11:00:00Z", "2026-12-25T11:30:00Z", {
          viewerLocalStart: "2026-12-26T01:00", viewerLocalEnd: "2026-12-26T01:30",
        }),
      ],
    }, ZONE, now);
    expect(on(days, "2026-12-25").map(({ title, time }) => [title, time])).toEqual([
      ["evening in UTC", "1:00 am"], ["review", "4:30 to 5:00 pm"], ["whole day", ""],
    ]);
    expect(days.flatMap(({ rows }) => rows)).toHaveLength(3);
  });

  it("shows a meeting over midnight on both days", () => {
    const days = buildWeek({ meetings: [meeting("night", "2026-12-25T17:30:00Z", "2026-12-25T20:30:00Z")] }, ZONE, now);
    expect(on(days, "2026-12-25")[0].time).toBe("From 11:00 pm");
    expect(on(days, "2026-12-26")[0].time).toBe("Until 2:00 am");
  });

  it("leaves out meetings that are cancelled, declined or over", () => {
    const at = ["2026-12-25T05:00:00Z", "2026-12-25T06:00:00Z"] as const;
    const days = buildWeek({ meetings: [
      meeting("cancelled", ...at, { state: "cancelled" }),
      meeting("declined", ...at, { response: "declined" }),
      meeting("over", "2026-12-24T05:00:00Z", "2026-12-24T06:00:00Z"),
    ] }, ZONE, now);
    expect(days.every(({ rows }) => !rows.length)).toBe(true);
  });

  it("knows what is blocked or late, and names the project of a milestone", () => {
    const days = buildWeek({
      tasks: [
        task("stuck", { status: "blocked" }),
        task("this morning", { deadlineMode: "timed", dueDate: "2026-12-24", dueAt: "2026-12-24T05:00:00Z" }),
      ],
      milestones: [milestone("one"), milestone("two", { state: "accepted", dueDate: "2026-12-29" })],
    }, ZONE, now);
    expect(on(days, "2026-12-25")[0]).toMatchObject({ blocked: true, late: false });
    expect(on(days, "2026-12-24")[0]).toMatchObject({ blocked: false, late: true });
    expect(on(days, "2026-12-28")[0]).toMatchObject({ kind: "milestone", title: "Slab pour, Phoenix Tower", accepted: false });
    expect(on(days, "2026-12-29")[0]).toMatchObject({ accepted: true, late: false });
  });
});

describe("usePlanningWeek", () => {
  type Week = ReturnType<typeof usePlanningWeek>;
  let week: Week;
  const capture = (value: Week) => {
    week = value;
  };
  function Probe({ onWeek }: { onWeek: (value: Week) => void }) {
    const value = usePlanningWeek(now);
    useEffect(() => onWeek(value));
    return null;
  }
  const open = async () => {
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Probe, { onWeek: capture })));
    await act(async () => root.unmount());
  };
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    env.paths = [];
    env.ranges = [];
    env.w = {
      company: "c", foreground: true, policyEpoch: 1, session: { user: { id: "me" } },
      work: { readBasis: "one", company: { timezone: ZONE } },
    };
    env.read = { data: { tasks: [task("a")], complete: true, timezone: ZONE }, ready: true, retry: () => {} };
    env.calendar = { calendar: { occurrences: [], complete: true, timeZone: ZONE }, error: "", retry: () => {}, load: () => {} };
  });

  it("asks for the seven days with milestones, and for one more day of meetings on each side", async () => {
    await open();
    expect(env.paths[0]).toBe(
      "/planning/calendar?from=2026-12-24&to=2026-12-30&departmentId=&ownerId=&openOnly=true&milestones=true",
    );
    expect(env.ranges[0]).toMatchObject({ company: "c", from: "2026-12-23", to: "2026-12-31" });
    expect(on(week.days, "2026-12-25")).toHaveLength(1);
    expect(week.tasks).toMatchObject({ loaded: true, failed: false });
  });

  it("does not show a part of the tasks as if it were everything", async () => {
    env.read = { ...env.read, data: { tasks: [task("a")], complete: false, timezone: ZONE } };
    await open();
    expect(week.tasks).toMatchObject({ loaded: false, failed: true });
    expect(on(week.days, "2026-12-25")).toHaveLength(0);
  });
});
