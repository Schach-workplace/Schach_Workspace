// U-FIN-07: the form asks for a reason exactly when the server needs it, and knows the other rules of the server
// (backend/platform/finance.go, saveBudget and saveExpenseCategory).
import { describe, expect, it, vi } from "vitest";
import type { NativeBudget } from "../../shell/workspaceTypes";
import {
  budgetDraftOf,
  budgetFields,
  budgetNote,
  budgetProblems,
  budgetSavedTitle,
  budgetStatuses,
  categoryDraftOf,
  categoryFields,
  categoryProblem,
  lostResult,
  needsReason,
  saveAnswer,
  type BudgetDraft,
} from "./useBudgets";

vi.mock("../../../client", () => ({ client: {} }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => ({}) }));

const budget = (status: string, change: Partial<NativeBudget> = {}): NativeBudget => ({
  id: "b1",
  departmentId: "d1",
  name: "Site 2026",
  amountMinor: 1_000_050,
  currency: "INR",
  startDate: "2026-04-01",
  endDate: "2027-03-31",
  status,
  notes: "",
  version: 3,
  ...change,
});
const departments = [{ id: "d1" }, { id: "d2" }];
const wrong = (draft: BudgetDraft, before?: NativeBudget) =>
  budgetProblems(draft, { budget: before, departments, fiscalMonth: 4 }).map(({ field }) => field);
const fresh = (change: Partial<BudgetDraft> = {}): BudgetDraft => ({
  ...budgetDraftOf(undefined, "d1"),
  name: "Site 2026",
  startDate: "2026-04-01",
  endDate: "2027-03-31",
  amount: "10000.50",
  ...change,
});
const refusal = (status: number, message = "") => Object.assign(new Error(message), { status });

describe("the reason", () => {
  it.each([
    ["the amount of an active budget", "active", { amount: "9000" }, true],
    ["closing", "active", { status: "closed" }, true],
    ["opening again", "closed", { status: "active" }, true],
    ["the amount of a closed budget", "closed", { amount: "0" }, true],
    ["only the name of an active budget", "active", { name: "Other" }, false],
    ["the same amount, written in another way", "active", { amount: "10000.5" }, false],
    ["starting a draft", "draft", { status: "active" }, false],
    ["the amount of a draft", "draft", { amount: "1" }, false],
  ])("%s", (_what, status, change, needed) => {
    const before = budget(status);
    const draft = { ...budgetDraftOf(before), ...change };
    expect(needsReason(draft, before)).toBe(needed);
    expect(wrong(draft, before)).toEqual(needed ? ["reason"] : []);
    expect(wrong({ ...draft, reason: "eleven char" }, before)).toEqual(status === "draft" ? [] : ["reason"]);
    expect(wrong({ ...draft, reason: "  twelve chars  " }, before)).toEqual([]);
  });

  it("goes to the server only for a budget that has started", () => {
    const reason = " The plan has changed ";
    expect(budgetFields({ ...budgetDraftOf(budget("active")), reason }, budget("active"))).toMatchObject({
      reason: "The plan has changed",
      version: 3,
      amountMinor: 1_000_050,
    });
    expect(budgetFields({ ...budgetDraftOf(budget("draft")), reason }, budget("draft"))).not.toHaveProperty("reason");
    expect(budgetFields(fresh(), undefined)).not.toHaveProperty("version");
  });
});

describe("a budget", () => {
  it("names what is missing, in the order of the page", () => {
    const problems = budgetProblems(budgetDraftOf(undefined), { departments });
    expect(problems.map(({ field }) => field)).toEqual(["name", "departmentId", "startDate", "endDate", "amount"]);
    expect(budgetNote(problems)).toBe("Name is missing");
    expect(budgetNote([])).toBe("Ready to save");
  });

  it("stays in one financial year of the company", () => {
    const draft = fresh({ startDate: "2026-12-01", endDate: "2027-04-01" });
    const [problem] = budgetProblems(draft, { departments, fiscalMonth: 4 });
    expect(problem).toMatchObject({ field: "endDate", missing: false });
    expect(problem.text).toContain("31 Mar 2027");
    expect(budgetProblems(draft, { departments, fiscalMonth: 6 })).toEqual([]);
    expect(wrong(fresh({ startDate: "2026-12-02", endDate: "2026-12-01" }))).toEqual(["endDate"]);
  });

  it("takes an amount of 0, and no amount above the limit", () => {
    expect(wrong(fresh({ amount: "0" }))).toEqual([]);
    expect(wrong(fresh({ amount: "10000000000" }))).toEqual([]);
    expect(wrong(fresh({ amount: "10000000000.01" }))).toEqual(["amount"]);
  });

  it("has only the statuses that the server allows", () => {
    expect(budgetStatuses(undefined)).toEqual(["draft", "active"]);
    expect(budgetStatuses(budget("draft"))).toEqual(["draft", "active"]);
    expect(budgetStatuses(budget("active"))).toEqual(["active", "closed"]);
    expect(budgetStatuses(budget("closed"))).toEqual(["active", "closed"]);
  });

  it("says what happened", () => {
    expect(budgetSavedTitle("active", undefined)).toBe("Budget saved");
    expect(budgetSavedTitle("active", budget("draft"))).toBe("Budget started");
    expect(budgetSavedTitle("closed", budget("active"))).toBe("Budget closed");
    expect(budgetSavedTitle("active", budget("closed"))).toBe("Budget opened again");
  });
});

it("a category needs a name of at most 120 letters", () => {
  const draft = categoryDraftOf(undefined);
  expect(draft).toEqual({ name: "", color: "#64748B", active: true, receiptRequired: true }); // check-ui-ok: a colour of the test, not of a screen
  expect(categoryProblem(draft)).toMatchObject({ field: "name", missing: true });
  expect(categoryProblem({ ...draft, name: "x".repeat(121) })).toMatchObject({ missing: false });
  expect(categoryProblem({ ...draft, name: "Travel" })).toBeNull();
  expect(categoryFields({ ...draft, name: " Travel " }, { id: "k", name: "Trip", active: true, version: 2 })).toEqual({
    name: "Travel",
    color: "#64748B", // check-ui-ok: a colour of the test, not of a screen
    active: true,
    receiptRequired: true,
    version: 2,
  });
});

describe("answers of the server", () => {
  it("puts a refusal in simple words at its field", () => {
    expect(
      saveAnswer(refusal(400, "This department already has an overlapping budget period. Draft and closed budgets ...")),
    ).toMatchObject({ kind: "refused", field: "startDate", text: expect.stringContaining("already has a budget") });
    expect(
      saveAnswer(refusal(400, "That expense category already exists, including archived categories.")),
    ).toMatchObject({ kind: "refused", field: "name" });
    expect(saveAnswer(refusal(409, "This financial record changed"))).toEqual({ kind: "changed" });
  });

  it("calls no answer lost, and never a refusal", () => {
    for (const error of [refusal(0), refusal(503), new Error("Network")])
      expect(saveAnswer(error)).toEqual({ kind: "lost" });
  });

  it("finds out what became of a lost answer", () => {
    const fields = budgetFields(fresh(), undefined);
    expect(lostResult([], undefined, fields)).toBe("notSaved");
    expect(lostResult([budget("active")], undefined, fields)).toBe("saved");

    const before = budget("active");
    const change = budgetFields({ ...budgetDraftOf(before), name: "New name" }, before);
    expect(lostResult([before], before, change)).toBe("notSaved");
    expect(lostResult([budget("active", { name: "New name", version: 4 })], before, change)).toBe("saved");
    expect(lostResult([budget("active", { name: "Other", version: 4 })], before, change)).toBe("changed");
    expect(lostResult([], before, change)).toBe("changed");
  });
});
