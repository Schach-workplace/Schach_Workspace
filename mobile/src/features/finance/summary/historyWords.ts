// M5-T08.4 (G-FIN-C20): the words for what happened in finance. The server sends a short name of the action, and for a
// change the names of its own fields with the old and the new value (financialChanges in backend/platform/finance.go).
import type { Tone } from "../../../ui/IconBox";
import { icons, type AppIcon } from "../../../ui/icons";

type Look = { title: string; icon: AppIcon; of?: Tone };

const actions: Record<string, Look | undefined> = {
  expense_created: { title: "Expense added", icon: icons.add },
  expense_updated: { title: "Expense changed", icon: icons.edit },
  expense_submitted: { title: "Expense sent for approval", icon: icons.approval, of: "blue" },
  expense_withdrawn: { title: "Expense taken back", icon: icons.undo },
  expense_approved: { title: "Expense approved", icon: icons.done, of: "green" },
  expense_rejected: { title: "Expense rejected", icon: icons.refused, of: "red" },
  expense_paid: { title: "Expense paid", icon: icons.finance, of: "green" },
  expense_voided: { title: "Expense cancelled", icon: icons.notAllowed },
  receipt_uploaded: { title: "Receipt added", icon: icons.attach },
  receipt_removed: { title: "Receipt removed", icon: icons.remove },
  budget_created: { title: "Budget added", icon: icons.add },
  budget_updated: { title: "Budget changed", icon: icons.edit },
  budget_activated: { title: "Budget started", icon: icons.inProgress },
  budget_closed: { title: "Budget closed", icon: icons.lock },
  budget_reopened: { title: "Budget opened again", icon: icons.undo },
  category_created: { title: "Category added", icon: icons.add },
  category_updated: { title: "Category changed", icon: icons.edit },
};

/** An action that this app does not know keeps the words of the server. */
export function actionLook(action: string): Look {
  const known = actions[action];
  if (known) return known;
  const words = action.replaceAll("_", " ");
  return { title: words.charAt(0).toUpperCase() + words.slice(1), icon: icons.history };
}

const fields: Record<string, string | undefined> = {
  name: "Name",
  title: "Title",
  description: "Purpose",
  vendor: "Vendor",
  invoiceNumber: "Invoice number",
  expenseDate: "Date",
  startDate: "Starts",
  endDate: "Ends",
  status: "Status",
  notes: "Notes",
  color: "Colour",
  active: "Can be used",
  receiptRequired: "Needs a receipt",
  receiptExceptionReason: "Why there is no receipt",
};
const hiddenIds: Record<string, string> = { departmentId: "Department", categoryId: "Category" };

/** 'amountMinor: 100 → 200; status: "draft" → "active"' becomes 'Amount: ₹1.00 → ₹2.00; Status: "draft" → "active"'. */
export function changeWords(detail: string, money: (minor: string) => string): string {
  if (!detail.includes(" → ")) return detail;
  return detail
    .replace(/(^|; )amountMinor: (\d+) → (\d+)/g, (_all, before: string, from: string, to: string) =>
      `${before}Amount: ${money(from)} → ${money(to)}`)
    .replace(/(^|; )(departmentId|categoryId): "[^"]*" → "[^"]*"/g, (_all, before: string, key: string) =>
      `${before}${hiddenIds[key]} changed`)
    .replace(/(^|; )(active|receiptRequired): (true|false) → (true|false)/g, (_all, before: string, key: string, _from, to: string) =>
      `${before}${fields[key]}: ${to === "true" ? "Yes" : "No"}`)
    .replace(/(^|; )([a-zA-Z]+): (?=")/g, (all: string, before: string, key: string) =>
      fields[key] ? `${before}${fields[key]}: ` : all);
}
