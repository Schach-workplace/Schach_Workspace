// M5-T03.2: the words for expenses. The look of a status is in statusLook (ui/StatusBox): this table says
// which one belongs to which status of the server.
import type { StatusName } from "../../ui/StatusBox";
import type { ExpenseProblem } from "./expenseRules";

export const expenseStatus = {
  draft: "draft", // Draft
  submitted: "approval", // Waiting for approval
  approved: "approvedUnpaid", // Approved, not paid yet
  paid: "paid", // Paid
  rejected: "refused", // Rejected
  void: "cancelled", // Cancelled
} as const satisfies Record<string, StatusName>;

export type ExpenseStatus = keyof typeof expenseStatus;

/** undefined: a status that this app does not know. Then the page shows the word of the server. */
export const expenseStatusName = (status: string): StatusName | undefined =>
  (expenseStatus as Record<string, StatusName | undefined>)[status];

/** The field where the sentence belongs. Without one it is about the whole expense. */
export type RefusalField =
  | ExpenseProblem["field"]
  | "projectId"
  | "taskId"
  | "receipt"
  | "note"
  | "overrideReason"
  | "paidDate"
  | "paymentReference";

export interface RefusalWords {
  text: string;
  field?: RefusalField;
}

const LOAD_AGAIN = "This did not work. Load the expense again, then try again.";
const NOT_WAITING = "This expense is not waiting for approval any more. Load it again.";
const ASK_FINANCE = "Ask a person in finance to approve it.";
const SAY_WHY = "Write in at least 12 letters why you approve it.";

// The server has one code for all of these, so the start of its sentence decides (backend/platform/expenses.go).
const refusals: readonly (readonly [start: string, text: string, field?: RefusalField])[] = [
  // Save
  ["Expense title is required", "Write what was bought, in up to 240 letters. The purpose can have up to 8,000.", "title"],
  ["Vendor is required", "Write the vendor, in up to 240 letters. The invoice number can have up to 160.", "vendor"],
  ["Expense amount must be", "Enter an amount from 0.01 to 10,000,000,000.00.", "amount"],
  ["Choose an expense date", "Choose the day of the expense.", "expenseDate"],
  ["Expense date cannot be later", "Choose today or an earlier day.", "expenseDate"],
  ["Choose an expense department", "Choose a department.", "departmentId"],
  ["Choose an expense category", "Choose a category.", "categoryId"],
  ["This expense category is archived", "This category is not used any more. Choose another one.", "categoryId"],
  ["A receipt exception needs", "Say in 12 to 4,000 letters why there is no receipt.", "receiptExceptionReason"],
  ["Linked task must be accessible", "You cannot use this task. Choose another one.", "taskId"],
  ["Linked task must belong", "This task belongs to another department. Choose another one.", "taskId"],
  ["Linked task and project must agree", "This task does not belong to this project. Choose another one.", "taskId"],
  ["Linked project must be accessible", "You cannot use this project. Choose another one.", "projectId"],
  ["Linked project must belong", "This project belongs to another department. Choose another one.", "projectId"],
  ["This vendor and invoice number already belong", "This invoice number was already used for this vendor.", "invoiceNumber"],
  ["Only the creator can correct", "You can change only your own expense, and only before it is sent."],

  // Send, take back
  ["This category requires a receipt", "This category needs a receipt. Add one, or say why there is none.", "receipt"],
  ["Submit a draft or rejected", "This expense was already sent. Load it again."],
  ["Only submitted expenses can be withdrawn", NOT_WAITING],

  // Approve, reject
  ["Only submitted expenses can be approved", NOT_WAITING],
  ["Only submitted expenses can be rejected", NOT_WAITING],
  ["Decision notes and override reasons allow", "This text is too long. Use up to 4,000 letters.", "note"],
  ["An approval override needs", "Write in at least 12 letters why more than the budget is fine.", "overrideReason"],
  ["Independently explain acceptance", "There is no receipt. Write in at least 12 letters why that is fine.", "note"],
  ["Explain the required correction", "Write at least 12 letters, so the person knows what to do.", "note"],

  // Pay, cancel
  ["Approve an expense before recording", "This expense must be approved before you record a payment."],
  ["Payment date must be", "Choose a day from the day of the expense to today.", "paidDate"],
  ["Choose a payment method and", "Choose how it was paid and write the reference, in up to 240 letters.", "paymentReference"],
  ["This expense cannot be voided", "This expense cannot be cancelled any more."],
  ["Explain why this expense is void", "Write in at least 12 letters why you cancel this expense.", "note"],
  ["Paid and void expenses are final", "This expense is finished. It cannot be changed any more."],

  // A mistake of the app, not of the person
  ["Choose submit, withdraw", LOAD_AGAIN],
  ["Payment details only apply", LOAD_AGAIN],
  ["Provide an expense field", LOAD_AGAIN],
  ["A positive financial record version", LOAD_AGAIN],
  ["A nonblank retry key", LOAD_AGAIN],
];

// The server joins one of these reasons with one of two endings.
const budgetReasons: readonly (readonly [start: string, text: string])[] = [
  ["No budget covers", "There is no budget for this day."],
  ["The covering department budget is", "The budget of this department is not open."],
  ["This approval exceeds", "This is more than what is left in the budget."],
];

const refusalCodes: Record<string, string> = {
  version_conflict: "Someone changed this expense. Load it again.",
  forbidden: "You may not do this.",
  not_found: "This expense is not here any more, or you may not see it.",
};

/** One simple sentence for a refusal of the server. null: no answer came, so nothing was refused. */
export function refusalWords(error: unknown): RefusalWords | null {
  const { status, code = "" } = (error ?? {}) as { status?: unknown; code?: string };
  if (typeof status !== "number" || status === 0 || status >= 500) return null;
  const byCode = (refusalCodes as Record<string, string | undefined>)[code];
  if (byCode) return { text: byCode };
  const said = error instanceof Error ? error.message : "";
  const budget = budgetReasons.find(([start]) => said.startsWith(start));
  if (budget)
    return said.includes("Ask a company finance authority")
      ? { text: `${budget[1]} ${ASK_FINANCE}` }
      : { text: `${budget[1]} ${SAY_WHY}`, field: "overrideReason" };
  const known = refusals.find(([start]) => said.startsWith(start));
  if (known) return { text: known[1], ...(known[2] ? { field: known[2] } : {}) };
  return { text: said || LOAD_AGAIN };
}

/** No answer came to a decision. The app has read the expense again, or could not read it. */
export const lostAnswerWords = {
  unchanged: "The connection was lost. We read the expense again: nothing was changed. You can try again.",
  changed: "The connection was lost, and this expense was changed in the meantime. Read it again before you decide.",
  unknown:
    "We do not know yet if this was saved. When you are online, press the button again: the app looks first and sends nothing twice.",
} as const;

/** The same sentences about the budget, for the page that knows it before the server says it (M5-T05). */
export const budgetWords = {
  none: budgetReasons[0][1],
  notOpen: budgetReasons[1][1],
  over: budgetReasons[2][1],
} as const;
