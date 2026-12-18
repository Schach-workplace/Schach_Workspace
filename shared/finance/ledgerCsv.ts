export const ledgerStatusLabels = {
  draft: "Draft",
  submitted: "Awaiting approval",
  approved: "Approved · unpaid",
  paid: "Paid",
  rejected: "Changes requested",
  void: "Void",
};

interface LedgerExpense {
  code?: string;
  title: string;
  vendor: string;
  invoiceNumber: string;
  departmentId: string;
  categoryId?: string;
  expenseDate: string;
  currency: string;
  amountMinor: number;
  status: string;
  createdBy: string;
  projectId?: string;
  taskId?: string;
  paidDate?: string;
  paymentMethod?: string;
  paymentReference?: string;
  description: string;
  receiptExceptionReason: string;
  reviewNote?: string;
  budgetOverrideReason?: string;
}

interface LedgerDirectory {
  departments: readonly { id: string; name: string }[];
  expenseCategories: readonly { id: string; name: string }[];
  people: readonly { id: string; name: string }[];
  projects?: readonly { id: string; name: string }[];
  tasks: readonly { id: string; code?: string }[];
}

function ledgerCell(value: unknown) {
  let text = String(value ?? "");
  if (/^[\s\u0000-\u001f]*[=+@-]/.test(text) || /^[\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function detailedLedgerCsv(expenses: readonly LedgerExpense[], data: LedgerDirectory) {
  const names = (rows: readonly { id: string; name: string }[] = []) =>
    new Map(rows.map(({ id, name }) => [id, name]));
  const departments = names(data.departments);
  const categories = names(data.expenseCategories);
  const people = names(data.people);
  const projects = names(data.projects);
  const tasks = new Map(data.tasks.map(({ id, code }) => [id, code]));
  return [
    [
      "Expense code", "Title", "Vendor / payee", "Invoice / bill number", "Department",
      "Category", "Expense date", "Currency", "Amount", "Status", "Created by", "Project",
      "Task", "Payment date", "Payment method", "Payment reference", "Business purpose",
      "Receipt exception", "Approval note", "Budget override reason",
    ],
    ...expenses.map((expense) => [
      expense.code,
      expense.title,
      expense.vendor,
      expense.invoiceNumber,
      departments.get(expense.departmentId) || "No department",
      categories.get(expense.categoryId ?? ""),
      expense.expenseDate,
      expense.currency,
      (expense.amountMinor / 100).toFixed(2),
      ledgerStatusLabels[expense.status as keyof typeof ledgerStatusLabels],
      people.get(expense.createdBy) || "Unassigned",
      projects.get(expense.projectId ?? ""),
      tasks.get(expense.taskId ?? ""),
      expense.paidDate,
      expense.paymentMethod,
      expense.paymentReference,
      expense.description,
      expense.receiptExceptionReason,
      expense.reviewNote,
      expense.budgetOverrideReason,
    ]),
  ].map((row) => row.map(ledgerCell).join(",")).join("\r\n");
}
