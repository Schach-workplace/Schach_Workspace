// @vitest-environment happy-dom
// U-COMP-01: values out of range are stopped, nothing is saved without the check of the server, the rules are loaded again
// after a conflict, and a hold needs a reason.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatRules, type ChatRules } from "./useChatRules";

const env = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../../../client", () => ({ client: { generation: 1, request: env.request } }));

const PATH = "/companies/c/connect/v2/policy";
const hold = { id: "h", scope: "company", kind: "", label: "Everything", reason: "Audit", placedBy: "u", placedAt: "2026-12-01T00:00:00Z" };
const rule = (days: number) => ({ days, source: "company" });
const policyOf = (version: number): any => ({
  version, role: "founder", retention: { messages: rule(365), files: rule(365), recordings: rule(90) },
  overrides: { messageRetentionDays: 365, fileRetentionDays: null, recordingRetentionDays: 90 },
  defaults: { messages: 730, files: 365, recordings: 90 }, limits: { messages: 3650, files: 3650, recordings: 365 },
  guests: { allowed: true, linkMaxMinutes: null, linkMaxUses: null }, holds: [hold], kinds: [], rooms: [],
});
const effect = { impact: [{ kind: "messages", label: "Messages", count: 12 }], total: 12, requiresConfirmation: true, confirmation: "signed" };
const refusal = (status: number, code: string) => Object.assign(new Error("No"), { status, code });

let root: Root;
let rules: ChatRules;
let version: number;
function Harness({ allowed }: { allowed: boolean }) {
  const now = useChatRules("c", allowed, true);
  useLayoutEffect(() => {
    rules = now;
  });
  return null;
}
// What act() gives back has a then() without an answer, so it is awaited here and not chained
const run = async <T,>(step: () => T | Promise<T>): Promise<T> => {
  let answer!: T;
  await act(async () => {
    answer = await step();
  });
  return answer;
};
const show = (allowed = true) => run(() => root.render(createElement(Harness, { allowed })));
const writes = () => env.request.mock.calls.filter(([, method]) => method);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  version = 4;
  env.request.mockReset().mockImplementation(async (path: string, method?: string) => {
    if (!method || method === "PATCH") return policyOf(version);
    return path.endsWith("/preview") ? effect : {};
  });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
});

describe("how long content stays", () => {
  it.each(["0", "-1", "2.5", "many", "3651"])("stops %j before anything is sent", async (days) => {
    await show();
    await run(() => rules.checkDays("messages", days));
    expect(rules.error).toBe("Write a whole number from 1 to 3,650, or leave it empty.");
    expect(writes()).toEqual([]);
  });

  it("saves nothing without the numbers of the server, and only the days that were checked", async () => {
    await show();
    expect(await run(() => rules.saveDays("messages", "30"))).toBe(false);
    await run(() => rules.checkDays("messages", "30"));
    expect(writes()).toEqual([[`${PATH}/preview`, "POST", { messageRetentionDays: 30 }]]);
    expect(rules.checked).toMatchObject({ deletes: true, words: expect.stringContaining("12 messages") });
    expect(await run(() => rules.saveDays("messages", "20"))).toBe(false);
    version = 5;
    expect(await run(() => rules.saveDays("messages", "30"))).toBe(true);
    expect(writes()[1]).toEqual([PATH, "PATCH", { messageRetentionDays: 30, expectedVersion: 4, confirmation: "signed" }]);
    expect(rules.policy?.version).toBe(5);
    expect(rules.checked).toBeNull();
  });

  it("does not take an answer without real numbers for a check", async () => {
    await show();
    env.request.mockResolvedValueOnce({ impact: [], total: -1, confirmation: "signed" });
    await run(() => rules.checkDays("messages", "30"));
    expect(rules.checked).toBeNull();
    expect(rules.error).not.toBe("");
  });

  it("needs a new check when the numbers have changed", async () => {
    await show();
    await run(() => rules.checkDays("messages", "30"));
    env.request.mockRejectedValueOnce(refusal(409, "retention_confirmation_required"));
    expect(await run(() => rules.saveDays("messages", "30"))).toBe(false);
    expect(rules.error).toBe("The numbers have changed. Check again before you save.");
    expect(rules.checked).toBeNull();
    expect(rules.stale).toBe(false);
  });
});

describe("a conflict and a lost answer", () => {
  it("loads the rules again, then saves on the new version", async () => {
    await show();
    env.request.mockRejectedValueOnce(refusal(409, "version_conflict"));
    expect(await run(() => rules.save({ guestsAllowed: false }))).toBe(false);
    expect(rules.error).toBe("Somebody changed the rules. Load them again.");
    expect(rules.stale).toBe(true);
    expect(rules.policy?.version).toBe(4);
    version = 9;
    await run(() => rules.reload());
    expect(rules.stale).toBe(false);
    expect(rules.error).toBe("");
    await run(() => rules.save({ guestsAllowed: false }));
    expect(writes().at(-1)).toEqual([PATH, "PATCH", { expectedVersion: 9, guestsAllowed: false }]);
  });

  it("does not guess after a lost answer", async () => {
    await show();
    env.request.mockRejectedValueOnce(refusal(0, "network"));
    await run(() => rules.save({ guestLinkMaxMinutes: 1440 }));
    expect(rules.stale).toBe(true);
    expect(rules.error).toContain("Load the rules again");
  });
});

describe("holds", () => {
  it("needs a reason, and sends the files only with messages", async () => {
    await show();
    expect(await run(() => rules.placeHold({ kind: "", reason: "  ", includeFiles: true }))).toBe(false);
    expect(await run(() => rules.placeHold({ kind: "", reason: "x".repeat(501), includeFiles: true }))).toBe(false);
    expect(writes()).toEqual([]);
    await run(() => rules.placeHold({ kind: "", reason: " Audit 2026 ", includeFiles: true }));
    await run(() => rules.placeHold({ kind: "messages", reason: "Audit 2026", includeFiles: false }));
    expect(writes()).toEqual([
      [`${PATH}/holds`, "POST", { kind: "", reason: "Audit 2026" }],
      [`${PATH}/holds`, "POST", { kind: "messages", reason: "Audit 2026", includeFiles: false }],
    ]);
  });

  it("ends a hold only after the check", async () => {
    await show();
    expect(await run(() => rules.endHold(hold as any))).toBe(false);
    await run(() => rules.checkHold(hold as any));
    expect(await run(() => rules.endHold(hold as any))).toBe(true);
    expect(writes()).toEqual([
      [`${PATH}/holds/h/release/preview`, "POST", {}],
      [`${PATH}/holds/h/release`, "POST", { confirmation: "signed" }],
    ]);
  });
});

describe("the access", () => {
  it("asks nothing for a person who does not lead the company", async () => {
    await show(false);
    expect(env.request).not.toHaveBeenCalled();
    expect(rules).toMatchObject({ policy: null, state: "denied" });
  });

  it("drops the rules when the server refuses them", async () => {
    await show();
    env.request.mockRejectedValueOnce(refusal(403, "forbidden"));
    await run(() => rules.reload());
    expect(rules).toMatchObject({ policy: null, state: "denied" });
  });
});
