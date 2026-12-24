// M5-T05.1 (G-FIN-A03): what is left in the budget of the department after this expense. The same decision as the
// server makes at the approval (expenseBudgetOverrideNeeded in backend/platform/expenses.go), from the lists that the
// phone already has. The server still decides: this only says it before.
import { budgetUsage } from "../../../../shared/finance/summary";
import type { NativeBudget, NativeExpense, WorkData } from "../shell/workspaceTypes";

export type BudgetEffect =
  | { kind: "left"; minor: number } // so much is left after this expense
  | { kind: "over"; minor: number } // so much is missing
  | { kind: "none" } // no budget has this day
  | { kind: "notOpen" }; // a budget has this day, but it is a draft or closed

type Known = Pick<WorkData, "financeScope" | "budgets"> & {
  me: Pick<WorkData["me"], "departmentId">;
  expenses: readonly NativeExpense[];
};
type Asked = Pick<NativeExpense, "id" | "departmentId" | "expenseDate" | "amountMinor">;

const covers = (budget: NativeBudget, { departmentId, expenseDate }: Asked) =>
  budget.departmentId === departmentId && budget.startDate <= expenseDate && budget.endDate >= expenseDate;

/** null: this person does not see the budgets of the department, so nothing can be said. */
export function budgetEffect(expense: Asked, work: Known): BudgetEffect | null {
  const seesBudget =
    work.financeScope === "company" ||
    (work.financeScope === "department" && !!work.me.departmentId && work.me.departmentId === expense.departmentId);
  if (!seesBudget || !work.budgets) return null;
  const budget = work.budgets.find((one) => covers(one, expense));
  if (!budget) return { kind: "none" };
  if (budget.status !== "active") return { kind: "notOpen" };
  try {
    // This expense still waits. A newer list can already have it as approved: it must not count twice
    const others = work.expenses.filter(({ id }) => id !== expense.id);
    const left = budgetUsage(budget, others).availableMinor - expense.amountMinor;
    return left < 0 ? { kind: "over", minor: -left } : { kind: "left", minor: left };
  } catch {
    return null; // the sum is too large for an exact number
  }
}
