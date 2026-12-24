// No drawing: follows the sheet More of a task
// M5-T06.4: the three dots of an expense. Adding a receipt, reading a receipt and the explanation still use the parts of
// before (reading a receipt until M5-T10). They open inside this sheet, because an iPhone does not open a second window
// beside one that is closing.
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import type { CaptureScope } from "../../capture";
import CaptureControl from "../../CaptureControl";
import ExpenseReceiptAssistance from "../../ExpenseReceiptAssistance";
import { IntelligenceSheet } from "../../IntelligenceLauncher";
import { icons } from "../../ui/icons";
import { MenuRow } from "../../ui/MenuRow";
import { Sheet } from "../../ui/Sheet";
import { space } from "../../ui/theme";
import type { NativeExpense } from "../shell/workspaceTypes";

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
  onCancel,
  children,
}: ExpenseMoreSheetProps) {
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

      <Sheet open={shown === "receipt" && canAddReceipt} title="Add a receipt" onClose={back}>
        <View style={styles.old}>
          <CaptureControl scope={scope} label="Receipt" onUploaded={onReceiptAdded} />
        </View>
      </Sheet>
      <Sheet open={shown === "read" && canRead} title="Read the receipt" onClose={back}>
        <View style={styles.old}>
          {expense.receipts.map((receipt) => (
            <ExpenseReceiptAssistance key={receipt.id} expenseId={expense.id} receiptId={receipt.id} />
          ))}
        </View>
      </Sheet>
      {shown === "explain" && canExplain ? (
        <IntelligenceSheet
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

const styles = StyleSheet.create({
  old: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.wide },
});
