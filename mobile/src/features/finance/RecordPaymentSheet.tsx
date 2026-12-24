// No drawing: follows ApproveSheet
// M5-T06.3: writes down a payment that was already made outside the app (G-FIN-C10). It moves no money. The typed values
// belong to the page, so that they stay when the sheet closes.
import { useRef, useState } from "react";
import { StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { Button } from "../../ui/Button";
import { DateChoice } from "../../ui/DateChoice";
import { Field, FieldFrame, spokenField } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { Notice } from "../../ui/Notice";
import { RadioRow } from "../../ui/RadioRow";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { Tick } from "../../ui/Tick";
import { companyDate } from "../../workDates";
import { expenseLimits, paymentMethods, paymentProblems, type Payment } from "../expenses/expenseRules";

export type RecordPaymentSheetProps = {
  open: boolean;
  amount: string; // "₹12,500.00"
  about: string; // "Sample Safety Academy, for Manufacturing"
  expenseDate: string; // the first day that can be chosen
  zone: string; // of the company: it decides which day is today
  payment: Payment;
  onPayment: (part: Partial<Payment>) => void;
  busy: boolean;
  refused?: Partial<Payment>; // what the server said, at the field where it belongs
  onSave: () => void;
  onClose: () => void;
};

export function RecordPaymentSheet({
  open,
  amount,
  about,
  expenseDate,
  zone,
  payment,
  onPayment,
  busy,
  refused = {},
  onSave,
  onClose,
}: RecordPaymentSheetProps) {
  const [tried, setTried] = useState(false);
  const [ticked, setTicked] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    // Every payment is looked at again before it is saved
    if (open) {
      setTried(false);
      setTicked(false);
    }
  }
  const reference = useRef<TextInputInstance>(null);
  const today = companyDate(new Date(), zone);
  const problems = paymentProblems(payment, { expenseDate, today });
  const errors: Partial<Payment> = tried ? { ...refused, ...problems } : refused;
  const first =
    problems.paidDate ??
    problems.paymentMethod ??
    problems.paymentReference ??
    (ticked ? undefined : "Tick the box to say you reviewed it.");

  function save() {
    if (!first) return onSave();
    setTried(true);
    if (!problems.paidDate && !problems.paymentMethod && problems.paymentReference) reference.current?.focus();
  }

  return (
    <Sheet
      open={open}
      title="Write down the payment"
      onClose={onClose}
      busy={busy}
      error={tried ? first : undefined}
      actions={
        <>
          {busy ? null : <Button label="Go back" icon={icons.back} onPress={onClose} />}
          <Button
            kind="primary"
            label="Save payment"
            icon={icons.check}
            busy={busy}
            busyLabel="Saving…"
            testID="payment-save"
            onPress={save}
          />
        </>
      }
    >
      <View style={styles.content}>
        <View>
          <Text style={styles.amount}>{amount}</Text>
          <Text style={styles.about}>{about}</Text>
        </View>
        <Notice text="This only writes down a payment that was already made. It does not send money." />
        <DateChoice
          label="Paid on"
          required
          value={payment.paidDate}
          onChange={(paidDate) => {
            if (!busy) onPayment({ paidDate });
          }}
          timeZone={zone}
          min={expenseDate}
          max={today}
          days="back"
          sheetTitle="Pick the day of the payment"
          error={errors.paidDate}
        />
        <FieldFrame label="How" required error={errors.paymentMethod} loose>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={spokenField("How", "required", errors.paymentMethod)}
            style={styles.rows}
          >
            {paymentMethods.map((method) => (
              <RadioRow
                key={method.value}
                label={method.label}
                selected={payment.paymentMethod === method.value}
                onPress={() => {
                  if (!busy) onPayment({ paymentMethod: method.value });
                }}
              />
            ))}
          </View>
        </FieldFrame>
        <Field
          ref={reference}
          label="Reference"
          required
          help="The number from the bank, the app or the receipt."
          value={payment.paymentReference}
          onChangeText={(paymentReference) => onPayment({ paymentReference })}
          maxLength={expenseLimits.paymentReference}
          autoCapitalize="none"
          autoCorrect={false}
          error={errors.paymentReference}
          editable={!busy}
          testID="payment-reference"
        />
      </View>
      <View style={styles.tick}>
        <Tick
          label="I reviewed this amount, date and evidence"
          on={ticked}
          onChange={(on) => {
            if (!busy) setTicked(on);
          }}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.wide },
  amount: { ...text.amount, color: color.ink },
  about: { ...text.longText, color: color.sub },
  rows: { marginHorizontal: -space.lg }, // the rows go from edge to edge
  tick: { paddingBottom: space.md },
});
