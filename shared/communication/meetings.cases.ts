import vectors from "./meetingTime.vectors.json";
import {
  canJoinNow,
  canRespondToOccurrence,
  occurrenceStatus,
  nextMeetingBoundary,
  loadMeetingCalendar,
  meetingRecurrencePreview,
  editScopeNote,
  emptyMeetingForm,
  forgetMeetingDraft,
  isValidTimeZone,
  meetingDraftKey,
  meetingEditForm,
  meetingEditRequest,
  meetingErrorText,
  meetingFormProblem,
  meetingScheduleProblem,
  meetingPersonLabels,
  meetingRoomLabels,
  meetingNeedsRefresh,
  meetingPaths,
  meetingRequest,
  meetingRetryKey,
  occurrenceDate,
  occurrenceDays,
  occurrenceLabel,
  organizerTimeLabel,
  occurrenceMoveRequest,
  parseCalendar,
  parseMeeting,
  recallMeetingDraft,
  recurrenceLabel,
  reminderLabel,
  resolutionNote,
  resolveWallTime,
  wallTimeIn,
  type Meeting,
  type MeetingOccurrence,
} from "./meetings";

/** Shared T036 cases, run by the web and the mobile test suites. */
export function registerMeetingCases(it: any, expect: any) {
  it("validates literal numeric drafts and serializes only integer request values", () => {
    const form = { ...emptyMeetingForm("UTC", "2032-03-18"), conversationId: "room", title: "Sync",
      kind: "recurring" as const, durationMinutes: "5", interval: "2", count: "3" };
    for (const field of ["durationMinutes", "interval", "count"]) {
      for (const input of ["", "1.5", "-30", "1e1", " 5"]) {
        expect(meetingFormProblem({ ...form, [field]: input })).not.toBe("");
      }
    }
    expect(meetingFormProblem(form)).toBe("");
    expect(meetingFormProblem({ ...form, durationMinutes: "1440" })).toBe("");
    expect(meetingFormProblem({ ...form, durationMinutes: "1441" })).toContain("duration");
    expect(meetingFormProblem({ ...form, durationMinutes: "4" })).toContain("duration");
    expect(meetingRecurrencePreview(form)).toContain("3 meetings");
    expect(meetingRequest(form)).toMatchObject({ durationMinutes: 5, recurrence: { interval: 2, count: 3 } });
    expect(meetingEditRequest({ version: 1 }, form, { ...form, durationMinutes: 5, count: 3, interval: 2 })).toEqual({ expectedVersion: 1 });
  });

  it("matches the server's UTF-8 limits on trimmed titles and untrimmed descriptions", () => {
    const form = { ...emptyMeetingForm("UTC", "2032-03-18"), conversationId: "room",
      title: " " + "क".repeat(66) + "ab ", description: "क".repeat(666) + "ab" };
    expect(meetingFormProblem(form)).toBe("");
    expect(meetingFormProblem({ ...form, title: "क".repeat(67) })).toContain("title");
    expect(meetingFormProblem({ ...form, description: "क".repeat(667) })).toContain("description");
    expect(meetingFormProblem({ ...form, title: "📅".repeat(50) })).toBe("");
    expect(meetingFormProblem({ ...form, title: "📅".repeat(51) })).toContain("title");
  });

  it("identifies direct chats with permitted peer information or distinct fallback labels", () => {
    const dm = { kind: "dm", title: "" };
    const labels = meetingRoomLabels([
      { ...dm, id: "a", peerId: "one" }, { ...dm, id: "b", peerId: "two", peerName: "Alex" },
      { ...dm, id: "c" }, { ...dm, id: "d" },
    ], [{ id: "one", name: "Alex", employeeId: "E1" }]);
    expect([...labels.values()]).toEqual(["Alex · E1", "Alex · two", "Direct message · c", "Direct message · d"]);
  });

  it("treats a recorded meeting end as terminal and preserves completed series history", () => {
    const base = { state: "scheduled" as const, startAt: "2027-03-08T10:00:00Z", endAt: "2027-03-08T10:30:00Z" };
    const now = Date.parse("2027-03-08T10:10:00Z");
    expect(canJoinNow(base, now)).toBe(true);
    const ended = { ...base, endedAt: "2027-03-08T10:05:00Z" };
    expect(canJoinNow(ended, now)).toBe(false);
    expect(canRespondToOccurrence(ended, now)).toBe(false);
    expect(nextMeetingBoundary(ended, now)).toBeNull();
    expect(occurrenceStatus({ ...base, meetingState: "cancelled" }, Date.parse("2027-03-08T11:00:00Z"))).toBe("ended");
    expect(nextMeetingBoundary(base, Date.parse("2027-03-08T09:44:59Z"))).toBe(Date.parse("2027-03-08T09:45:00Z"));
  });
  it("follows paginated calendars and deduplicates overlapping occurrences", async () => {
    const base = { meetingId: "meeting", conversationId: "room", startAt: "2027-03-08T10:00:00Z", endAt: "2027-03-08T11:00:00Z", state: "scheduled" };
    const reads: string[] = [];
    const calendar = await loadMeetingCalendar("co", "2027-03-08", "2027-03-09", "UTC", async (path) => {
      reads.push(path);
      return path.includes("cursor=")
        ? { occurrences: [{...base,id:"one"}, {...base,id:"two"}], complete: true, capacity: 50 }
        : { occurrences: [{...base,id:"one"}], complete: false, nextCursor: "next", capacity: 50 };
    });
    expect(reads).toHaveLength(2);
    expect(calendar.occurrences.map((o) => o.id)).toEqual(["one", "two"]);
    expect(calendar.complete).toBe(true);
    expect(calendar.capacity).toBe(50);
  });
  it("previews date-limited recurrence without converting it into a count rule", () => {
    const form = { ...emptyMeetingForm("UTC", "2027-03-01"), title: "Monthly", conversationId: "room", kind: "recurring" as const, frequency: "weekly" as const, end: "until" as const, until: "2027-03-24" };
    expect(meetingRecurrencePreview(form)).toContain("2027-03-22");
    expect(meetingEditRequest({ version: 2 }, form, { ...form, title: "Updated" })).toEqual({ expectedVersion: 2, title: "Updated" });
  });
  it("resolves every shared wall-time vector exactly like the server", () => {
    for (const row of vectors.resolve) {
      const got = resolveWallTime(row.local, row.zone);
      expect([row.zone, row.local, got?.utc, got?.resolution]).toEqual([row.zone, row.local, row.utc, row.resolution]);
    }
  });

  it("shows a weekly IST meeting at the right New York wall time across DST", () => {
    const w = vectors.weekly;
    for (const o of w.occurrences) {
      const at = resolveWallTime(o.local, w.zone)!;
      expect(at.utc).toBe(o.utc);
      expect(wallTimeIn(at.ms, w.viewer)).toBe(o.viewerLocal);
      expect(occurrenceDate({ startAt: o.utc }, w.viewer)).toBe(o.viewerLocal.slice(0, 10));
    }
    expect(occurrenceLabel({ startAt: "2027-03-17T14:00:00Z", endAt: "2027-03-17T14:30:00Z" }, "America/New_York")).toBe(
      "Wed 17 Mar, 10:00–10:30",
    );
  });

  it("explains gaps and folds and rejects invalid input", () => {
    expect(resolutionNote("2027-03-14T02:30", "America/New_York", "gap_shifted")).toContain("starts at 03:30");
    expect(resolutionNote("2027-11-07T01:30", "America/New_York", "fold_first")).toContain("first one");
    expect(resolutionNote("2027-03-10T09:00", "Asia/Kolkata", "exact")).toBe("");
    for (const bad of ["2027-02-30T10:00", "2027-01-01T24:00", "2027-1-1T10:00", ""]) expect(resolveWallTime(bad, "UTC")).toBeNull();
    expect(resolveWallTime("2027-01-01T10:00", "Mars/Base")).toBeNull();
    expect(isValidTimeZone("Asia/Kolkata")).toBe(true);
    expect(isValidTimeZone("Local")).toBe(false);
  });

  it("builds the create request the server expects", () => {
    const form = { ...emptyMeetingForm("Asia/Kolkata", "2027-03-03"), conversationId: "room-a", title: " Weekly ", time: "19:30", kind: "recurring" as const, byDay: ["WE" as const], count: 3, inviteeIds: ["u2"] };
    expect(meetingFormProblem(form)).toBe("");
    expect(meetingRequest(form)).toEqual({
      conversationId: "room-a",
      title: "Weekly",
      description: "",
      kind: "recurring",
      timeZone: "Asia/Kolkata",
      durationMinutes: 30,
      inviteeIds: ["u2"],
      localStart: "2027-03-03T19:30",
      reminderMinutes: 10,
      recurrence: { frequency: "weekly", interval: 1, byDay: ["WE"], count: 3 },
    });
    // An older server gets the field only when somebody does not want minutes
    expect(meetingRequest({ ...form, takeMinutes: false })).toMatchObject({ takeMinutes: false });
    expect(meetingFormProblem({ ...form, byDay: ["TU"] })).toContain("weekdays");
    expect(meetingFormProblem({ ...form, count: 201 })).toContain("200");
    expect(meetingFormProblem({ ...form, conversationId: "" })).toContain("conversation");
    expect(meetingFormProblem({ ...form, title: "a\nb" })).toContain("title");
    const instant = meetingRequest({ ...form, kind: "instant", callKind: "audio" });
    expect(instant.localStart).toBeUndefined();
    expect(instant.reminderMinutes).toBeUndefined();
    expect(instant.callKind).toBe("audio");
    expect(meetingRequest({ ...form, kind: "one_time" }).recurrence).toBeUndefined();
    expect(meetingRequest({ ...form, end: "until", until: "2027-04-01" }).recurrence).toEqual({ frequency: "weekly", interval: 1, byDay: ["WE"], until: "2027-04-01" });
  });

  it("defaults to a future local quarter hour and rolls over midnight and repeated clock hours", () => {
    const now = Date.parse("2026-12-22T18:23:00Z");
    const form = emptyMeetingForm("Asia/Kolkata", "2026-12-22", now);
    expect(form.date).toBe("2026-12-23");
    expect(form.time).toBe("00:00");
    const today = emptyMeetingForm("Asia/Kolkata", "2026-12-22", Date.parse("2026-12-22T05:12:00Z"));
    expect(today.time).toBe("10:45");
    const fold = emptyMeetingForm("America/New_York", "2027-11-07", Date.parse("2027-11-07T06:30:00Z"));
    expect(fold.time).toBe("02:00");
    expect(meetingScheduleProblem({ ...form, title: "Sync", conversationId: "room" }, now)).toBe("");
    expect(meetingScheduleProblem({ ...form, date: "2026-12-22", time: "09:00", title: "Sync", conversationId: "room" }, now)).toContain("future");
  });

  it("includes the end day for overnight meetings and suppresses equivalent time zones", () => {
    const meeting = { startAt: "2026-12-22T18:00:00Z", endAt: "2026-12-22T19:30:00Z", timeZone: "Asia/Kolkata" };
    expect(occurrenceLabel(meeting, "Asia/Calcutta")).toBe("Tue 22 Dec, 23:30–Wed 23 Dec, 01:00");
    expect(organizerTimeLabel(meeting, "Asia/Calcutta")).toBe("");
    expect(organizerTimeLabel(meeting, "UTC")).toContain("Wed 23 Dec");
  });

  it("disambiguates identical meeting participants using authorized identifiers", () => {
    const labels = meetingPersonLabels([{ id: "u1", name: "Sam", employeeId: "SCH-001" }, { id: "u2", name: "Sam" }, { id: "u3", name: "Priya" }]);
    expect([...labels.values()]).toEqual(["Sam · SCH-001", "Sam · u2", "Priya"]);
  });

  it("reuses one retry key while the same form is retried and forgets it after success", () => {
    const key = meetingDraftKey({ companyId: "c", userId: "u" });
    const form = { ...emptyMeetingForm("UTC", "2027-03-03"), conversationId: "room-a", title: "Sync" };
    let n = 0;
    const fresh = () => `rk-${++n}`;
    expect(meetingRetryKey(key, form, fresh)).toBe("rk-1");
    expect(meetingRetryKey(key, form, fresh)).toBe("rk-1");
    expect(recallMeetingDraft(key)?.title).toBe("Sync");
    expect(meetingRetryKey(key, { ...form, title: "Other" }, fresh)).toBe("rk-2");
    forgetMeetingDraft(key);
    expect(recallMeetingDraft(key)).toBeNull();
    expect(meetingRetryKey(key, form, fresh)).toBe("rk-3");
    forgetMeetingDraft(key);
  });

  it("parses the calendar and a meeting defensively", () => {
    const calendar = parseCalendar({
      occurrences: [
        { id: "o1", meetingId: "m1", conversationId: "c1", startAt: "2027-03-03T14:00:00Z", endAt: "2027-03-03T14:30:00Z", state: "scheduled", resolution: "gap_shifted", response: "accepted", version: 2, title: "Weekly", canManage: true, secret: "x" },
        { id: "o2", meetingId: "m1", conversationId: "c1", startAt: "nope", endAt: "2027-03-03T14:30:00Z", state: "scheduled" },
        { id: "o3", meetingId: "m1", conversationId: "c1", startAt: "2027-03-03T14:00:00Z", endAt: "2027-03-03T14:30:00Z", state: "removed" },
        "garbage",
      ],
      timeZone: "America/New_York",
      complete: true,
    });
    expect(calendar.complete).toBe(true);
    expect(calendar.occurrences).toHaveLength(1);
    expect(calendar.occurrences[0]).toMatchObject({ id: "o1", resolution: "gap_shifted", response: "accepted", version: 2, canManage: true });
    expect((calendar.occurrences[0] as any).secret).toBeUndefined();
    expect(parseCalendar(null)).toEqual({ occurrences: [], timeZone: "UTC", complete: false });
    const meeting = parseMeeting({
      id: "m1", conversationId: "c1", organizerId: "u1", title: "Weekly", kind: "recurring", state: "scheduled", timeZone: "Asia/Kolkata", localStart: "2027-03-03T19:30",
      durationMinutes: 30, rrule: "FREQ=WEEKLY", recurrence: { frequency: "weekly", interval: 1, byDay: ["WE", "XX"], count: 3 }, reminderMinutes: 10, version: 1, sequence: 0,
      invitees: [{ userId: "u1", role: "organizer", response: "accepted" }, { userId: "u2", role: "boss", response: "accepted" }], occurrences: [], invited: true, canManage: true, canJoin: true, myResponse: "accepted",
    });
    expect(meeting?.recurrence).toEqual({ frequency: "weekly", interval: 1, byDay: ["WE"], count: 3 });
    expect(meeting?.invitees).toEqual([{ userId: "u1", role: "organizer", response: "accepted" }]);
    expect(parseMeeting({ id: "m1" })).toBeNull();
  });

  it("offers join only inside the window of a scheduled occurrence", () => {
    const o = { startAt: "2027-03-03T14:00:00Z", endAt: "2027-03-03T14:30:00Z", state: "scheduled" as const };
    const at = (iso: string) => Date.parse(iso);
    expect(canJoinNow(o, at("2027-03-03T13:44:00Z"))).toBe(false);
    expect(canJoinNow(o, at("2027-03-03T13:45:00Z"))).toBe(true);
    expect(canJoinNow(o, at("2027-03-03T14:29:59Z"))).toBe(true);
    expect(canJoinNow(o, at("2027-03-03T14:30:00Z"))).toBe(false);
    expect(canJoinNow({ ...o, state: "cancelled" }, at("2027-03-03T14:00:00Z"))).toBe(false);
  });

  it("labels and paths", () => {
    expect(reminderLabel(-1)).toBe("No reminder");
    expect(reminderLabel(1440)).toBe("1 day before");
    expect(recurrenceLabel({ frequency: "weekly", interval: 2, byDay: ["MO", "WE"], count: 5 })).toBe("Every 2 weeks on MO, WE, 5 times");
    expect(recurrenceLabel(null)).toBe("Does not repeat");
    expect(meetingErrorText("version_conflict", "x")).toContain("changed");
    expect(meetingErrorText("other", "fallback")).toBe("fallback");
    expect(meetingPaths.list("c/1", "2027-03-01", "2027-03-31", "America/New_York")).toBe(
      "/companies/c%2F1/meetings?from=2027-03-01&to=2027-03-31&timeZone=America%2FNew_York",
    );
    expect(meetingPaths.ics("c", "m")).toBe("/companies/c/meetings/m/ics");
  });

  it("shows an over-midnight meeting on every viewer day it covers", () => {
    const o = { startAt: "2027-03-03T22:30:00Z", endAt: "2027-03-04T01:00:00Z" };
    expect(occurrenceDays(o, "UTC")).toEqual(["2027-03-03", "2027-03-04"]);
    expect(occurrenceDays({ ...o, endAt: "2027-03-04T00:00:00Z" }, "UTC")).toEqual(["2027-03-03"]);
    expect(occurrenceDays({ ...o, viewerLocalStart: "2027-03-03T23:00", viewerLocalEnd: "2027-03-05T00:30" }, "UTC")).toEqual([
      "2027-03-03",
      "2027-03-04",
      "2027-03-05",
    ]);
    // Kolkata: 22:30Z is already the next day there.
    expect(occurrenceDays(o, "Asia/Kolkata")).toEqual(["2027-03-04"]);
  });

  it("edits a running series as this and following, sending only what changed", () => {
    const occurrence = (id: string, day: string, extra: Partial<MeetingOccurrence> = {}): MeetingOccurrence => ({
      id,
      meetingId: "m1",
      conversationId: "c1",
      recurrenceLocal: `${day}T10:00`,
      localStart: `${day}T10:00`,
      timeZone: "UTC",
      startAt: `${day}T10:00:00Z`,
      endAt: `${day}T10:30:00Z`,
      resolution: "exact",
      state: "scheduled",
      overridden: false,
      version: 1,
      sequence: 0,
      ...extra,
    });
    const meeting: Meeting = {
      id: "m1",
      conversationId: "c1",
      organizerId: "u1",
      title: "Sync",
      description: "",
      kind: "recurring",
      timeZone: "UTC",
      localStart: "2027-03-01T10:00",
      durationMinutes: 30,
      rrule: "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;COUNT=3",
      recurrence: { frequency: "weekly", interval: 1, byDay: ["MO"], count: 3 },
      reminderMinutes: 10,
      state: "scheduled",
      version: 4,
      sequence: 2,
      invitees: [
        { userId: "u1", role: "organizer", response: "accepted" },
        { userId: "u2", role: "attendee", response: "tentative" },
      ],
      occurrences: [occurrence("o1", "2027-03-01"), occurrence("o2", "2027-03-08"), occurrence("o3", "2027-03-15")],
      invited: true,
      canManage: true,
      canJoin: true,
    };
    const before = Date.parse("2027-02-20T00:00:00Z");
    const during = Date.parse("2027-03-02T00:00:00Z");
    expect(editScopeNote(meeting, before)).toBe("");
    expect(editScopeNote(meeting, during)).toBe(
      "Changes to the time or repeat apply to this and following meetings from 2027-03-08. Earlier meetings stay as they were.",
    );
    // Not started: the form starts at the series start.
    const fresh = meetingEditForm(meeting, before);
    expect([fresh.date, fresh.time, fresh.inviteeIds, fresh.count]).toEqual(["2027-03-01", "10:00", ["u2"], 3]);
    expect(fresh.takeMinutes).toBe(true);
    expect(meetingEditRequest(meeting, fresh, { ...fresh, takeMinutes: false })).toEqual({ expectedVersion: 4, takeMinutes: false });
    expect(meetingEditForm({ ...meeting, takeMinutes: false }, before).takeMinutes).toBe(false);
    // Running: the form starts at the next meeting; an unchanged start is not sent.
    const initial = meetingEditForm(meeting, during);
    expect([initial.date, initial.time]).toEqual(["2027-03-08", "10:00"]);
    expect(meetingEditRequest(meeting, initial, { ...initial, byDay: ["MO", "WE"] })).toEqual({
      expectedVersion: 4,
      recurrence: { frequency: "weekly", interval: 1, byDay: ["MO", "WE"], count: 3 },
    });
    expect(meetingEditRequest(meeting, initial, { ...initial, time: "15:00", title: " Sync 2 " })).toEqual({
      expectedVersion: 4,
      title: "Sync 2",
      localStart: "2027-03-08T15:00",
    });
    expect(meetingEditRequest(meeting, initial, initial)).toEqual({ expectedVersion: 4 });
    // A cancelled occurrence is not the next one; a started call makes history.
    const withCall = { ...meeting, occurrences: [occurrence("o1", "2027-03-01", { callId: "call" }), occurrence("o2", "2027-03-08", { state: "cancelled" }), occurrence("o3", "2027-03-15")] };
    expect(meetingEditForm(withCall, before).date).toBe("2027-03-15");
  });

  it("moves one occurrence and recognises refusals a refresh resolves", () => {
    const o = { version: 3, startAt: "2027-03-08T10:00:00Z", endAt: "2027-03-08T10:30:00Z" };
    expect(occurrenceMoveRequest(o, "2027-03-09", "11:00")).toEqual({ expectedVersion: 3, localStart: "2027-03-09T11:00" });
    expect(occurrenceMoveRequest(o, "2027-03-09", "11:00", 30)).toEqual({ expectedVersion: 3, localStart: "2027-03-09T11:00" });
    expect(occurrenceMoveRequest(o, "2027-03-09", "11:00", 45)).toEqual({ expectedVersion: 3, localStart: "2027-03-09T11:00", durationMinutes: 45 });
    expect(meetingNeedsRefresh("version_conflict")).toBe(true);
    expect(meetingNeedsRefresh("meeting_superseded")).toBe(true);
    expect(meetingNeedsRefresh("meeting_cancelled")).toBe(false);
    expect(meetingErrorText("meeting_superseded", "x")).toContain("Refresh");
    expect(meetingPaths.invite("c", "m")).toBe("/companies/c/meetings/m/invite");
    expect(parseMeeting({ id: "m2", conversationId: "c", title: "T", kind: "recurring", state: "scheduled", previousSeriesId: "m1" })?.previousSeriesId).toBe("m1");
  });

  it("explains a room call that belongs to another meeting", () => {
    expect(meetingErrorText("room_call_busy", "x")).toBe("A call is already in progress in this room. Start the meeting from that call, or wait until it ends.");
    expect(meetingNeedsRefresh("room_call_busy")).toBe(false);
  });

  it("reads per-occurrence management of a series a split ended", () => {
    const base = { meetingId: "m1", conversationId: "c1", startAt: "2027-03-03T14:00:00Z", endAt: "2027-03-03T14:30:00Z", state: "scheduled" };
    const [kept, current, old] = parseCalendar({
      occurrences: [
        { ...base, id: "o1", canManageOccurrence: true },
        { ...base, id: "o2", canManage: true },
        { ...base, id: "o3" },
      ],
    }).occurrences;
    // A held row of the current series: the series is manageable, the row is not.
    const held = parseCalendar({ occurrences: [{ ...base, id: "o4", canManage: true, canManageOccurrence: false }] }).occurrences[0];
    expect([held.canManage, held.canManageOccurrence]).toEqual([true, false]);
    expect([kept.canManage, kept.canManageOccurrence]).toEqual([undefined, true]);
    // A server without the field: canManage implies managing one occurrence.
    expect([current.canManage, current.canManageOccurrence]).toEqual([true, true]);
    expect([old.canManage, old.canManageOccurrence]).toEqual([undefined, undefined]);
  });
}
