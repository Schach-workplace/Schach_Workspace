// M5-T08.2 (G-FIN-A06, G-FIN-C19): the numbers of one financial year. The sums come from shared/finance/summary.ts, so
// they are the same as on the web. Moved out of FinanceOverview.tsx.
import { formatExactMoney } from "../../../../../shared/finance/money";
import { budgetUsage, financeSummary, fiscalYearRange, fiscalYearStart } from "../../../../../shared/finance/summary";
import { companyDate } from "../../../workDates";
import type { NativeBudget, NativeExpense, WorkData } from "../../shell/workspaceTypes";

export interface SummaryView {
  year: number; // in which the financial year starts
  departmentId: string; // "": all that this person may see
  personal: boolean; // only the own expenses
}
export interface SummaryBar {
  id: string;
  name: string;
  size: number; // only for the length of the bar
  amount: string;
}
export interface MoneySummary {
  pending: string;
  approved: string;
  paid: string;
  budget: { all: string; left: string } | null; // null: this person sees no budgets
  warning: string;
  departments: SummaryBar[]; // empty when one department is chosen, or for one department only
  categories: SummaryBar[];
  budgets: { budget: NativeBudget; used: string; left: string; over: string }[]; // over: "" or by how much
}

const fiscalMonthOf = (work: WorkData) => work.company.fiscalYearStartMonth ?? 4;

export const thisYear = (work: WorkData, now: Date) =>
  fiscalYearStart(companyDate(now, work.company.timezone || "UTC"), fiscalMonthOf(work));

/** All years with an expense or a budget, and this one. The newest first. */
export function summaryYears(work: WorkData, now: Date): number[] {
  const years = new Set([thisYear(work, now)]);
  for (const day of [
    ...work.expenses.map(({ expenseDate }) => expenseDate),
    ...(work.budgets ?? []).map(({ startDate }) => startDate),
  ]) {
    try {
      years.add(fiscalYearStart(day, fiscalMonthOf(work)));
    } catch {
      // A draft without a day belongs to no year
    }
  }
  return [...years].sort((a, b) => b - a);
}

/** "2026 to 2027", or "2026" when the year starts in January */
export const yearWords = (year: number, work: WorkData) =>
  fiscalMonthOf(work) === 1 ? String(year) : `${year} to ${year + 1}`;

export const yearDays = (year: number, work: WorkData) => fiscalYearRange(year, fiscalMonthOf(work));

/** null: the totals cannot be calculated from these records. */
export function moneySummary(work: WorkData, userId: string, view: SummaryView): MoneySummary | null {
  try {
    return read(work, userId, view);
  } catch {
    return null;
  }
}

function read(work: WorkData, userId: string, { year, personal, departmentId }: SummaryView): MoneySummary {
  const { startDate, endDate } = yearDays(year, work);
  const currency = work.company.currency || "INR";
  const money = (minor: number | string) => formatExactMoney(minor, currency);
  const scope = personal ? "personal" : (work.financeScope ?? "personal");
  const seesBudgets = scope === "company" || scope === "department";
  const department = scope === "department" ? work.me.departmentId : scope === "company" ? departmentId : "";
  const expenses: NativeExpense[] = personal
    ? work.expenses.filter(({ createdBy }) => createdBy === userId)
    : work.expenses;
  const allBudgets = seesBudgets ? (work.budgets ?? []) : [];
  const source = { financeScope: scope, company: work.company, me: work.me, expenses, budgets: allBudgets };
  const totals = financeSummary(source, startDate, endDate, department);

  const spent = new Map<string, bigint>();
  for (const one of expenses) {
    if (
      one.currency !== currency ||
      one.expenseDate < startDate ||
      one.expenseDate > endDate ||
      (department && one.departmentId !== department) ||
      !["approved", "paid"].includes(one.status) ||
      !Number.isSafeInteger(one.amountMinor)
    )
      continue;
    const id = one.categoryId ?? "";
    spent.set(id, (spent.get(id) ?? 0n) + BigInt(one.amountMinor));
  }

  return {
    pending: money(totals.pendingMinor),
    approved: money(totals.approvedMinor),
    paid: money(totals.paidMinor),
    budget: seesBudgets ? { all: money(totals.allocatedMinor), left: money(totals.availableMinor) } : null,
    // The same three warnings, in the same order, as on the web
    warning: !seesBudgets
      ? ""
      : totals.availableMinor < 0
        ? `${money(-totals.availableMinor)} over the budget.`
        : totals.unbudgetedMinor > 0
          ? `${money(totals.unbudgetedMinor)} was spent without a budget.`
          : totals.exposureMinor > totals.allocatedMinor
            ? "What waits for approval is more than what is left in the budget."
            : "",
    departments:
      scope === "company" && !department
        ? work.departments.map(({ id, name }) => {
            const { usedMinor } = financeSummary(source, startDate, endDate, id);
            return { id, name, size: usedMinor, amount: money(usedMinor) };
          })
        : [],
    categories: [...spent]
      .sort(([, a], [, b]) => (a === b ? 0 : a > b ? -1 : 1))
      .map(([id, minor]) => ({
        id,
        name: work.expenseCategories.find((one) => one.id === id)?.name ?? "Other category",
        size: Number(minor),
        amount: money(String(minor)),
      })),
    budgets: allBudgets
      .filter(
        (one) => one.startDate >= startDate && one.startDate <= endDate && (!department || one.departmentId === department),
      )
      .map((budget) => {
        const { usedMinor, availableMinor } = budgetUsage(budget, expenses);
        return {
          budget,
          used: formatExactMoney(usedMinor, budget.currency),
          left: formatExactMoney(availableMinor, budget.currency),
          over: availableMinor < 0 ? formatExactMoney(-availableMinor, budget.currency) : "",
        };
      }),
  };
}
