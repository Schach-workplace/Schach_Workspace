// Meeting minutes: the read model and its words. The web and mobile suites run
// these cases against the same implementation; the server side is covered by
// the tests of meeting_minutes.go.
type MinutesModule = typeof import("./meetingMinutes");

/** The answer of GET /calls/{call}/minutes for finished minutes; also for the component tests. */
export const minutesAnswer = (extra: Record<string, unknown> = {}) => ({
  state: "ready",
  reason: "",
  transcriptId: "cap_1",
  recapId: "rcp_1",
  summary: true,
  checked: false,
  pending: 0,
  gaps: 0,
  startedAt: "2027-01-01T09:00:00Z",
  endedAt: "2027-01-01T09:40:00Z",
  retentionDays: 10,
  canControl: false,
  ...extra,
});

const STATES = ["off", "unavailable", "listening", "writing", "ready", "failed", "none"];
const REASONS = ["meeting_switch", "company_switch", "nobody_spoke", "speech", "summary", "too_long", ""];
const SAFE = { state: "unavailable", reason: "", transcriptId: "", recapId: "", summary: false, checked: false, pending: 0, gaps: 0, startedAt: "", endedAt: "", retentionDays: 0, canControl: false };

export function registerMeetingMinutesCases(it: any, expect: any, m: MinutesModule) {
  const of = (state: string, extra: Record<string, unknown> = {}) => m.parseMinutes(minutesAnswer({ state, ...extra }));

  it("reads the answer of the server as it is", () => {
    expect(m.parseMinutes(minutesAnswer())).toEqual(minutesAnswer());
    const busy = minutesAnswer({ state: "writing", recapId: "", summary: false, pending: 12, gaps: 2, canControl: true });
    expect(m.parseMinutes(busy)).toEqual(busy);
    for (const state of STATES) expect(of(state).state).toBe(state);
    for (const reason of REASONS) expect(of("off", { reason }).reason).toBe(reason);
    expect([...m.MINUTES_STATES]).toEqual(STATES);
    expect([...m.MINUTES_REASONS, ""]).toEqual(REASONS);
  });

  it("makes a broken or hostile answer safe and never throws", () => {
    for (const hostile of [null, undefined, "ready", 42, true, [], [minutesAnswer()], {}, { state: null }, () => "ready"]) {
      expect(m.parseMinutes(hostile)).toEqual(SAFE);
    }
    for (const state of ["somethingNew", "READY", "ready ", "__proto__", "toString", "constructor", 1, ["ready"], { state: "ready" }]) {
      expect(of(state as any).state).toBe("unavailable");
    }
    for (const reason of ["hack", "TOO_LONG", "__proto__", 7, null, ["speech"]]) expect(of("failed", { reason }).reason).toBe("");
    expect(
      m.parseMinutes({
        state: "ready",
        reason: "summary",
        transcriptId: 5,
        recapId: { id: "rcp_1" },
        summary: "true",
        checked: 1,
        pending: -3,
        gaps: "2",
        startedAt: 1767258000,
        endedAt: null,
        canControl: "true",
        extra: "<script>",
      }),
    ).toEqual({ ...SAFE, state: "ready", reason: "summary" });
    expect(of("writing", { pending: 2.7, gaps: Infinity }).pending).toBe(2);
    expect(of("writing", { pending: NaN, gaps: Infinity }).gaps).toBe(0);
    expect(of("writing", { pending: NaN }).pending).toBe(0);
    // The words of an unknown state are those of "not available", not undefined.
    expect(m.minutesLine(of("somethingNew"))).toBe("Minutes are not available.");
    expect(m.minutesTitle(m.parseMinutes(null))).toBe("Minutes not available");
  });

  it("has the short words and the sentence of every state", () => {
    const words = STATES.map((state) => [state, m.minutesTitle(of(state)), m.minutesLine(of(state))]);
    expect(words).toEqual([
      ["off", "Minutes off", "Minutes are off for this meeting."],
      ["unavailable", "Minutes not available", "Minutes are not available."],
      ["listening", "Minutes on", "This meeting is being written down."],
      ["writing", "Writing the minutes", "The minutes are being written."],
      ["ready", "Minutes", "The minutes are ready."],
      ["failed", "Minutes not written", "The minutes could not be written."],
      ["none", "No minutes", "Nobody spoke. There are no minutes."],
    ]);
    expect(m.MINUTES_RETRY_LABEL).toBe("Try again");
  });

  it("changes the sentence only for a reason that changes what is true", () => {
    expect(m.minutesLine(of("off", { reason: "meeting_switch" }))).toBe("Minutes are off for this meeting.");
    expect(m.minutesLine(of("off", { reason: "company_switch" }))).toBe("Minutes are off for this company.");
    expect(m.minutesLine(of("none", { reason: "nobody_spoke" }))).toBe("Nobody spoke. There are no minutes.");
    expect(m.minutesLine(of("unavailable", { reason: "speech" }))).toBe("Minutes are not available.");
    expect(m.minutesLine(of("failed", { reason: "speech" }))).toBe("The minutes could not be written.");
    expect(m.minutesLine(of("failed", { reason: "summary" }))).toBe("The summary could not be written. What was said is in the written record.");
    expect(m.minutesLine(of("listening", { reason: "too_long" }))).toBe("This meeting is being written down. Only the first 4 hours of a meeting are written down.");
    expect(m.minutesLine(of("writing", { reason: "too_long" }))).toBe("The minutes are being written. Only the first 4 hours of a meeting are written down.");
    expect(m.minutesLine(of("ready", { reason: "too_long" }))).toBe("The minutes are ready. Only the first 4 hours of a meeting are written down.");
    // A reason that does not belong to the state changes nothing.
    expect(m.minutesLine(of("ready", { reason: "company_switch" }))).toBe("The minutes are ready.");
    expect(m.minutesLine(of("failed", { reason: "too_long" }))).toBe("The minutes could not be written.");
    for (const state of STATES) {
      for (const reason of REASONS) {
        const minutes = of(state, { reason, summary: false, gaps: 3 });
        const words = [m.minutesTitle(minutes), m.minutesLine(minutes), m.minutesNote(minutes)];
        for (const word of words) expect(word).not.toMatch(/transcript|recap|\bAI\b|undefined/i);
        expect(m.minutesTitle(minutes)).toBe(m.minutesTitle(of(state)));
        expect(m.minutesLine(minutes)).toMatch(/^[A-Z].*\.$/);
      }
    }
  });

  it("says who wrote the minutes and what is missing", () => {
    expect(m.minutesNote(of("ready"))).toBe("Written by the computer. Not checked by a person.");
    expect(m.minutesNote(of("ready", { checked: true }))).toBe("");
    expect(m.minutesNote(of("ready", { checked: true, summary: false }))).toBe("Only the written record. The summary could not be made.");
    expect(m.minutesNote(of("ready", { summary: false }))).toBe(
      "Written by the computer. Not checked by a person. Only the written record. The summary could not be made.",
    );
    expect(m.minutesNote(of("ready", { checked: true, gaps: 1 }))).toBe("1 part could not be written down.");
    expect(m.minutesNote(of("ready", { checked: true, gaps: 2 }))).toBe("2 parts could not be written down.");
    expect(m.minutesNote(of("ready", { gaps: 14 }))).toBe("Written by the computer. Not checked by a person. 14 parts could not be written down.");
    expect(m.minutesNote(of("ready", { checked: true, gaps: 0 }))).toBe("");
    expect(m.minutesNote(of("ready", { checked: true, gaps: -1 }))).toBe("");
    // Before the minutes are ready there is no text to warn about; only lost parts are named.
    for (const state of STATES.filter((state) => state !== "ready")) {
      expect(m.minutesNote(of(state, { summary: false }))).toBe("");
      expect(m.minutesNote(of(state, { gaps: 1 }))).toBe("1 part could not be written down.");
    }
  });

  it("lets only the host try again, and asks again only while something changes", () => {
    expect(m.minutesCanRetry(of("failed", { canControl: true }))).toBe(true);
    expect(m.minutesCanRetry(of("failed"))).toBe(false);
    expect(m.minutesCanRetry(of("failed", { canControl: "yes" }))).toBe(false);
    for (const state of STATES.filter((state) => state !== "failed")) expect(m.minutesCanRetry(of(state, { canControl: true }))).toBe(false);
    expect(STATES.filter((state) => m.minutesIsBusy(of(state)))).toEqual(["listening", "writing"]);
    expect(STATES.map((state) => m.minutesPollMs(of(state)))).toEqual([0, 0, 10000, 3000, 0, 0, 0]);
    expect(m.minutesPollMs(m.parseMinutes(null))).toBe(0);
  });

  it("builds the four paths and encodes the meeting", () => {
    expect(m.minutesPaths.get("call_1")).toBe("/calls/call_1/minutes");
    expect(m.minutesPaths.stop("call_1")).toBe("/calls/call_1/minutes/stop");
    expect(m.minutesPaths.start("call_1")).toBe("/calls/call_1/minutes/start");
    expect(m.minutesPaths.retry("call_1")).toBe("/calls/call_1/minutes/retry");
    expect(m.minutesPaths.get("c/1 ?#")).toBe("/calls/c%2F1%20%3F%23/minutes");
    expect(m.minutesPaths.stop("../x")).toBe("/calls/..%2Fx/minutes/stop");
    expect(m.minutesPaths.start("a&b=c")).toBe("/calls/a%26b%3Dc/minutes/start");
    expect(m.minutesPaths.retry("मीटिंग")).toBe("/calls/%E0%A4%AE%E0%A5%80%E0%A4%9F%E0%A4%BF%E0%A4%82%E0%A4%97/minutes/retry");
    expect(Object.keys(m.minutesPaths)).toEqual(["get", "stop", "start", "retry"]);
    // One call for two meetings one after the other: each has its own minutes
    expect(m.minutesPaths.get("call_1", "occ_1")).toBe("/calls/call_1/minutes?occurrence=occ_1");
    expect(m.minutesPaths.retry("call_1", "a&b")).toBe("/calls/call_1/minutes/retry?occurrence=a%26b");
    expect(m.minutesPaths.get("call_1", "")).toBe("/calls/call_1/minutes");
  });

  it("tells everybody what is written, who gets it and when it is deleted", () => {
    expect(m.MINUTES_NOTICE_TITLE).toBe("This meeting is being written down");
    expect(m.minutesNotice({ retentionDays: 10 })).toEqual([
      "What people of the company say is turned into text on the company's own servers. No sound is kept.",
      "Everybody who takes part gets the minutes after the meeting.",
      "The text is deleted after 10 days.",
    ]);
    expect(m.minutesNotice({ retentionDays: 1 }, true)).toEqual([
      "What people of the company say is turned into text on the company's own servers. No sound is kept.",
      "What you say as a guest is not written down.",
      "The text is deleted after 1 day.",
    ]);
    expect(m.minutesNotice({ retentionDays: 0 })).toEqual([
      "What people of the company say is turned into text on the company's own servers. No sound is kept.",
      "Everybody who takes part gets the minutes after the meeting.",
      "The text is kept until the host deletes it.",
    ]);
    expect(m.minutesNotice({ retentionDays: 0 }, true)).toHaveLength(2);
  });

  it("asks the server under the company and reads every answer as minutes", async () => {
    const calls: unknown[][] = [];
    const api = m.minutesApi("co/1", async (...args: unknown[]) => {
      calls.push(args);
      return calls.length === 1 ? minutesAnswer({ state: "listening", canControl: true }) : { state: "surprise" };
    });
    expect((await api.get("call_1")).state).toBe("listening");
    expect((await api.stop("call_1")).state).toBe("unavailable");
    await api.start("call_1");
    await api.retry("c 1");
    expect(calls).toEqual([
      ["/companies/co%2F1/calls/call_1/minutes"],
      ["/companies/co%2F1/calls/call_1/minutes/stop", "POST"],
      ["/companies/co%2F1/calls/call_1/minutes/start", "POST"],
      ["/companies/co%2F1/calls/c%201/minutes/retry", "POST"],
    ]);
  });
}
