// No drawing: follows Read a receipt
// Reads a receipt that is with an expense already. The found values open on the page Read a receipt.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useRamInput } from "../../../ramInput";
import { Button } from "../../../ui/Button";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { Notice } from "../../../ui/Notice";
import { RadioRow } from "../../../ui/RadioRow";
import { SelectField } from "../../../ui/SelectField";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";
import { allowedDepartments } from "../../expenses/expenseRules";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { NativeExpense } from "../../shell/workspaceTypes";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";
import { READING } from "./useReceiptReader";
import { fillsDraft, useSavedReceiptReading } from "./useSavedReceiptReading";

export type ReadSavedReceiptSheetProps = {
  open: boolean;
  expense: NativeExpense;
  onReading: (jobId: string) => void;
  onOld: () => void; // read the expense again
  onClose: () => void;
};

export function ReadSavedReceiptSheet({ open, expense, onReading, onOld, onClose }: ReadSavedReceiptSheetProps) {
  const { work } = useWorkspace();
  const { receipts } = expense;
  const [chosen, setChosen] = useState("");
  const receiptId = (receipts.find((one) => one.id === chosen) ?? receipts.at(0))?.id ?? "";
  const reading = useSavedReceiptReading(expense, receiptId, { onReading, onOld });
  const { busy, checking, problem, lockedDepartment } = reading;

  const departments = work ? allowedDepartments(work.departments, work.me) : [];
  const [picked, setPicked] = useRamInput("$existing-receipt:" + receiptId, "destination", "");
  const department =
    departments.find((one) => one.id === (lockedDepartment || picked)) ??
    departments.find((one) => one.id === expense.departmentId) ??
    (departments.length === 1 ? departments[0] : undefined);
  const [choosing, setChoosing] = useState(false);
  const [tried, setTried] = useState(false);
  const locked = busy || checking || !!lockedDepartment;
  const help =
    department && work && fillsDraft(expense, work.me.id, department.id)
      ? "You can put the values into this draft."
      : "The values go into a new draft of this department.";

  return (
    <Sheet
      open={open}
      title="Read the receipt"
      onClose={onClose}
      error={problem?.text}
      actions={
        checking || problem?.final ? undefined : (
          <Button
            kind="primary"
            label={problem || lockedDepartment ? "Try again" : "Read this receipt"}
            icon={problem || lockedDepartment ? icons.retry : icons.review}
            busy={busy}
            busyLabel="Sending…"
            testID="expense-read-start"
            onPress={() => {
              setTried(true);
              if (department) void reading.read(department.id);
            }}
          />
        )
      }
    >
      {checking ? (
        <View testID="expense-read-checking" style={styles.waits}>
          <Loading label={READING.checking.title} />
          <Text style={styles.note}>This takes a moment. You can close this and read the receipt later.</Text>
        </View>
      ) : (
        <View>
          <Text style={[styles.note, styles.intro]}>
            The server reads the photo and suggests the values. You check each one. Nothing is sent by itself.
          </Text>
          {receipts.length > 1 ? (
            <View accessibilityRole="radiogroup">
              {receipts.map((one, at) => (
                <RadioRow
                  key={one.id}
                  label={`Receipt ${at + 1} of ${receipts.length}`}
                  detail={one.fileName}
                  selected={one.id === receiptId}
                  onPress={() => {
                    if (busy || one.id === receiptId) return;
                    reading.reset();
                    setChosen(one.id);
                  }}
                />
              ))}
            </View>
          ) : null}
          <View style={styles.field}>
            {locked || departments.length === 1 ? (
              <Field label="Department" required editable={false} value={department?.name ?? ""} help={help} />
            ) : (
              <SelectField
                label="Department"
                required
                value={department?.name}
                help={help}
                error={tried && !department ? "Choose the department first." : undefined}
                onPress={() => setChoosing(true)}
              />
            )}
            {lockedDepartment && !busy && !problem ? (
              <Notice kind="red" text="No answer from the server. Try again is safe." />
            ) : null}
          </View>
        </View>
      )}
      <TaskChoiceSheet
        open={choosing}
        title="Department"
        search="Find a department"
        choices={departments.map(({ id, name }) => ({ id, label: name }))}
        value={department ? [department.id] : []}
        onChange={([id = ""]) => setPicked(id)}
        onClose={() => setChoosing(false)}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  waits: { paddingBottom: space.lg },
  note: { ...text.note, color: color.sub, paddingHorizontal: space.lg },
  intro: { paddingBottom: space.md },
  field: { paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.md },
});
