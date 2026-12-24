// M5-T07.1 (G-FIN-C17, G-FIN-C18): which expenses the Finance page shows. The rows come from filterLedger, the same rule
// as before and the one that the shared file uses. So the file always has exactly the rows of the page.
import { useMemo, useState } from "react";
import { formatExactMoney } from "../../../../shared/finance/money";
import { filterLedger, type LedgerFilters } from "../../ledgerFilters";
import { hasMoneyRights } from "../expenses/expenseRules";
import type { NativeExpense, WorkData } from "../shell/workspaceTypes";
import { summaryYears, yearWords } from "./summary/moneySummary";

export type ExpenseFilters = Required<LedgerFilters>;
export const noFilters: ExpenseFilters = {
  personal: false,
  status: "all",
  year: "",
  department: "",
  category: "",
  project: "",
  creator: "",
  search: "",
};

export const isFiltered = (filters: ExpenseFilters) =>
  (Object.keys(noFilters) as (keyof ExpenseFilters)[]).some((key) => filters[key] !== noFilters[key]);

const fiscalMonthOf = (work: WorkData) => work.company.fiscalYearStartMonth ?? 4;

/** Is there anything of money for this person? The server decides, this only finds the right words. */
export const mayOpenFinance = (work: WorkData) => work.me.role !== "viewer" && work.financeScope !== "none";

/** The filters with the rights of the person: only the own expenses, or only the own department. */
export function withScope(filters: ExpenseFilters, work: WorkData): ExpenseFilters {
  const personal = filters.personal || work.financeScope === "personal";
  return {
    ...filters,
    personal,
    department: !personal && work.financeScope === "department" ? work.me.departmentId : filters.department,
  };
}

/** One change. Another view (all or mine) has other people and departments, so these two start again. */
export const changeFilters = (old: ExpenseFilters, part: Partial<ExpenseFilters>): ExpenseFilters => ({
  ...old,
  ...(part.personal !== undefined && part.personal !== old.personal ? { creator: "", department: "" } : {}),
  ...part,
});

export const expenseRows = (work: WorkData, userId: string, filters: ExpenseFilters): NativeExpense[] =>
  filterLedger(work.expenses, withScope(filters, work), userId, fiscalMonthOf(work));

/** What waits for approval in this view, without the other filters. amount "": two currencies cannot be added up. */
export function waitingForApproval(work: WorkData, userId: string, personal: boolean) {
  const rows = expenseRows(work, userId, { ...noFilters, personal, status: "submitted" });
  const currency = rows[0]?.currency ?? work.company.currency;
  const sum = rows.reduce((all, one) => all + BigInt(one.amountMinor), BigInt(0));
  return {
    count: rows.length,
    amount: rows.every((one) => one.currency === currency) ? formatExactMoney(String(sum), currency) : "",
  };
}

type Choice = { id: string; label: string };
export interface ExpenseChoiceLists {
  years: Choice[];
  departments: Choice[]; // empty: this person has no choice
  categories: Choice[];
  projects: Choice[]; // only the ones that an expense has
  people: { id: string; name: string }[]; // the same. Empty when only the own expenses are shown
}

export function expenseChoices(work: WorkData, personal: boolean, now: Date): ExpenseChoiceLists {
  const projects = new Set(work.expenses.map((one) => one.projectId));
  const people = new Set(work.expenses.map((one) => one.createdBy));
  const named = (rows: readonly { id: string; name: string }[]) => rows.map(({ id, name }) => ({ id, label: name }));
  return {
    years: summaryYears(work, now).map((year) => ({ id: String(year), label: yearWords(year, work) })),
    departments: work.financeScope === "department" ? [] : named(work.departments),
    categories: named(work.expenseCategories),
    projects: named((work.projects ?? []).filter(({ id }) => projects.has(id))),
    people: personal ? [] : work.people.filter(({ id }) => people.has(id)).map(({ id, name }) => ({ id, name })),
  };
}

/** Who gets which quick filter. Everybody else finds the same status in the sheet. */
export const quickFilters = (work: WorkData) => {
  const money = hasMoneyRights(work.me.role);
  return { toApprove: money || work.me.role === "head", toPay: money, mine: work.financeScope !== "personal" };
};

/** How many filters are set that no quick filter shows. The own department of a head is a right, not a filter. */
export function hiddenFilterCount(filters: ExpenseFilters, quick: ReturnType<typeof quickFilters>): number {
  const shownStatus =
    filters.status === "all" ||
    (filters.status === "submitted" && quick.toApprove) ||
    (filters.status === "approved" && quick.toPay);
  return (
    [filters.year, filters.department, filters.category, filters.project, filters.creator].filter(Boolean).length +
    (shownStatus ? 0 : 1)
  );
}

export function useExpenseList(work: WorkData | null, userId: string) {
  const [filters, setFilters] = useState(noFilters);
  const rows = useMemo(() => (work ? expenseRows(work, userId, filters) : []), [work, userId, filters]);
  return {
    filters,
    rows,
    change: (part: Partial<ExpenseFilters>) => setFilters((old) => changeFilters(old, part)),
    clear: () => setFilters(noFilters),
  };
}
