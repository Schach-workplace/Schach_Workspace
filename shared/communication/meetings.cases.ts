import vectors from "./meetingTime.vectors.json";
import {
  canJoinNow,
  emptyMeetingForm,
  forgetMeetingDraft,
  isValidTimeZone,
  meetingDraftKey,
  meetingErrorText,
  meetingFormProblem,
  meetingPaths,
  meetingRequest,
  meetingRetryKey,
  occurrenceDate,
  occurrenceLabel,
  parseCalendar,
  parseMeeting,
  recallMeetingDraft,
  recurrenceLabel,
  reminderLabel,
  resolutionNote,
  resolveWallTime,
  wallTimeIn,
} from "./meetings";

/** Shared T036 cases, run by the web and the mobile test suites. */
export function registerMeetingCases(it: any, expect: any) {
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
}
