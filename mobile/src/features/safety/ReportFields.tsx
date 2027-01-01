// No drawing: follows PersonSheet (one choice in a sheet) and ExpApprove
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { RadioRow } from "../../ui/RadioRow";
import { color, space, text } from "../../ui/theme";
import { REPORT_REASONS, type Report, type ReportReason } from "./report";

/** What stands in the sheet: the reasons and a field for more words. */
export function ReportFields({ report, intro }: { report: Report; intro: string }) {
  return (
    <>
      <Text style={styles.intro}>{intro}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Reason">
        {Object.entries(REPORT_REASONS).map(([reason, label]) => (
          <RadioRow
            key={reason}
            label={label}
            selected={report.reason === reason}
            onPress={() => {
              if (!report.busy) report.setReason(reason as ReportReason);
            }}
          />
        ))}
      </View>
      <View style={styles.field}>
        <Field
          label="What happened?"
          help={report.reason === "other" ? undefined : "You can leave this empty."}
          multiline
          maxLength={1000}
          value={report.details}
          onChangeText={report.setDetails}
          editable={!report.busy}
          testID="report-details"
        />
      </View>
    </>
  );
}

export function ReportButtons({ report, onBack }: { report: Report; onBack: () => void }) {
  return (
    <>
      {report.busy ? null : <Button label="Cancel" onPress={onBack} testID="report-cancel" />}
      <Button
        kind="primary"
        label="Send report"
        icon={icons.send}
        busy={report.busy}
        busyLabel="Sending…"
        onPress={() => void report.send()}
        testID="report-send"
      />
    </>
  );
}

const styles = StyleSheet.create({
  intro: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.md },
  field: { padding: space.lg },
});
