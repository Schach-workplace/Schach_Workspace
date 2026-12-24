// U-FIN-04: search and filters give the same rows as the page of before, for each scope of money.
import { describe, expect, it } from "vitest";
import type { NativeExpense, WorkData } from "../shell/workspaceTypes";
import {
  changeFilters,
  expenseChoices,
  expenseRows,
  hiddenFilterCount,
  mayOpenFinance,
  noFilters,
  quickFilters,
  waitingForApproval,
  withScope,
  type ExpenseFilters,
} from "./useExpenseList";

const expense = (id: string, more: Partial<NativeExpense> = {}): NativeExpense => ({
  id, code: `EXP-${id}`, title: `Title ${id}`, description: "", status: "draft", version: 1, amountMinor: 100,
  currency: "INR", createdBy: "me", departmentId: "eng", categoryId: "k1", vendor: "Vendor", invoiceNumber: "",
  expenseDate: "2026-12-01", receiptExceptionReason: "", receipts: [], ...more,
});
const expenses = [
  expense("1", { status: "submitted", amountMinor: 1_250_000 }),
  expense("2", { status: "submitted", createdBy: "ravi", departmentId: "ops", projectId: "p1", amountMinor: 50 }),
  expense("3", { status: "approved", createdBy: "ravi", vendor: "Steel House", invoiceNumber: "SH-9" }),
  expense("4", { status: "paid", expenseDate: "2026-03-31", categoryId: "k2", description: "New GLOVES" }),
  expense("5", { status: "void", createdBy: "gone", departmentId: "ops", expenseDate: "2026-04-01" }),
];
const workOf = (role = "finance", financeScope: WorkData["financeScope"] = "company", more: object = {}) =>
  ({
    financeScope,
    me: { id: "me", role, departmentId: "eng" },
    company: { id: "c", timezone: "Asia/Kolkata", currency: "INR", fiscalYearStartMonth: 4 },
    people: [{ id: "me", name: "Ananya" }, { id: "ravi", name: "Ravi" }, { id: "new", name: "No expense yet" }],
    departments: [{ id: "eng", name: "Engineering" }, { id: "ops", name: "Operations" }],
    projects: [{ id: "p1", name: "Phoenix" }, { id: "p2", name: "No expense yet" }],
    expenseCategories: [{ id: "k1", name: "Material", active: true }, { id: "k2", name: "Safety", active: false }],
    budgets: [],
    expenses,
    ...more,
  }) as unknown as WorkData;
const ids = (work: WorkData, part: Partial<ExpenseFilters> = {}) =>
  expenseRows(work, "me", { ...noFilters, ...part }).map(({ id }) => id).join("");

describe("rows", () => {
  it("follow the scope of the person", () => {
    expect(ids(workOf())).toBe("12345");
    expect(ids(workOf("head", "department"))).toBe("134");
    expect(ids(workOf("head", "department"), { personal: true })).toBe("14");
    expect(ids(workOf("member", "personal"))).toBe("14");
  });

  it.each([
    [{ status: "submitted" }, "12"],
    [{ status: "approved" }, "3"],
    [{ personal: true }, "14"],
    [{ department: "ops" }, "25"],
    [{ category: "k2" }, "4"],
    [{ project: "p1" }, "2"],
    [{ creator: "ravi" }, "23"],
    [{ year: "2025" }, "4"], // 31 March is still the year before
    [{ year: "2026" }, "1235"],
    [{ year: "2026", status: "submitted", department: "ops" }, "2"],
    [{ search: "  title 1 " }, "1"],
    [{ search: "steel" }, "3"],
    [{ search: "sh-9" }, "3"],
    [{ search: "exp-5" }, "5"],
    [{ search: "gloves" }, "4"],
    [{ search: "nothing like this" }, ""],
  ])("%o gives %s", (part, expected) => {
    expect(ids(workOf(), part)).toBe(expected);
  });
});

describe("filters", () => {
  it("start with all people and departments when the view changes, and only then", () => {
    const old = { ...noFilters, department: "ops", creator: "ravi", status: "paid" };
    expect(changeFilters(old, { personal: true })).toEqual({ ...noFilters, personal: true, status: "paid" });
    expect(changeFilters(old, { year: "2026" })).toEqual({ ...old, year: "2026" });
    expect(changeFilters(old, { ...old, category: "k1" })).toEqual({ ...old, category: "k1" });
  });

  it("carry the right of a head into the shared file", () => {
    expect(withScope(noFilters, workOf("head", "department")).department).toBe("eng");
    expect(withScope({ ...noFilters, personal: true }, workOf("head", "department")).department).toBe("");
    expect(withScope(noFilters, workOf("member", "personal")).personal).toBe(true);
  });

  it("counts only what no quick filter shows", () => {
    const finance = quickFilters(workOf());
    expect(finance).toEqual({ toApprove: true, toPay: true, mine: true });
    expect(hiddenFilterCount({ ...noFilters, status: "approved", personal: true, search: "a" }, finance)).toBe(0);
    expect(hiddenFilterCount({ ...noFilters, status: "paid", year: "2026", project: "p1" }, finance)).toBe(3);
    const member = quickFilters(workOf("member", "personal"));
    expect(member).toEqual({ toApprove: false, toPay: false, mine: false });
    expect(hiddenFilterCount({ ...noFilters, status: "submitted" }, member)).toBe(1);
    expect(quickFilters(workOf("head", "department"))).toEqual({ toApprove: true, toPay: false, mine: true });
  });

  it("offers only projects and people that have an expense", () => {
    const now = new Date("2026-12-24T12:00:00Z");
    const all = expenseChoices(workOf(), false, now);
    expect(all.projects).toEqual([{ id: "p1", label: "Phoenix" }]);
    expect(all.people.map(({ id }) => id)).toEqual(["me", "ravi"]);
    expect(all.years.map(({ id }) => id)).toEqual(["2026", "2025"]);
    expect(all.categories).toHaveLength(2);
    expect(expenseChoices(workOf(), true, now).people).toEqual([]);
    expect(expenseChoices(workOf("head", "department"), false, now).departments).toEqual([]);
  });
});

describe("what waits for approval", () => {
  it("is added up exactly, in the view of the person", () => {
    expect(waitingForApproval(workOf(), "me", false)).toEqual({ count: 2, amount: "₹12,500.50" });
    expect(waitingForApproval(workOf(), "me", true)).toEqual({ count: 1, amount: "₹12,500.00" });
    const large = [1, 2].map((id) => expense(String(id), { status: "submitted", amountMinor: Number.MAX_SAFE_INTEGER }));
    // 2 x 9,007,199,254,740,991 has no exact number in JavaScript
    expect(waitingForApproval(workOf("finance", "company", { expenses: large }), "me", false).amount.replace(/\D/g, "")).toBe(
      "18014398509481982",
    );
  });

  it("does not add two currencies", () => {
    const two = [expense("1", { status: "submitted" }), expense("2", { status: "submitted", currency: "USD" })];
    expect(waitingForApproval(workOf("finance", "company", { expenses: two }), "me", false)).toEqual({ count: 2, amount: "" });
  });
});

it("is closed for a viewer and for a person without a scope", () => {
  expect(mayOpenFinance(workOf("viewer"))).toBe(false);
  expect(mayOpenFinance(workOf("member", "none"))).toBe(false);
  expect(mayOpenFinance(workOf("member", "personal"))).toBe(true);
});
