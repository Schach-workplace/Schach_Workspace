// Shared by the web and native suites (T044): both clients read the server's
// recording view the same way.
export function registerCallRecordingCases(it: any, expect: any, implementation: typeof import("./callRecording")) {
  const { recordingBanner, recordingNeedsConsent, recordingBlocksJoin, recordingActive, isRecordingConsentRequired, recordingDaysLeft, recordingPollMs, recordingCanWithdraw, recordingKeptText, recordingLengthText, readRecording, recordingPaths, recordingStateLabel } =
    implementation;
  const base: import("./callRecording").CallRecordingView = {
    id: "rec_1",
    callId: "call_1",
    conversationId: "room_1",
    state: "consent_pending",
    reason: "",
    requestedBy: "host",
    requestedAt: "2026-12-17T10:00:00Z",
    version: 1,
    myConsent: "pending",
    pendingUserIds: ["me", "other"],
    consentRequired: 3,
    consentGranted: 1,
    capturing: false,
    canStop: false,
    canPlay: false,
  };

  it("asks for consent only while a recording waits or runs and the viewer has not answered", () => {
    expect(recordingNeedsConsent({ ...base })).toBe(true);
    expect(recordingNeedsConsent({ ...base, state: "recording" })).toBe(true);
    expect(recordingNeedsConsent({ ...base, myConsent: "granted" })).toBe(false);
    expect(recordingNeedsConsent({ ...base, state: "stopping" })).toBe(false);
    expect(recordingNeedsConsent({ ...base, state: "ready" })).toBe(false);
    expect(recordingNeedsConsent(null)).toBe(false);
    expect(recordingActive({ ...base, state: "failed" })).toBe(false);
    expect(recordingActive({ ...base, state: "requested" })).toBe(true);
  });

  it("asks again at the next join after a decline", () => {
    expect(recordingNeedsConsent({ ...base, state: "recording", myConsent: "declined" })).toBe(false);
    expect(recordingBlocksJoin({ ...base, state: "recording", myConsent: "declined" })).toBe(true);
    expect(recordingBlocksJoin({ ...base, state: "stopping" })).toBe(true);
    expect(recordingBlocksJoin({ ...base, myConsent: "granted" })).toBe(false);
    expect(recordingBlocksJoin({ ...base, state: "ready", myConsent: "declined" })).toBe(false);
  });

  it("shows a prominent banner for pending and capturing states and nothing afterwards", () => {
    expect(recordingBanner({ ...base })).toMatchObject({ tone: "pending", title: "Recording requested" });
    expect(recordingBanner({ ...base, myConsent: "granted" })?.detail).toMatch(/Waiting for 2 people/);
    expect(recordingBanner({ ...base, myConsent: "granted", consentGranted: 2 })?.detail).toMatch(/Waiting for 1 person/);
    expect(recordingBanner({ ...base, state: "requested", capturing: true })).toMatchObject({ tone: "live", title: "Recording" });
    expect(recordingBanner({ ...base, state: "recording", capturing: true })).toMatchObject({ tone: "live", title: "Recording" });
    expect(recordingBanner({ ...base, state: "failed", reason: "consent_declined" })?.detail).toMatch(/declined/);
    expect(recordingBanner({ ...base, state: "failed", reason: "something_new" })?.detail).toMatch(/Recording failed/);
    expect(recordingBanner({ ...base, state: "ready" })).toBeNull();
    expect(recordingBanner(null)).toBeNull();
    expect(recordingStateLabel("consent_pending")).toBe("Waiting for consent");
  });

  it("never claims that nothing is being recorded while a missed update could make it untrue", () => {
    for (const myConsent of ["pending", "granted"] as const)
      expect(recordingBanner({ ...base, myConsent })?.detail).not.toMatch(/nothing is recorded|not recorded|recorded yet/i);
  });

  it("says a recording that lost consent is not kept, and never claims it captured nothing", () => {
    for (const reason of ["consent_withdrawn", "consent_missing"]) {
      expect(recordingBanner({ ...base, state: "stopping", reason })?.detail).toMatch(/will not be kept/);
      expect(recordingBanner({ ...base, state: "failed", reason })?.detail).toMatch(/not kept/);
      expect(recordingBanner({ ...base, state: "failed", reason })?.detail).not.toMatch(/before recording started|nothing was recorded/i);
    }
  });

  it("polls faster while consent is pending, and offers withdrawal to everyone who agreed", () => {
    expect(recordingPollMs({ ...base })).toBeLessThan(recordingPollMs({ ...base, state: "recording" }));
    expect(recordingPollMs(null)).toBeLessThanOrEqual(15_000);
    // An admin who could also stop it may still withdraw.
    expect(recordingCanWithdraw({ ...base, state: "recording", myConsent: "granted", canStop: true, canWithdraw: true })).toBe(true);
    expect(recordingCanWithdraw({ ...base, state: "recording", myConsent: "granted", canWithdraw: false })).toBe(false);
    expect(recordingCanWithdraw({ ...base, state: "recording", myConsent: "granted" })).toBe(true);
    expect(recordingCanWithdraw({ ...base, state: "ready", myConsent: "granted" })).toBe(false);
  });

  it("says when only part of a recording was kept", () => {
    expect(recordingKeptText({ keptUntil: "2026-12-17T10:05:00Z" })).toMatch(/withdrew consent; the rest was deleted/);
    expect(recordingKeptText({})).toBe("");
    expect(recordingLengthText({ durationMs: 45_000 })).toBe("45 s");
    expect(recordingLengthText({ durationMs: 180_000 })).toBe("3 min");
    expect(recordingLengthText({})).toBe("");
  });

  it("does not ask for consent or allow withdrawal on a notice-only recording", () => {
    const view = { ...base, state: "recording" as const, noticeOnly: true, myConsent: "pending" as const, canWithdraw: true };
    expect(recordingNeedsConsent(view)).toBe(false);
    expect(recordingBlocksJoin(view)).toBe(false);
    expect(recordingCanWithdraw(view)).toBe(false);
    expect(recordingBanner(view)).toMatchObject({ tone: "live", title: "Recording", detail: "This call is being recorded." });
  });

  it("recognizes the join refusal in either error shape", () => {
    expect(isRecordingConsentRequired({ code: "recording_consent_required" })).toBe(true);
    expect(isRecordingConsentRequired({ body: { code: "recording_consent_required" } })).toBe(true);
    expect(isRecordingConsentRequired({ code: "forbidden" })).toBe(false);
    expect(isRecordingConsentRequired(undefined)).toBe(false);
  });

  it("counts retention days and reads optional fields from older shapes", () => {
    const now = Date.parse("2026-12-17T00:00:00Z");
    expect(recordingDaysLeft({ expiresAt: "2027-03-17T00:00:00Z" }, now)).toBe(90);
    expect(recordingDaysLeft({ expiresAt: "2026-12-16T00:00:00Z" }, now)).toBe(0);
    expect(recordingDaysLeft({ expiresAt: null }, now)).toBeNull();
    expect(readRecording(undefined)).toBeNull();
    expect(readRecording({ id: 1 })).toBeNull();
    expect(readRecording({ id: "rec_2", state: "ready", canPlay: true })).toMatchObject({ id: "rec_2", canPlay: true, pendingUserIds: [] });
  });

  it("builds encoded routes", () => {
    expect(recordingPaths.consent("c 1", "call/1")).toBe("/api/companies/c%201/calls/call%2F1/recording/consent");
    expect(recordingPaths.play("c1", "rec_1")).toBe("/api/companies/c1/recordings/rec_1/play");
    expect(recordingPaths.companyList("c1")).toBe("/api/companies/c1/recordings");
    expect(recordingPaths.list("c1", "room_1")).toBe("/api/companies/c1/conversations/room_1/recordings");
  });
}
