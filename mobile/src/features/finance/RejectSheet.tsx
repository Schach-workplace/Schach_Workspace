// M5-T05.3: asks why, before an expense is rejected. The sender reads the reason, so it is required (G-FIN-D04).
import { StyleSheet, Text, View } from "react-native";
import { icons } from "../../ui/icons";
import { ReasonSheet } from "../../ui/ReasonSheet";
import { color, text } from "../../ui/theme";
import { expenseLimits } from "../expenses/expenseRules";

export type RejectSheetProps = {
  open: boolean;
  amount: string; // "₹12,500.00"
  about: string; // "Sample Safety Academy, for Manufacturing"
  sender: string; // "Ananya", or "the sender" when the name is not known
  reason: string; // kept by the page while the app runs
  onReason: (words: string) => void;
  busy: boolean;
  error?: string;
  onReject: () => void;
  onClose: () => void;
};

export function RejectSheet({
  open,
  amount,
  about,
  sender,
  reason,
  onReason,
  busy,
  error,
  onReject,
  onClose,
}: RejectSheetProps) {
  return (
    <ReasonSheet
      open={open}
      title="Reject this expense?"
      label={`Tell ${sender} why`}
      help={`Write at least ${expenseLimits.reasonMin} letters, so the person knows what to do.`}
      minLength={expenseLimits.reasonMin}
      maxLength={expenseLimits.reasonMax}
      confirmLabel="Reject expense"
      confirmIcon={icons.close}
      busy={busy}
      busyLabel="Rejecting…"
      error={error}
      draft={reason}
      onDraft={onReason}
      onConfirm={onReject}
      onClose={onClose}
    >
      <View>
        <Text style={styles.amount}>{amount}</Text>
        <Text style={styles.about}>{about}</Text>
      </View>
    </ReasonSheet>
  );
}

const styles = StyleSheet.create({
  amount: { ...text.amountSmall, color: color.ink },
  about: { ...text.longText, color: color.sub },
});
