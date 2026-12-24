// M5-T04.4: the last look before an expense is sent.
import { formatExactMoney, parseExactMoney } from "../../../../shared/finance/money";
import { Button } from "../../ui/Button";
import { FactRow } from "../../ui/FactRow";
import { icons } from "../../ui/icons";
import { monthLabel, weekdayName } from "../../ui/MonthGrid";
import { Sheet } from "../../ui/Sheet";
import type { ExpenseDraft } from "../expenses/expenseRules";

export type CheckExpenseSheetProps = {
  open: boolean;
  draft: ExpenseDraft;
  currency: string;
  department: string; // the names, not the IDs
  category: string;
  today: string;
  onSend: () => void;
  onClose: () => void;
};

/** "Tuesday 22 December", and the year when it is not this one. */
function dayWords(day: string, today: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "";
  const month = monthLabel(day);
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  return `${weekdayName(day)} ${Number(day.slice(8))} ${sameYear ? month.split(" ")[0] : month}`;
}

/** While the sheet goes down, the form behind it can be empty already. */
function moneyWords(amount: string, currency: string): string {
  try {
    return formatExactMoney(parseExactMoney(amount), currency);
  } catch {
    return amount;
  }
}

export function CheckExpenseSheet({
  open, draft, currency, department, category, today, onSend, onClose,
}: CheckExpenseSheetProps) {
  return (
    <Sheet
      open={open}
      title="Check and send"
      onClose={onClose}
      // The strip of the sheet puts them under each other when there is no room
      actions={
        <>
          <Button label="Change something" icon={icons.edit} testID="expense-change" onPress={onClose} />
          <Button
            label="Send for approval"
            kind="primary"
            icon={icons.send}
            testID="expense-send"
            onPress={onSend}
          />
        </>
      }
    >
      <FactRow check icon={icons.amount} label="Amount" value={moneyWords(draft.amount, currency)} />
      <FactRow check icon={icons.bought} label="Bought" value={draft.title.trim()} />
      <FactRow check icon={icons.vendor} label="Vendor" value={draft.vendor.trim()} />
      <FactRow check icon={icons.date} label="Date" value={dayWords(draft.expenseDate, today)} />
      <FactRow check icon={icons.factory} label="For" value={department} />
      <FactRow check icon={icons.tag} label="Category" value={category} />
    </Sheet>
  );
}
