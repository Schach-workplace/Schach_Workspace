// @vitest-environment happy-dom
// U-KPI-04: one result only: version, retry with the same key, conflict, and a proof that is lost is named.
// The cases come from GoalEvidenceRecovery.test.tsx and PlanningGoals.test.tsx.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { beginAttempt, clearAllBusinessAttempts, readAttempt } from "../../businessAttempts";
import { clearAllDrafts } from "../../conversationDrafts";
import { NativeApiError } from "../../client";
import {
  measuredAt,
  numberOf,
  proofKey,
  proofPath,
  resultForm,
  useUpdateResult,
  type UpdateResultInput,
} from "./useUpdateResult";

const env = vi.hoisted(() => ({ w: {} as any, request: vi.fn(), typed: false, letGo: vi.fn() }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://owned.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    env.typed = typed;
    return env.letGo;
  },
}));

const actor = { memberAccessEpoch: 4, role: "founder", departmentId: "", managerId: "" };
const goal: any = { id: "quality", version: 7, current: 4.8, baseline: 8, target: 3, unit: "%", currentMeasurementId: "m2" };
const scope = { serverOrigin: "https://owned.test", companyId: "co", userId: "actor", formId: resultForm("quality") };
const proofs = ["first", "second source"].map((sourceId) => ({
  kind: "message" as const, sourceId, parentId: "private", revision: 1, contentHash: `hash of ${sourceId}`,
}));

let root: Root;
let form: ReturnType<typeof useUpdateResult>;
let input: UpdateResultInput;
const onSaved = vi.fn();
const onReload = vi.fn();
function Harness(props: UpdateResultInput) {
  const now = useUpdateResult(props);
  useLayoutEffect(() => {
    form = now;
  });
  return null;
}
const run = (step: () => unknown = () => {}) =>
  act(async () => {
    await step();
  });
const show = (patch: Partial<UpdateResultInput> = {}) => {
  input = { ...input, ...patch };
  return run(() => root.render(createElement(Harness, input)));
};
const fill = async (value = "4.2", reason = "Two panel types were corrected") => {
  await run(() => form.setValue(value));
  await run(() => form.setReason(reason));
};
const sent = () => env.request.mock.calls.filter(([, method]) => method === "POST").map(([, , body]) => body);

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:20Z"), toFake: ["Date"] });
  clearAllBusinessAttempts();
  clearAllDrafts();
  vi.clearAllMocks();
  env.request.mockReset();
  env.request.mockResolvedValue({ id: "quality" });
  env.w = {
    company: "co", session: { user: { id: "actor" } }, foreground: true,
    work: { me: actor, company: { timezone: "Asia/Kolkata" } }, refresh: vi.fn(async () => {}),
  };
  root = createRoot(document.createElement("div"));
  input = {
    goal, zone: "Asia/Kolkata", newest: "2026-12-22T10:00:00Z", ready: true, offline: false, open: true, onSaved, onReload,
  };
  await show();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

describe("the rules of the fields", () => {
  it.each([
    ["4.2", 4.2], [" 0 ", 0], ["-3", -3], ["1,200", 1200], ["12,00,000.5", 1200000.5], [".5", 0.5],
    ["", null], ["abc", null], ["4,2", null], ["4 2", null], ["0x10", null], ["Infinity", null],
  ])("reads %j as a number", (text, value) => {
    expect(numberOf(text)).toBe(value);
  });

  it("takes only a moment between the newest result and now", () => {
    const now = Date.parse("2026-12-24T12:00:20Z"); // 5:30 pm in India
    const at = (date: string, time: string, newest?: string) => measuredAt({ date, time, instant: "" }, "Asia/Kolkata", now, newest);
    expect(at("2026-12-24", "17:30")).toEqual({ at: "2026-12-24T12:00:00.000Z" });
    expect(at("2026-12-24", "17:31")).toHaveProperty("problem", "This time is in the future. Choose an earlier one.");
    expect(at("2026-12-24", "")).toHaveProperty("problem", "Choose a time.");
    expect(at("2026-12-20", "09:00", "2026-12-22T10:00:00Z")).toHaveProperty(
      "problem", "There is a newer result already. Choose a later time, or correct the old result.",
    );
    // A second result in the same minute
    expect(at("2026-12-24", "17:30", "2026-12-24T12:00:10Z")).toEqual({ at: "2026-12-24T12:00:20.000Z" });
  });

  it("asks which one, when a clock time comes twice", () => {
    const now = Date.parse("2026-12-24T12:00:00Z");
    const twice = measuredAt({ date: "2026-11-01", time: "01:30", instant: "" }, "America/New_York", now);
    expect(twice).toMatchObject({ choices: ["2026-11-01T05:30:00.000Z", "2026-11-01T06:30:00.000Z"] });
    expect(measuredAt({ date: "2026-11-01", time: "01:30", instant: "2026-11-01T06:30:00.000Z" }, "America/New_York", now))
      .toEqual({ at: "2026-11-01T06:30:00.000Z" });
    expect(measuredAt({ date: "2026-03-08", time: "02:30", instant: "" }, "America/New_York", now)).toHaveProperty("problem");
  });
});

describe("saving", () => {
  it("sends nothing while a field is missing or wrong", async () => {
    await run(() => form.save());
    expect(form.problems).toMatchObject({ value: "Write the new result.", reason: "Write why it changed." });
    await fill("abc", "x".repeat(4001));
    expect(form.problems.value).toBeUndefined();
    await run(() => form.save());
    expect(form.problems).toMatchObject({
      value: "Write only a number, for example 4.2.", reason: "Write 4,000 characters or less.",
    });
    expect(sent()).toEqual([]);
  });

  it("sends the version, the moment and an exact zero, then forgets the typed words", async () => {
    expect(env.typed).toBe(false);
    await fill("0", "  Nothing had to be done again ");
    // The page asks before it closes, until the words are sent
    expect(env.typed).toBe(true);
    expect(env.letGo).not.toHaveBeenCalled();
    await run(() => form.save());
    expect(env.letGo).toHaveBeenCalled();
    expect(env.typed).toBe(false);
    expect(sent()).toEqual([
      {
        expectedVersion: 7, value: 0, effectiveAt: "2026-12-24T12:00:00.000Z", reason: "Nothing had to be done again",
        evidence: [], retryKey: expect.any(String),
      },
    ]);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(form.draft).toMatchObject({ value: "", reason: "", authored: false });
    expect(form.note).toBeNull();
  });

  it("keeps everything without internet, and sends it once later", async () => {
    await fill();
    await show({ offline: true });
    await run(() => form.save());
    expect(sent()).toEqual([]);
    expect(form.note?.text).toBe("No internet. Nothing was saved. What you wrote stays here.");
    expect(form.draft).toMatchObject({ value: "4.2", reason: "Two panel types were corrected" });
    await show({ offline: false });
    await run(() => form.save());
    expect(sent()).toHaveLength(1);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("repeats a lost answer with the same key and the same values, also after the page was closed", async () => {
    env.request.mockRejectedValueOnce(new NativeApiError(0, "network", "No answer"));
    await fill();
    await run(() => form.save());
    expect(form.unsure).toBe(true);
    expect(form.note?.text).toContain("We do not know yet if it was saved.");
    await run(() => form.setValue("9")); // locked: the values must stay the same
    clearAllDrafts();
    await run(() => root.render(null));
    vi.setSystemTime(new Date("2026-12-24T13:00:00Z"));
    await show({ goal: { ...goal, version: 8 } });
    expect(form.draft).toMatchObject({ value: "4.2", reason: "Two panel types were corrected", expectedVersion: 7 });
    await run(() => form.save());
    expect(sent()).toHaveLength(2);
    expect(sent()[1]).toEqual(sent()[0]);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("lets the person change a lost answer, without a second result", async () => {
    env.request.mockRejectedValueOnce(new NativeApiError(0, "network", "No answer"));
    await fill();
    await run(() => form.save());
    await run(() => form.stopAsking());
    expect(form.unsure).toBe(false);
    expect(onReload).toHaveBeenCalled();
    expect(form.draft).toMatchObject({ value: "4.2", expectedVersion: 7 });
    // The old version stays: when the first one was saved, the server refuses this one
    await run(() => form.save());
    expect(sent()[1]).toMatchObject({ expectedVersion: 7 });
  });

  it("keeps the typed words in a conflict, and sends them with the new version only after a look", async () => {
    env.request.mockRejectedValueOnce(new NativeApiError(409, "version_conflict", "Changed"));
    await fill();
    await run(() => form.save());
    expect(form).toMatchObject({ conflict: true, note: { text: "Someone changed this goal. Load it again." } });
    expect(form.draft).toMatchObject({ value: "4.2", reason: "Two panel types were corrected" });
    expect(onReload).toHaveBeenCalledTimes(1);
    await show({ ready: false });
    await run(() => form.save()); // the new goal is not here yet
    expect(form.conflict).toBe(true);
    await show({ ready: true, goal: { ...goal, version: 9 } });
    await run(() => form.save());
    expect(form.conflict).toBe(false);
    expect(sent()).toHaveLength(1);
    await run(() => form.save());
    expect(sent()[1]).toMatchObject({ expectedVersion: 9, value: 4.2 });
    expect(sent()[1].retryKey).not.toBe(sent()[0].retryKey);
  });

  it("says it at the field when the server refuses the moment, and lets the person change it", async () => {
    env.request.mockRejectedValueOnce(new NativeApiError(422, "validation", "Observation cannot be in the future."));
    await fill();
    await run(() => form.save());
    expect(form.problems.when).toBe("This time is in the future. Choose an earlier one.");
    expect(form.locked).toBe(false);
    expect(form.draft.value).toBe("4.2");
  });

  it("corrects an old result with its exact moment, and stops when somebody else did it", async () => {
    const correction: any = { id: "m1", value: 5.1, unit: "%", effectiveAt: "2026-12-01T10:00:00.123456Z" };
    await show({ correction });
    expect(form.draft.value).toBe("5.1");
    env.request.mockRejectedValueOnce(new NativeApiError(409, "version_conflict", "Changed"));
    await run(() => form.setReason("One panel was missing"));
    await run(() => form.save());
    expect(sent()[0]).toMatchObject({ correctsId: "m1", effectiveAt: "2026-12-01T10:00:00.123456Z", value: 5.1 });
    await show({ alreadyCorrected: true });
    await run(() => form.save());
    expect(form.note?.text).toContain("Somebody corrected this result already.");
    expect(sent()).toHaveLength(1);
  });

  it("keeps the typed words when the goal is not fresh or the page closes", async () => {
    await fill();
    await show({ ready: false });
    await run(() => form.save());
    expect(sent()).toEqual([]);
    await run(() => root.render(null));
    await show({ ready: true, goal: { ...goal, version: 9, current: 1 } });
    expect(form.draft).toMatchObject({ value: "4.2", reason: "Two panel types were corrected", expectedVersion: 7 });
  });
});

describe("proof", () => {
  const add = async () => {
    for (const one of proofs) await run(() => form.addProof(one));
    await run(() => form.addProof(proofs[0])); // twice is once
  };
  const check = (state: "ready" | "changed" | "checking") =>
    run(() => proofs.forEach((one) => form.proofChecked(proofKey(one), state)));

  it("waits until every proof was read again", async () => {
    await fill();
    await add();
    await run(() => form.proofChecked(proofKey(proofs[0]), "ready"));
    await run(() => form.save());
    expect(sent()).toEqual([]);
    expect(form.note?.text).toBe("We are still checking the proof. Try again in a moment.");
    await check("changed");
    await run(() => form.save());
    expect(sent()).toEqual([]);
    await check("ready");
    await run(() => form.save());
    expect(sent()[0].evidence).toEqual(proofs);
  });

  it("names a proof that is not available any more, and keeps everything else", async () => {
    await fill();
    await add();
    await run(() => form.proofGone(proofs[1]));
    expect(form.note?.text).toBe("A message is not available any more. We took it out of the proof.");
    expect(form.draft).toMatchObject({ value: "4.2", reason: "Two panel types were corrected", evidence: [proofs[0]] });
  });

  it("ignores a late answer after a proof was lost", async () => {
    let answer!: (value: unknown) => void;
    env.request.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await fill();
    await add();
    await check("ready");
    await run(() => void form.save());
    expect(readAttempt(scope)?.target?.sources).toContain(proofPath("quality", proofs[1]));
    await run(() => form.proofGone(proofs[1]));
    expect(readAttempt(scope)).toBeUndefined();
    beginAttempt(scope, { value: 3 }, "new-key", { canonical: true, path: "/goals/quality/measurements", method: "POST" }, actor);
    await run(() => answer({ id: "quality" }));
    expect(readAttempt(scope)?.retryKey).toBe("new-key");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("takes changed proof out after a conflict", async () => {
    env.request.mockRejectedValueOnce(new NativeApiError(409, "version_conflict", "Changed"));
    await fill();
    await add();
    await check("ready");
    await run(() => form.save());
    expect(form.proofRound).toBe(1);
    await run(() => form.proofChecked(proofKey(proofs[1]), "changed"));
    await run(() => form.save());
    expect(form.draft.evidence).toEqual([proofs[0]]);
    expect(form.note?.text).toContain("Some proof has changed, so we took it out.");
  });
});
