// Connect 2.0 T027: scheduled send and forwarding helpers. The web and mobile
// suites run these cases against the same implementation; the server repeats
// the time-zone rule (TestResolveScheduleTimeZonesAndDST).
type Scheduling = typeof import("./scheduling");

const NOW = Date.parse("2027-01-01T00:00:00Z");

export function registerSchedulingCases(it: any, expect: any, s: Scheduling) {
  it("resolves a local time in an IANA zone to one UTC instant", () => {
    expect(s.resolveSchedule("2027-03-14T09:00", "Asia/Kolkata", NOW)).toEqual({
      candidates: ["2027-03-14T03:30:00.000Z"],
      sendAt: "2027-03-14T03:30:00.000Z",
    });
    expect(s.resolveSchedule("2027-07-15T09:00", "America/New_York", NOW).sendAt).toBe("2027-07-15T13:00:00.000Z");
    expect(s.resolveSchedule("2027-01-15T09:00", "America/New_York", NOW).sendAt).toBe("2027-01-15T14:00:00.000Z");
    expect(s.resolveSchedule("2027-05-01T10:00", "Asia/Kathmandu", NOW).sendAt).toBe("2027-05-01T04:15:00.000Z");
  });

  it("refuses a DST gap and asks which instant of a repeated hour", () => {
    const gap = s.resolveSchedule("2027-03-14T02:30", "America/New_York", NOW);
    expect(gap.candidates).toEqual([]);
    expect(gap.problem).toMatch(/does not exist/);
    expect(s.resolveSchedule("2027-03-28T01:30", "Europe/London", NOW).problem).toMatch(/does not exist/);
    const fold = s.resolveSchedule("2027-11-07T01:30", "America/New_York", NOW);
    expect(fold.candidates).toEqual(["2027-11-07T05:30:00.000Z", "2027-11-07T06:30:00.000Z"]);
    expect(fold.sendAt).toBeUndefined();
    expect(fold.problem).toMatch(/twice/);
    const second = s.resolveSchedule("2027-11-07T01:30", "America/New_York", NOW, "2027-11-07T06:30:00.000Z");
    expect(second.sendAt).toBe("2027-11-07T06:30:00.000Z");
    // Only a repeated hour sends the chosen instant; the server checks it.
    const draft = { clientMessageId: "c1", body: "Hi" };
    expect(s.scheduleRequest(draft, "2027-11-07T01:30", "America/New_York", second)).toMatchObject({
      localTime: "2027-11-07T01:30",
      timeZone: "America/New_York",
      sendAt: "2027-11-07T06:30:00.000Z",
    });
    expect(s.scheduleRequest(draft, "2027-07-15T09:00", "America/New_York", s.resolveSchedule("2027-07-15T09:00", "America/New_York", NOW))).not.toHaveProperty("sendAt");
  });

  it("checks the lead time and the inputs", () => {
    expect(s.resolveSchedule("2027-01-01T00:00", "UTC", NOW).problem).toMatch(/one minute/);
    expect(s.resolveSchedule("2028-06-01T00:00", "UTC", NOW).problem).toMatch(/next year/);
    expect(s.resolveSchedule("2027-01-01", "UTC", NOW).problem).toMatch(/date and a time/);
    expect(s.resolveSchedule("2027-01-02T10:00", "Mars/Olympus", NOW).problem).toMatch(/time zone/);
    expect(s.isTimeZone("Asia/Kolkata")).toBe(true);
    expect(s.isTimeZone("")).toBe(false);
  });

  it("names the zone and offset when describing a schedule", () => {
    const text = s.describeScheduleTime("2027-03-14T03:30:00Z", "Asia/Kolkata");
    expect(text).toContain("09:00");
    expect(text).toContain("Asia/Kolkata");
    expect(text).toContain("GMT+5:30");
    expect(s.localTimeIn("2027-11-07T06:30:00Z", "America/New_York")).toBe("2027-11-07T01:30");
    expect(s.defaultScheduleLocal(Date.parse("2027-01-01T10:10:00Z"), "UTC")).toBe("2027-01-01T11:00");
    expect(s.defaultScheduleLocal(Date.parse("2027-01-01T10:40:00Z"), "UTC")).toBe("2027-01-01T12:00");
  });

  it("builds an edit request with the expected version and only what changed", () => {
    const row = {
      id: "sch-1",
      conversationId: "room",
      clientMessageId: "c1",
      body: "Old",
      mentionIds: [],
      mentionAll: false,
      replyToId: "",
      sendAt: "2027-03-14T03:30:00Z",
      timeZone: "Asia/Kolkata",
      localTime: "2027-03-14T09:00",
      status: "scheduled" as const,
      version: 3,
      createdAt: "",
      updatedAt: "",
    };
    expect(s.scheduleEditRequest(row, { body: "New", local: "2027-03-14T09:00", zone: "Asia/Kolkata" })).toEqual({
      expectedVersion: 3,
      body: "New",
    });
    expect(s.scheduleEditRequest(row, { local: "2027-03-14T10:00", zone: "Asia/Kolkata" })).toEqual({
      expectedVersion: 3,
      localTime: "2027-03-14T10:00",
      timeZone: "Asia/Kolkata",
    });
    // Same wall time in a repeated hour, the other occurrence chosen: sent.
    const fold = {
      ...row,
      sendAt: "2027-11-07T05:30:00Z",
      timeZone: "America/New_York",
      localTime: "2027-11-07T01:30",
    };
    const choice = s.resolveSchedule("2027-11-07T01:30", "America/New_York", Date.parse("2027-06-01T00:00:00Z"), "2027-11-07T06:30:00.000Z");
    expect(choice.candidates.length).toBe(2);
    expect(s.scheduleEditRequest(fold, { local: "2027-11-07T01:30", zone: "America/New_York", choice })).toEqual({
      expectedVersion: 3,
      localTime: "2027-11-07T01:30",
      timeZone: "America/New_York",
      sendAt: choice.sendAt,
    });
    // The same occurrence again: nothing to change.
    const same = s.resolveSchedule("2027-11-07T01:30", "America/New_York", Date.parse("2027-06-01T00:00:00Z"), "2027-11-07T05:30:00.000Z");
    expect(s.scheduleEditRequest(fold, { local: "2027-11-07T01:30", zone: "America/New_York", choice: same })).toEqual({
      expectedVersion: 3,
    });
  });

  it("never names a room the sender lost, and orders the overview", () => {
    const base = { id: "x", conversationId: "r", clientMessageId: "c", body: "b", mentionIds: [], mentionAll: false, replyToId: "", timeZone: "UTC", localTime: "", version: 1, createdAt: "", updatedAt: "" };
    expect(s.scheduledRoomLabel({ ...base, sendAt: "", status: "scheduled", roomAccessible: false }, "#secret")).toBe(s.LOST_ROOM_LABEL);
    expect(s.scheduledRoomLabel({ ...base, sendAt: "", status: "scheduled", roomAccessible: true }, "#design")).toBe("#design");
    expect(s.scheduledRoomLabel({ ...base, sendAt: "", status: "scheduled" }, undefined)).toBe("a conversation");
    const rows = [
      { ...base, id: "late", sendAt: "2027-02-01T00:00:00Z", status: "scheduled" as const },
      { ...base, id: "done", sendAt: "2027-01-01T00:00:00Z", status: "sent" as const },
      { ...base, id: "soon", sendAt: "2027-01-02T00:00:00Z", status: "scheduled" as const },
      { ...base, id: "failed", sendAt: "2027-03-01T00:00:00Z", status: "failed" as const },
    ];
    expect(s.scheduledOverview(rows).map((r) => r.id)).toEqual(["failed", "soon", "late"]);
    expect(s.scheduleFailureText("rejected")).toMatch(/no longer accepts/);
  });

  it("explains failures and lost races without guessing", () => {
    expect(s.scheduleFailureText("not_allowed")).toMatch(/could no longer post/);
    expect(s.scheduleFailureText("access_changed")).toMatch(/access/);
    expect(s.scheduleFailureText("something_new")).toBe("Not sent.");
    expect(s.scheduleConflictText("scheduled_already_sent")).toMatch(/Already sent/);
    expect(s.scheduleConflictText("version_conflict")).toMatch(/another device/);
    expect(s.scheduleConflictText("scheduled_not_pending", { status: "cancelled" } as any)).toMatch(/cancelled/);
  });

  it("shows a private source neutrally and lists what a forward leaves out", () => {
    expect(s.forwardSourceText({ accessible: false })).toBe("Forwarded from a private conversation");
    expect(s.forwardSourceText({ accessible: true, conversationId: "r" }, "#design")).toBe("Forwarded from #design");
    expect(s.forwardSourceText({ accessible: true, conversationId: "r" })).toBe("Forwarded from another conversation");
    // T050: the automated mark reaches everyone, the workflow's name only readers of the source.
    expect(s.forwardSourceText({ accessible: false, automated: true })).toBe("Forwarded from a private conversation · Automated");
    expect(s.forwardSourceText({ accessible: true, automated: true, automation: { workflowId: "w", workflowName: "Intake" } }, "#design")).toBe("Forwarded from #design · Automated · Intake");
    expect(s.omittedAttachmentsText(2)).toBe("2 attachments were not forwarded.");
    expect(s.forwardRefusalText("forwarding_not_allowed")).toMatch(/does not allow forwarding/);
    expect(s.forwardRefusalText("cannot_post")).toMatch(/cannot post/);
    const notes = s.forwardPreviewNotes({ allowed: true, omittedAttachments: 1, sourceVisibility: "members", body: "x" });
    expect(notes.join(" ")).toMatch(/1 attachment will not be forwarded/);
    expect(notes.join(" ")).toMatch(/private conversation/);
    expect(
      s.forwardDestinations(
        [
          { id: "a" },
          { id: "b", archived: true },
          { id: "c", postingBlocked: true },
          { id: "d", permissions: { post: false } },
          { id: "source" },
        ],
        "source",
      ).map((r) => r.id),
    ).toEqual(["a"]);
  });

  it("asks before a message leaves the company (T052)", () => {
    const preview = { allowed: true, omittedAttachments: 0, sourceVisibility: "members", body: "x" } as const;
    expect(s.forwardsOutside({}, preview)).toBe(false);
    expect(s.forwardsOutside(null, null)).toBe(false);
    expect(s.forwardsOutside({ externalShared: true }, null)).toBe(true);
    expect(s.forwardsOutside({}, { ...preview, destinationExternal: true })).toBe(true);
    expect(s.forwardsOutside({}, preview, true)).toBe(true);
    expect(s.forwardDestinationLabel("Launch", { externalShared: true })).toBe("Launch · Shared externally");
    expect(s.forwardDestinationLabel("Launch", {})).toBe("Launch");
    expect(s.scheduleFailureText("external_shared")).toMatch(/outside the company/);
  });

  it("keeps the pending list in time order and drops delivered schedules", () => {
    const key = s.scheduledStore.key("company-a", "user-a");
    const row = (id: string, sendAt: string, status: any = "scheduled") => ({
      id,
      conversationId: "room",
      clientMessageId: "c-" + id,
      body: id,
      mentionIds: [],
      mentionAll: false,
      replyToId: "",
      sendAt,
      timeZone: "UTC",
      localTime: "",
      status,
      version: 1,
      createdAt: "",
      updatedAt: "",
    });
    s.scheduledStore.set(key, [row("b", "2027-01-02T00:00:00Z"), row("a", "2027-01-01T00:00:00Z")]);
    expect(s.scheduledStore.get(key).map((r) => r.id)).toEqual(["a", "b"]);
    s.scheduledStore.upsert(key, row("a", "2027-01-01T00:00:00Z", "cancelled"));
    expect(s.scheduledStore.get(key).map((r) => r.id)).toEqual(["b"]);
    expect(s.scheduledStore.delivered(key, "c-b")).toBe(true);
    expect(s.scheduledStore.get(key)).toEqual([]);
    s.scheduledStore.upsert(key, row("f", "2027-01-01T00:00:00Z", "failed"));
    expect(s.roomSchedules(s.scheduledStore.get(key), "room").map((r) => r.status)).toEqual(["failed"]);
    s.clearScheduledMessages();
    expect(s.scheduledStore.size()).toBe(0);
  });
}
