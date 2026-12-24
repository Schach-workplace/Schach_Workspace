// M5-T06.4: the closed group "What happened" at the end of an expense, in the order of the server (G-FIN-C16).
import { useState } from "react";
import { formatExactMoney } from "../../../../shared/finance/money";
import { FoldCard } from "../../ui/FoldCard";
import { icons, type AppIcon } from "../../ui/icons";
import { Notice } from "../../ui/Notice";
import { Timeline } from "../../ui/Timeline";
import type { ExpenseEvent } from "../expenses/useExpense";
import { deadlineText } from "../tasks/taskDetailWords";
import { changeWords, withoutTitle } from "./summary/historyWords";

const EVENTS: Readonly<Record<string, readonly [title: string, icon: AppIcon]>> = {
  expense_created: ["Written", icons.edit],
  expense_updated: ["Corrected", icons.edit],
  receipt_uploaded: ["Receipt added", icons.expense],
  receipt_removed: ["Receipt removed", icons.remove],
  expense_submitted: ["Sent for approval", icons.send],
  expense_withdrawn: ["Taken back", icons.undo],
  expense_approved: ["Approved", icons.check],
  expense_rejected: ["Rejected", icons.refused],
  expense_paid: ["Paid", icons.finance],
  expense_voided: ["Cancelled", icons.close],
};

/** The words of the server, when this app does not know the event. */
const readable = (action: string) => {
  const words = action.replace(/[_-]/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export type ExpenseHistoryProps = {
  events: readonly ExpenseEvent[];
  expenseTitle: string; // the page says it already
  currency: string;
  nameOf: (person: string) => string;
  zone: string;
  now: Date;
};

export function ExpenseHistory({ events, expenseTitle, currency, nameOf, zone, now }: ExpenseHistoryProps) {
  const [open, setOpen] = useState(false);
  const count = events.length;
  return (
    <FoldCard
      title="What happened"
      summary={count === 1 ? "1 step" : `${count} steps`}
      open={open}
      onToggle={() => setOpen(!open)}
    >
      {count ? (
        <Timeline
          items={events.map((event) => {
            const known = Object.hasOwn(EVENTS, event.action) ? EVENTS[event.action] : undefined;
            return {
              id: event.id,
              title: known?.[0] ?? readable(event.action),
              icon: known?.[1],
              person: nameOf(event.userId) || "Unknown person",
              time: deadlineText({ deadlineMode: "timed", dueAt: event.createdAt }, zone, now),
              detail: withoutTitle(
                changeWords(event.detail, (minor) => formatExactMoney(minor, currency)),
                expenseTitle,
              ),
            };
          })}
        />
      ) : (
        <Notice text="Nothing is written down yet." />
      )}
    </FoldCard>
  );
}
