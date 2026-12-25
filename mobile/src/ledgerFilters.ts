import type { NativeExpense } from "./features/shell/workspaceTypes";

export type LedgerFilters = {
  personal: boolean;
  status: string;
  year: string;
  department?: string;
  category: string;
  project: string;
  creator: string;
  search: string;
};

export function filterLedger(expenses: readonly NativeExpense[], filters: LedgerFilters, userId: string, fiscalMonth: number) {
  const term = filters.search.trim().toLowerCase();
  return expenses.filter((expense) => {
    const [year, month] = (expense.expenseDate || "").split("-").map(Number);
    const fiscalYear = year ? String(month < fiscalMonth ? year - 1 : year) : "";
    return (
      (!filters.personal || expense.createdBy === userId) &&
      (filters.status === "all" || expense.status === filters.status) &&
      (!filters.year || fiscalYear === filters.year) &&
      (!filters.department || expense.departmentId === filters.department) &&
      (!filters.category || expense.categoryId === filters.category) &&
      (!filters.project || expense.projectId === filters.project) &&
      (!filters.creator || expense.createdBy === filters.creator) &&
      (!term || [expense.title, expense.code, expense.description, expense.vendor, expense.invoiceNumber]
        .some((value) => value?.toLowerCase().includes(term)))
    );
  });
}
