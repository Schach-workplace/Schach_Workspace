// U-FIN-03: the same decision as the server in all five cases: left, over, no budget, draft, closed.
import { describe, expect, it } from "vitest";
import type { NativeBudget, NativeExpense } from "../shell/workspaceTypes";
import { budgetEffect } from "./budgetEffect";

const budget = (more: Partial<NativeBudget> = {}): NativeBudget => ({
  id: "b", departmentId: "d", name: "Year", amountMinor: 100_000, currency: "INR", startDate: "2026-04-01",
  endDate: "2027-03-31", status: "active", notes: "", version: 1, ...more,
});
const expense = (id: string, amountMinor: number, more: Partial<NativeExpense> = {}): NativeExpense => ({
  id, title: id, description: "", status: "approved", version: 1, amountMinor, currency: "INR", createdBy: "u",
  departmentId: "d", vendor: "V", invoiceNumber: "", expenseDate: "2026-12-22", receiptExceptionReason: "",
  receipts: [], ...more,
});
const asked = expense("e", 30_000, { status: "submitted" });
const work = (more: object = {}) => ({
  financeScope: "company" as const, me: { departmentId: "x" }, budgets: [budget()], expenses: [asked], ...more,
});

describe("what is left in the budget", () => {
  it("counts approved and paid expenses, not those that wait", () => {
    const expenses = [
      asked,
      expense("a", 20_000),
      expense("p", 10_000, { status: "paid" }),
      expense("w", 50_000, { status: "submitted" }),
      expense("r", 50_000, { status: "rejected" }),
      expense("v", 50_000, { status: "void" }),
      expense("other-department", 50_000, { departmentId: "z" }),
      expense("year-before", 50_000, { expenseDate: "2026-03-31" }),
    ];
    expect(budgetEffect(asked, work({ expenses }))).toEqual({ kind: "left", minor: 40_000 });
  });

  it("allows the last paisa, and says how much is missing after it", () => {
    expect(budgetEffect(asked, work({ expenses: [expense("a", 70_000)] }))).toEqual({ kind: "left", minor: 0 });
    expect(budgetEffect(asked, work({ expenses: [expense("a", 70_001)] }))).toEqual({ kind: "over", minor: 1 });
  });

  it("does not count this expense twice when the list is newer", () => {
    expect(budgetEffect(asked, work({ expenses: [{ ...asked, status: "approved" }] }))).toEqual({
      kind: "left", minor: 70_000,
    });
  });

  it("knows a day without a budget, with the first and the last day inside", () => {
    expect(budgetEffect(asked, work({ budgets: [] }))).toEqual({ kind: "none" });
    expect(budgetEffect(asked, work({ budgets: [budget({ departmentId: "z" })] }))).toEqual({ kind: "none" });
    expect(budgetEffect(asked, work({ budgets: [budget({ endDate: "2026-12-21" })] }))).toEqual({ kind: "none" });
    for (const day of ["2026-04-01", "2027-03-31"])
      expect(budgetEffect({ ...asked, expenseDate: day }, work())).toMatchObject({ kind: "left" });
  });

  it.each(["draft", "closed"])("a %s budget is not open", (status) => {
    expect(budgetEffect(asked, work({ budgets: [budget({ status })] }))).toEqual({ kind: "notOpen" });
  });
});

describe("who can know it", () => {
  it("a head knows only the own department", () => {
    const head = { financeScope: "department" as const };
    expect(budgetEffect(asked, work({ ...head, me: { departmentId: "d" } }))).toMatchObject({ kind: "left" });
    // An own expense for another department: its budget is not on this phone, which is not "no budget"
    expect(budgetEffect(asked, work({ ...head, me: { departmentId: "x" }, budgets: [] }))).toBeNull();
  });

  it.each(["personal", "none", undefined])("nothing is said with the scope %s", (financeScope) => {
    expect(budgetEffect(asked, work({ financeScope }))).toBeNull();
  });

  it("nothing is said when the sum cannot be exact", () => {
    expect(budgetEffect(asked, work({ expenses: [expense("a", Number.MAX_SAFE_INTEGER + 1)] }))).toBeNull();
  });
});
