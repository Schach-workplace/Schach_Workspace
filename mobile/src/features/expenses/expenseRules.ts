// M5-T03.1: every rule about an expense that the app checks before it asks the server. No look, no words
// of a page, no request. Money is text or whole paise here, never a number with a point.
import { parseExactMoney } from "../../../../shared/finance/money";
import { validFinanceDate } from "../../../../shared/finance/summary";
import type { NativeExpense, NativeExpenseCategory } from "../shell/workspaceTypes";

/** Founder, CEO, admin and finance: all departments, and they pay. The same four as on the server. */
export const hasMoneyRights = (role = "") => ["founder", "ceo", "admin", "finance"].includes(role);

interface Me {
  id: string;
  role: string;
  departmentId: string;
}

/** What this person may do with this expense now. Nobody decides about the own expense, also not the founder. */
export function expenseRights(
  expense: Pick<NativeExpense, "createdBy" | "departmentId" | "status">,
  me: Me | undefined,
) {
  const { status } = expense;
  const authority = hasMoneyRights(me?.role);
  const mine = expense.createdBy === me?.id;
  const reviewer =
    !mine &&
    (authority || (me?.role === "head" && !!me.departmentId && me.departmentId === expense.departmentId));
  const writable = !!me && me.role !== "viewer";
  const canManageReceipts = writable && (mine || authority);
  const canReview = writable && reviewer && status === "submitted";
  return {
    authority,
    mine,
    canManageReceipts,
    canRemoveReceipts: canManageReceipts && status === "draft",
    canSubmit: writable && mine && ["draft", "rejected"].includes(status),
    canWithdraw: writable && mine && status === "submitted",
    canReview,
    canOverrideBudget: canReview && authority,
    canPay: writable && authority && !mine && status === "approved",
    canVoid:
      writable && (status === "approved" ? reviewer : mine && ["draft", "rejected", "submitted"].includes(status)),
  };
}

export type ExpenseAction = "submit" | "withdraw" | "approve" | "reject" | "pay" | "void";

export function mayDo(action: ExpenseAction, rights: ReturnType<typeof expenseRights>): boolean {
  if (action === "approve" || action === "reject") return rights.canReview;
  return { submit: rights.canSubmit, withdraw: rights.canWithdraw, pay: rights.canPay, void: rights.canVoid }[action];
}

// The methods that the server accepts.
export const paymentMethods = [
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "cash", label: "Cash" },
  { value: "other", label: "Other" },
] as const;

export interface DecisionInput {
  note?: string;
  overrideReason?: string;
  paidDate?: string;
  paymentMethod?: string;
  paymentReference?: string;
}

export const expenseLimits = {
  title: 240,
  vendor: 240,
  invoiceNumber: 160,
  description: 8000,
  reasonMin: 12,
  reasonMax: 4000,
  paymentReference: 240,
} as const;

// The server counts characters, so one emoji is one
const characters = (text: string) => Array.from(text).length;

export interface Payment {
  paidDate: string; // "2026-12-24", or "" while nothing is chosen
  paymentMethod: string;
  paymentReference: string;
}

/** M5-T06.3: what is missing or wrong at each field of a payment. Empty: the server may be asked. */
export function paymentProblems(
  payment: Payment,
  { expenseDate, today }: { expenseDate: string; today: string }, // today: in the time zone of the company
): Partial<Record<keyof Payment, string>> {
  const { paidDate, paymentMethod } = payment;
  const reference = characters(payment.paymentReference.trim());
  const problems: Partial<Record<keyof Payment, string>> = {};
  if (!paidDate) problems.paidDate = "Choose the day of the payment.";
  else if (!validFinanceDate(paidDate) || paidDate < expenseDate || paidDate > today)
    problems.paidDate = "Choose a day from the day of the expense to today.";
  if (!paymentMethods.some((one) => one.value === paymentMethod)) problems.paymentMethod = "Choose how it was paid.";
  if (!reference) problems.paymentReference = "Write the reference of the payment.";
  else if (reference > expenseLimits.paymentReference)
    problems.paymentReference = `Use at most ${expenseLimits.paymentReference} characters.`;
  return problems;
}

/** The first thing that is missing or too long before this decision can be sent, or null. */
export function missingForDecision(
  action: ExpenseAction,
  { note = "", paidDate, paymentReference }: DecisionInput,
): "note" | "noteTooLong" | "paidDate" | "paymentReference" | null {
  if (action === "reject") return note.trim().length < expenseLimits.reasonMin ? "note" : null;
  if (action === "void") {
    const length = characters(note.trim());
    if (length < expenseLimits.reasonMin) return "note";
    return length > expenseLimits.reasonMax ? "noteTooLong" : null;
  }
  if (action === "pay") return !paidDate ? "paidDate" : !paymentReference ? "paymentReference" : null;
  return null;
}

/** May this person write a new expense, or correct this one? */
export function canWriteExpense({
  role,
  financeScope,
  userId,
  expense,
}: {
  role?: string;
  financeScope?: string;
  userId?: string;
  expense?: Pick<NativeExpense, "createdBy" | "status">;
}): boolean {
  return (
    role !== "viewer" &&
    financeScope !== "none" &&
    (!expense || (expense.createdBy === userId && ["draft", "rejected"].includes(expense.status)))
  );
}

/** All departments for people with money rights, only the own one for others. */
export function allowedDepartments<D extends { id: string }>(
  departments: readonly D[],
  me: Pick<Me, "role" | "departmentId"> | undefined,
): D[] {
  return departments.filter((one) => hasMoneyRights(me?.role) || one.id === me?.departmentId);
}

export const activeCategories = <C extends Pick<NativeExpenseCategory, "active">>(categories: readonly C[]): C[] =>
  categories.filter((one) => one.active);

export interface ExpenseDraft {
  title: string;
  vendor: string;
  invoiceNumber: string;
  expenseDate: string;
  amount: string; // "12500.50"
  departmentId: string;
  categoryId: string;
  description: string;
  receiptExceptionReason: string;
  projectId: string;
  taskId: string;
  version: number; // of the expense that is corrected, 0 for a new one
}

/** Whole paise as "9.31", without a division. */
export function amountText(minor: number): string {
  const digits = String(minor).padStart(3, "0");
  return digits.slice(0, -2) + "." + digits.slice(-2);
}

/**
 * "12,34,567.50" and "1,234,567.50" become "1234567.50", because the server refuses commas. Any other comma
 * stays, so that "12,50" is refused and never read as 1250.
 */
export function withoutCommas(amount: string): string {
  const value = amount.trim();
  return /^(\d{1,3}(,\d{3})+|\d{1,2}(,\d{2})*,\d{3})(\.\d*)?$/.test(value) ? value.replaceAll(",", "") : value;
}

/** The form at the start: the saved expense, or empty with the own department. */
export function draftOf(expense: NativeExpense | undefined, myDepartmentId = ""): ExpenseDraft {
  return {
    title: expense?.title ?? "",
    vendor: expense?.vendor ?? "",
    invoiceNumber: expense?.invoiceNumber ?? "",
    expenseDate: expense?.expenseDate ?? "",
    amount: expense ? amountText(expense.amountMinor) : "",
    departmentId: expense?.departmentId ?? myDepartmentId,
    categoryId: expense?.categoryId ?? "",
    description: expense?.description ?? "",
    receiptExceptionReason: expense?.receiptExceptionReason ?? "",
    projectId: expense?.projectId ?? "",
    taskId: expense?.taskId ?? "",
    version: expense?.version ?? 0,
  };
}

// Project and task belong to the department, and the task to the project.
export const withDepartment = (draft: ExpenseDraft, departmentId: string): ExpenseDraft => ({
  ...draft,
  departmentId,
  ...(draft.departmentId !== departmentId ? { projectId: "", taskId: "" } : {}),
});
export const withProject = (draft: ExpenseDraft, projectId: string): ExpenseDraft => ({
  ...draft,
  projectId,
  ...(draft.projectId !== projectId ? { taskId: "" } : {}),
});
/** A project that the person cannot see, or of another department, is left empty. */
export const withTask = (
  draft: ExpenseDraft,
  task: { id: string; projectId?: string },
  projects: readonly { id: string; departmentId?: string }[] = [],
): ExpenseDraft => ({
  ...draft,
  taskId: task.id,
  projectId:
    projects.find((one) => one.id === task.projectId && one.departmentId === draft.departmentId)?.id ?? "",
});
export const tasksForExpense = <T extends { departmentId?: string; projectId?: string }>(
  tasks: readonly T[],
  { departmentId, projectId }: Pick<ExpenseDraft, "departmentId" | "projectId">,
): T[] => tasks.filter((one) => one.departmentId === departmentId && (!projectId || one.projectId === projectId));

export interface ExpenseChoices {
  departments: readonly { id: string }[]; // only the allowed ones
  categories: readonly Pick<NativeExpenseCategory, "id" | "active">[]; // all, also the archived ones
  today: string; // in the time zone of the company
  zone: string;
}
export interface ExpenseProblem {
  field: Exclude<keyof ExpenseDraft, "projectId" | "taskId" | "version">;
  text: string;
}

const oneLine = (text: string) => text.trim().replace(/\s+/g, " ");

function cleaned(draft: ExpenseDraft): ExpenseDraft {
  return {
    ...draft,
    title: draft.title.trim(),
    vendor: oneLine(draft.vendor),
    invoiceNumber: oneLine(draft.invoiceNumber),
    description: draft.description.trim(),
    receiptExceptionReason: draft.receiptExceptionReason.trim(),
  };
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Everything that is missing or wrong, the first thing first. Empty: the server may be asked. */
export function expenseProblems(draft: ExpenseDraft, choices: ExpenseChoices): ExpenseProblem[] {
  const clean = cleaned(draft);
  const problems: ExpenseProblem[] = [];
  const add = (field: ExpenseProblem["field"], text: string) => problems.push({ field, text });

  if (!clean.title) add("title", "Enter an expense title.");
  if (!clean.vendor) add("vendor", "Enter a vendor or payee.");
  for (const [field, label] of [
    ["title", "Expense title"],
    ["vendor", "Vendor"],
    ["invoiceNumber", "Invoice number"],
    ["description", "Business purpose"],
  ] as const) {
    const limit = expenseLimits[field];
    if (characters(clean[field]) > limit) add(field, `${label} allows up to ${limit} characters.`);
  }
  const reason = characters(clean.receiptExceptionReason);
  if (reason && (reason < expenseLimits.reasonMin || reason > expenseLimits.reasonMax))
    add("receiptExceptionReason", "Explain the receipt exception in 12 to 4,000 characters or leave it blank.");
  if (!choices.departments.some((one) => one.id === clean.departmentId))
    add("departmentId", "Choose a department in your finance scope.");
  if (!choices.categories.find((one) => one.id === clean.categoryId)?.active)
    add("categoryId", "Choose an active category before saving.");
  const { expenseDate } = clean;
  if (!validFinanceDate(expenseDate) || expenseDate < "1900-01-01" || expenseDate > choices.today)
    add("expenseDate", `Choose a valid expense date on or before ${choices.today} (${choices.zone}).`);
  try {
    parseExactMoney(clean.amount);
  } catch (error) {
    add("amount", messageOf(error));
  }
  return problems;
}

/** What the server gets. Throws the sentence of the first problem. The version goes only with a correction. */
export function prepareExpense(draft: ExpenseDraft, choices: ExpenseChoices, correcting: boolean) {
  const [first] = expenseProblems(draft, choices);
  if (first) throw Error(first.text);
  const { amount, version, ...fields } = cleaned(draft);
  return { ...fields, ...(correcting ? { version } : {}), amountMinor: parseExactMoney(amount) };
}
