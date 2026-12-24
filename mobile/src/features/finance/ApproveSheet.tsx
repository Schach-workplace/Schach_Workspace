// M5-T05.3: the last question before an approval. It repeats the amount. A reason is asked only when the server needs
// one: more than the budget (G-FIN-C15), or an expense without a receipt (G-FIN-C14).
import { useRef, useState } from "react";
import { StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { Notice } from "../../ui/Notice";
import { reasonProblem } from "../../ui/ReasonSheet";
import { color, text } from "../../ui/theme";
import { expenseLimits } from "../expenses/expenseRules";

export type ApproveSheetProps = {
  open: boolean;
  amount: string; // "₹12,500.00"
  about: string; // "Sample Safety Academy, for Manufacturing"
  budgetProblem?: string; // "This is more than what is left in the budget." Then a reason is required
  budgetReason: string;
  onBudgetReason: (words: string) => void;
  receiptQuestion?: string; // the label of the field. Then an answer is required
  receiptReason: string;
  onReceiptReason: (words: string) => void;
  busy: boolean;
  error?: string;
  onApprove: () => void;
  onClose: () => void;
};

export function ApproveSheet({
  open,
  amount,
  about,
  budgetProblem,
  budgetReason,
  onBudgetReason,
  receiptQuestion,
  receiptReason,
  onReceiptReason,
  busy,
  error,
  onApprove,
  onClose,
}: ApproveSheetProps) {
  const [tried, setTried] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setTried(false);
  }
  const budgetField = useRef<TextInputInstance>(null);
  const receiptField = useRef<TextInputInstance>(null);
  const missingBudget = budgetProblem ? reasonProblem(budgetReason, expenseLimits.reasonMin) : undefined;
  const missingReceipt = receiptQuestion ? reasonProblem(receiptReason, expenseLimits.reasonMin) : undefined;

  function approve() {
    if (!missingBudget && !missingReceipt) return onApprove();
    setTried(true);
    (missingBudget ? budgetField : receiptField).current?.focus();
  }

  return (
    <ConfirmSheet
      open={open}
      title="Approve this expense?"
      detail="Finance can pay it after you approve."
      detailIcon={icons.finance}
      final
      confirmLabel={`Approve ${amount}`}
      confirmIcon={icons.check}
      busy={busy}
      busyLabel="Approving…"
      error={error}
      onConfirm={approve}
      onClose={onClose}
    >
      <View>
        <Text style={styles.amount}>{amount}</Text>
        <Text style={styles.about}>{about}</Text>
      </View>
      {budgetProblem ? (
        <>
          <Notice kind="red" text={budgetProblem} />
          <Field
            ref={budgetField}
            label="Why do you approve it?"
            required
            multiline
            value={budgetReason}
            onChangeText={onBudgetReason}
            maxLength={expenseLimits.reasonMax}
            error={tried ? missingBudget : undefined}
            editable={!busy}
            testID="approve-budget-reason"
          />
        </>
      ) : null}
      {receiptQuestion ? (
        <Field
          ref={receiptField}
          label={receiptQuestion}
          required
          multiline
          value={receiptReason}
          onChangeText={onReceiptReason}
          maxLength={expenseLimits.reasonMax}
          error={tried ? missingReceipt : undefined}
          editable={!busy}
          testID="approve-receipt-reason"
        />
      ) : null}
    </ConfirmSheet>
  );
}

const styles = StyleSheet.create({
  amount: { ...text.amount, color: color.ink },
  about: { ...text.longText, color: color.sub },
});
