// Connect 2.0 T051: admin policy, retention and audit exports. The web and
// mobile suites run these cases against the same implementation.
import type { EffectiveRetention, RetentionEffect, RoomRetention } from "./policy";

type Policy = typeof import("./policy");

const retention = (messages: number, files = 90): EffectiveRetention => ({
  messages: { days: messages, source: "room" },
  files: { days: files, source: "company" },
  recordings: { days: 90, source: "deployment" },
});

export const roomRetention = (extra: Partial<RoomRetention> = {}): RoomRetention => ({
  conversationId: "r1",
  retention: retention(30),
  companyDefault: retention(365),
  overrides: { messageRetentionDays: 30, fileRetentionDays: null, recordingRetentionDays: null },
  version: 2,
  onHold: false,
  canEdit: true,
  limits: { messages: 3650, files: 3650, recordings: 90 },
  ...extra,
});

export const retentionEffect = (extra: Partial<RetentionEffect> = {}): RetentionEffect => ({
  impact: [
    { kind: "messages", label: "Messages", count: 1200, oldest: "2026-01-04" },
    { kind: "files", label: "Files", count: 0 },
  ],
  total: 1200,
  requiresConfirmation: true,
  confirmation: "seen",
  version: 2,
  ...extra,
});

export function registerPolicyCases(it: any, expect: any, policy: Policy) {
  it("says what applies and where it comes from", () => {
    expect(policy.ruleText({ days: 30, source: "room" })).toBe("30 days, set for this conversation");
    expect(policy.ruleText({ days: 1, source: "company" })).toBe("1 day, company policy");
    expect(policy.ruleText({ days: 3650, source: "deployment" })).toBe("3,650 days, workspace default");
    // A later server may name another source: the days still read right.
    expect(policy.ruleText({ days: 5, source: "space" as never })).toBe("5 days");
    expect(policy.ruleText({ days: 36500, source: "deployment" })).toBe("forever, workspace default");
  });

  it("tells members the real lifetime of files and an active hold", () => {
    // Files end with their message.
    expect(policy.retentionNotice(roomRetention())).toBe(
      "Messages here are deleted after 30 days, files after 30 days and recordings after 90 days.",
    );
    expect(policy.retentionNotice(roomRetention({ onHold: true }))).toContain("paused");
    // Kept forever is never said as a number of days.
    const kept = retention(36500, 36500);
    expect(policy.retentionNotice(roomRetention({ retention: kept }))).toBe(
      "Messages and files here are kept. Recordings are deleted after 90 days.",
    );
    expect(policy.retentionNotice(roomRetention({ retention: retention(36500, 30) }))).toBe(
      "Messages here are kept. Files are deleted after 30 days and recordings after 90 days.",
    );
  });

  it("reads days strictly and keeps empty as the default", () => {
    expect(policy.parseDays(" 30 ", 3650)).toEqual({ value: 30, error: "" });
    expect(policy.parseDays("", 3650)).toEqual({ value: null, error: "" });
    for (const bad of ["0", "-1", "1.5", "91", "1e1", "ten"])
      expect(policy.parseDays(bad, 90).error).toContain("from 1 to 90");
  });

  it("sends only the values that changed, including back to the default", () => {
    const before = { messageRetentionDays: 30, fileRetentionDays: null, recordingRetentionDays: 20 };
    expect(policy.changedRetention(before, { ...before })).toEqual({});
    expect(
      policy.changedRetention(before, { ...before, messageRetentionDays: null, fileRetentionDays: 7 }),
    ).toEqual({ messageRetentionDays: null, fileRetentionDays: 7 });
  });

  it("spells out what a change deletes and what stays", () => {
    const text = policy.effectText(retentionEffect());
    expect(text).toContain("1,200 messages (oldest 2026-01-04)");
    expect(text).not.toContain("files");
    expect(text).toContain("cannot be undone");
    expect(text).toContain("Tasks, expenses and requests");
    expect(policy.effectText(retentionEffect({ impact: [], total: 0 }))).toContain("Nothing is old enough");
  });

  it("never offers an editor role above the person's own", () => {
    expect(policy.editorChoices("admin", "admin")).toEqual(["admin"]);
    expect(policy.editorChoices("ceo", "admin")).toEqual(["admin", "ceo"]);
    expect(policy.editorChoices("founder", "ceo")).toEqual(["admin", "ceo", "founder"]);
    expect(policy.editorChoices("admin", "ceo")).toEqual([]);
    expect(policy.editorChoices("member", "admin")).toEqual([]);
  });

  it("names the holds that still protect content when one is released", () => {
    const other = (extra: object) => ({
      id: "h2",
      scope: "company" as const,
      kind: "",
      label: "Everything",
      reason: "",
      placedBy: "ben",
      placedAt: "2026-12-17T10:00:00Z",
      ...extra,
    });
    expect(policy.releaseText(retentionEffect())).toBe(policy.effectText(retentionEffect()));
    const text = policy.releaseText(
      retentionEffect({
        impact: [],
        total: 0,
        stillHeld: 3,
        stillHeldBy: [other({}), other({ id: "h3", scope: "room", hidden: true, label: "Messages" })],
      }),
    );
    expect(text).toContain("Everything in the whole company, Messages in a private conversation you are not in");
    expect(text).toContain("still keep 3 expired items");
  });

  it("takes new numbers only from a refused retention change", () => {
    const effect = retentionEffect();
    expect(policy.refusedEffect("retention_confirmation_required", effect)).toBe(effect);
    expect(policy.refusedEffect("version_conflict", effect)).toBeNull();
    expect(policy.refusedEffect("retention_confirmation_required", undefined)).toBeNull();
  });

  it("explains policy errors and leaves unknown codes to the server", () => {
    expect(policy.policyErrorText("self_approval_denied")).toContain("Another administrator");
    expect(policy.policyErrorText("something_new")).toBeUndefined();
    expect(policy.policyErrorText(undefined)).toBeUndefined();
  });
}
