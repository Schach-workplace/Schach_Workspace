// M5-T08.4 (G-FIN-C20): the words for what happened in finance. The server sends a short name of the action and a
// sentence of its own: with codes, states, "INR 1845.00" and 2026-12-23, or the names of its fields with the old and the
// new value (financeEvent and financialChanges in backend/platform).
import type { Tone } from "../../../ui/IconBox";
import { icons, type AppIcon } from "../../../ui/icons";
import { formatWorkDate } from "../../../workDates";
import { paymentMethods } from "../../expenses/expenseRules";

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

/** The smallest unit as digits, and the currency when the sentence names one. */
type Money = (minor: string, currency?: string) => string;

/** "EXP-0020: submitted → approved; " or "EXP-0020 · ". The title of the row says what happened. */
const CODE = /^[A-Z][A-Z0-9]*-\d+(?:: [a-z_]+ → [a-z_]+; | · )/;

function expenseWords(detail: string, money: Money): string {
  return detail
    .replace(CODE, "")
    .replace(/^(?:([\s\S]*?) · )?([A-Z]{3}) (\d+)\.(\d{2})(?!\d)/, (_all, title: string | undefined, currency: string, whole: string, part: string) =>
      `${title ? `${title}. ` : ""}${money(whole + part, currency)}`)
    .replace("; explicitly published draft, separate financial review required.", ".")
    .replace(" Invoice: .", "")
    .replace(/ Expense date: (\d{4}-\d{2}-\d{2})\.$/, (_all, day: string) => ` Date: ${formatWorkDate(day)}.`)
    .replace(" Budget override: ", " Over the budget: ")
    .replace(
      / External payment recorded: (\d{4}-\d{2}-\d{2}), ([a-z_]+), reference ([\s\S]*)\. Expense-date budget attribution is unchanged\.$/,
      (_all, day: string, how: string, reference: string) =>
        ` Paid on ${formatWorkDate(day)}. ${paymentMethods.find(({ value }) => value === how)?.label ?? how.replaceAll("_", " ")}, reference ${reference}.`,
    );
}

/** 'amountMinor: 100 → 200; status: "draft" → "active"' becomes 'Amount: ₹1.00 → ₹2.00; Status: "draft" → "active"'. */
export function changeWords(detail: string, money: Money): string {
  if (CODE.test(detail)) return expenseWords(detail, money);
  if (!detail.includes(" → "))
    return detail
      .replace(/^([\s\S]+) \(\d+ bytes\) appended to \S+; financial fields remain unchanged\.$/, "$1")
      .replace(/^([\s\S]+) removed from draft \S+\.$/, "$1")
      .replace(/^Reviewed extraction evidence independently retained\.$/, "From Read a receipt.");
  return detail
    .replace(/(^|; )amountMinor: (\d+) → (\d+)/g, (_all, before: string, from: string, to: string) =>
      `${before}Amount: ${money(from)} → ${money(to)}`)
    .replace(/(^|; )(departmentId|categoryId): "[^"]*" → "[^"]*"/g, (_all, before: string, key: string) =>
      `${before}${hiddenIds[key]} changed`)
    .replace(/(^|; )(active|receiptRequired): (true|false) → (true|false)/g, (_all, before: string, key: string, _from, to: string) =>
      `${before}${fields[key]}: ${to === "true" ? "Yes" : "No"}`)
    .replace(
      /(^|; )(expenseDate|startDate|endDate): "(\d{4}-\d{2}-\d{2})" → "(\d{4}-\d{2}-\d{2})"/g,
      (_all, before: string, key: string, from: string, to: string) =>
        `${before}${fields[key]}: ${formatWorkDate(from)} → ${formatWorkDate(to)}`,
    )
    .replace(/(^|; )([a-zA-Z]+): (?=")/g, (all: string, before: string, key: string) =>
      fields[key] ? `${before}${fields[key]}: ` : all);
}

/** The words without the title of the expense, when it stands before them already. */
export function withoutTitle(words: string, title = ""): string {
  if (!title || !words.startsWith(title)) return words;
  const rest = words.slice(title.length);
  return rest === "" || rest.startsWith(". ") ? rest.slice(2) : words;
}
