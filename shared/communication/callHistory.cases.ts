// Shared by the web and native suites so both clients label a call-history row
// identically (T008.03, C03 history parity).
export function registerCallHistoryCases(
  it: any,
  expect: any,
  implementation: typeof import("./callHistory"),
) {
  const { callHistoryStatus, callKindLabel } = implementation;
  const base = { state: "active", createdBy: "alice" };
  it.each([
    ["missed, seen by the callee", { state: "missed", answered: false }, "bob", "Missed"],
    ["missed, seen by the caller", { state: "missed", answered: false }, "alice", "No answer"],
    ["ended unanswered, seen by the caller", { state: "ended", answered: false }, "alice", "No answer"],
    ["ended after an answered call", { state: "ended", answered: true }, "bob", "Completed"],
    ["ended after an answered call, seen by the caller", { state: "ended", answered: true }, "alice", "Completed"],
    ["still active", { state: "active", answered: false }, "bob", "In progress"],
    ["declined", { state: "ended", declined: true }, "bob", "Declined"],
    ["declined, seen by the caller", { state: "ended", declined: true }, "alice", "Declined"],
    ["server state declined without the flag", { state: "declined", declined: false }, "bob", "Declined"],
    ["server state declined, seen by the caller", { state: "declined" }, "alice", "Declined"],
  ])("labels a %s call", (_name: string, row: object, user: string, status: string) => {
    expect(callHistoryStatus({ ...base, ...row }, user)).toBe(status);
  });
  it("names call kinds the same way on every client", () => {
    expect(callKindLabel("video")).toBe("Video call");
    expect(callKindLabel("audio")).toBe("Voice call");
  });
}
