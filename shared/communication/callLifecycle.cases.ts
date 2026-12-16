// Shared by the web and native suites (T028): both clients read call phases
// and sequence participant reports the same way.
export function registerCallLifecycleCases(
  it: any,
  expect: any,
  implementation: typeof import("./callLifecycle"),
) {
  const { callPhase, createCallReporter, isTerminalCallPhase } = implementation;

  it.each([
    ["a canonical phase", { state: "active", phase: "reconnecting" }, "reconnecting"],
    ["a legacy ringing call", { state: "active" }, "ringing"],
    ["a legacy answered call", { state: "active", answeredAt: "2026-12-16T10:00:00Z" }, "connecting"],
    ["a legacy missed call", { state: "missed" }, "missed"],
    ["a legacy ended call", { state: "ended" }, "ended"],
  ])("derives the phase of %s", (_name: string, row: { state: string }, phase: string) => {
    expect(callPhase(row)).toBe(phase);
  });

  it("knows which phases are terminal", () => {
    for (const phase of ["ended", "missed", "cancelled", "declined", "failed"]) expect(isTerminalCallPhase(phase)).toBe(true);
    for (const phase of ["ringing", "connecting", "active", "reconnecting", undefined]) expect(isTerminalCallPhase(phase)).toBe(false);
  });

  it("sends reports in order with increasing sequence numbers and no duplicates", async () => {
    const sent: { seq: number; event: string; reason: string; reservationId: string }[] = [];
    const reporter = createCallReporter({ deviceId: "dev", reservationId: "rsv" }, async (body) => {
      sent.push(body);
    });
    void reporter.report("media_active");
    void reporter.report("media_active");
    void reporter.report("first_audio");
    void reporter.report("first_audio");
    void reporter.report("reconnecting", "network_lost");
    void reporter.report("media_active");
    void reporter.report("left", "user_left");
    await reporter.report("media_active");
    expect(sent.map((b) => `${b.seq}:${b.event}:${b.reason}`)).toEqual([
      "1:media_active:",
      "2:first_audio:",
      "3:reconnecting:network_lost",
      "4:media_active:",
      "5:left:user_left",
    ]);
    expect(sent.every((b) => b.reservationId === "rsv")).toBe(true);
    expect(reporter.closed).toBe(true);
  });

  it("stops after the server says the device lost the call", async () => {
    let calls = 0;
    const reporter = createCallReporter(
      { deviceId: "dev", reservationId: "rsv" },
      async () => {
        calls++;
        throw new Error("answered_elsewhere");
      },
      (error: unknown) => (error as Error).message === "answered_elsewhere",
    );
    await reporter.report("media_active");
    await reporter.report("first_video");
    expect(calls).toBe(1);
    expect(reporter.closed).toBe(true);
  });

  it("sends nothing after stop", async () => {
    let calls = 0;
    const reporter = createCallReporter({ deviceId: "dev", reservationId: "rsv" }, async () => {
      calls++;
    });
    reporter.stop();
    await reporter.report("left", "user_left");
    expect(calls).toBe(0);
  });

  it("keeps reporting after a transient failure", async () => {
    let calls = 0;
    const reporter = createCallReporter({ deviceId: "dev", reservationId: "rsv" }, async () => {
      calls++;
      if (calls === 1) throw new Error("offline");
    });
    await reporter.report("media_active");
    await reporter.report("first_audio");
    expect(calls).toBe(2);
    expect(reporter.closed).toBe(false);
  });
}
