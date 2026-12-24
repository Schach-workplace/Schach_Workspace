// No drawing: follows Reports
// M6-T06.2 (G-KPI-C17): keep a copy of the report of the screen. The server copies only days that are over.
import { StyleSheet, Text, View } from "react-native";
import { FeedbackContext } from "../../feedback";
import { Button } from "../../ui/Button";
import { FactRow } from "../../ui/FactRow";
import { icons } from "../../ui/icons";
import { Notice } from "../../ui/Notice";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { copyPeriod } from "./copyWords";
import { periodWords } from "./reportWeeks";
import type { ReportFilters } from "./useReport";
import { useKeepCopy } from "./useKeepCopy";

export type KeepCopySheetProps = {
  open: boolean;
  onClose: () => void;
  filters: ReportFilters;
  filterWords: string; // "Aditi Rao, Finance"
  today: string;
  zone: string;
  onMade: (snapshotId: string) => void;
};

/** The old banner would say each error once more. Here every error stands in the sheet. */
export function KeepCopySheet(props: KeepCopySheetProps) {
  return (
    <FeedbackContext.Provider value={null}>
      <KeepCopy {...props} />
    </FeedbackContext.Provider>
  );
}

function KeepCopy({ open, onClose, filters, filterWords, today, zone, onMade }: KeepCopySheetProps) {
  const keep = useKeepCopy(onMade);
  const { from, to, note } = copyPeriod(filters, today);
  const { ownerId, departmentId, projectId } = filters;
  const request = {
    from,
    to,
    reportZone: zone,
    basis: "task_history_v1" as const,
    filters: { ownerId, departmentId, projectId },
  };
  const { sent } = keep;
  const same = !sent || JSON.stringify(sent.filters) === JSON.stringify(request.filters);
  return (
    <Sheet
      open={open}
      title="Keep a copy of this report"
      onClose={onClose}
      busy={keep.busy}
      error={keep.error || undefined}
      actions={
        <>
          {sent && !keep.busy ? <Button label="Start again" icon={icons.undo} onPress={keep.forget} /> : null}
          <Button
            kind="primary"
            label={sent ? "Try again" : "Keep a copy"}
            icon={sent ? icons.retry : icons.copy}
            busy={keep.busy}
            busyLabel="Making the copy…"
            testID="report-keep"
            onPress={() => void keep.make(request)}
          />
        </>
      }
    >
      <View style={styles.around}>
        <Text style={styles.words}>The numbers of a copy do not change later.</Text>
      </View>
      <FactRow icon={icons.date} label="Time" value={periodWords(sent ?? request)} />
      <FactRow icon={icons.filters} label="For" value={same ? filterWords : "The filters that you sent before"} />
      {note && !sent ? (
        <View style={styles.around}>
          <Notice text={note} />
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  around: { paddingHorizontal: space.lg, paddingVertical: space.md },
  words: { ...text.longText, color: color.ink },
});
