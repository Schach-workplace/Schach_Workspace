// No drawing: follows the sheet More of a task
// M5-T06.4: the three dots of an expense: add a receipt, read a receipt, explain, cancel. They open inside this sheet,
// because an iPhone does not open a second window beside one that is closing.
import type { ReactNode } from "react";
import { router } from "expo-router";
import type { CaptureScope } from "../../capture";
import { icons } from "../../ui/icons";
import { MenuRow } from "../../ui/MenuRow";
import { Sheet } from "../../ui/Sheet";
import { LocalHelp } from "../ai/localhelp/LocalHelp";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { NativeExpense } from "../shell/workspaceTypes";
import { AddReceiptSheet } from "./AddReceiptSheet";
import { ReadSavedReceiptSheet } from "./receipts/ReadSavedReceiptSheet";

export type ExpenseMore = "list" | "receipt" | "read" | "explain" | "void";

export type ExpenseMoreSheetProps = {
  shown: ExpenseMore | null; // null: closed
  onShow: (next: ExpenseMore | null) => void;
  expense: NativeExpense;
  scope: CaptureScope; // where a new receipt goes
  canAddReceipt: boolean;
  canRead: boolean;
  canExplain: boolean; // only when the server offers it
  canCancel: boolean;
  onReceiptAdded: () => Promise<void>;
  onOld: () => void; // the expense must be read again
  onCancel: () => void; // the page asks for the reason
  children?: ReactNode; // the sheet of the page that asks for the reason
};

export function ExpenseMoreSheet({
  shown,
  onShow,
  expense,
  scope,
  canAddReceipt,
  canRead,
  canExplain,
  canCancel,
  onReceiptAdded,
  onOld,
  onCancel,
  children,
}: ExpenseMoreSheetProps) {
  const { company } = useWorkspace();
  const back = () => onShow("list");
  return (
    <Sheet open={shown !== null} title="More for this expense" onClose={() => onShow(null)}>
      {canAddReceipt ? (
        <MenuRow
          icon={icons.photo}
          label="Add a receipt"
          detail="A photo or a file"
          testID="expense-add-receipt"
          onPress={() => onShow("receipt")}
        />
      ) : null}
      {canRead && expense.receipts.length ? (
        <MenuRow
          icon={icons.document}
          label="Read the receipt"
          detail="Takes the amount, the vendor and the date out of it"
          testID="expense-read-receipt"
          onPress={() => onShow("read")}
        />
      ) : null}
      {canExplain ? (
        <MenuRow
          icon={icons.askAi}
          label="Explain this expense"
          detail="AI says in simple words what it is about"
          testID="expense-explain"
          onPress={() => onShow("explain")}
        />
      ) : null}
      {canCancel ? (
        <MenuRow
          icon={icons.close}
          label="Cancel this expense"
          detail="You cannot undo this"
          danger
          testID="expense-cancel"
          onPress={onCancel}
        />
      ) : null}

      <AddReceiptSheet
        open={shown === "receipt" && canAddReceipt}
        scope={scope}
        receipts={expense.receipts}
        onAdded={() => {
          onShow(null);
          return onReceiptAdded();
        }}
        onClose={back}
      />
      <ReadSavedReceiptSheet
        open={shown === "read" && canRead}
        expense={expense}
        onReading={(extraction) => {
          onShow(null);
          router.push({ pathname: "/finance/assistance", params: { company, extraction } });
        }}
        onOld={onOld}
        onClose={back}
      />
      {shown === "explain" && canExplain ? (
        <LocalHelp
          operation="report_explanation"
          onClose={back}
          choices={[
            {
              label: "The facts of this expense",
              source: {
                kind: "expense_fields",
                id: expense.id,
                expectedVersion: expense.version,
                selectedFieldSet: "economics",
              },
            },
          ]}
        />
      ) : null}
      {children}
    </Sheet>
  );
}
