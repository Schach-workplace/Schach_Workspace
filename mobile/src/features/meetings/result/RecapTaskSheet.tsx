// No drawing: follows MeetingRecap. M9-T15.3 (G-MEET-C30): who will see the task, before it is made or linked.
import { StyleSheet, Text, View } from "react-native";
import { differenceLabel } from "../../../../../shared/communication/meetingRecap";
import { taskStatus } from "../../../taskPresentation";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { Notice } from "../../../ui/Notice";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";
import { stepSecond } from "./recapWords";
import type { RecapState } from "./useRecap";

export type RecapTaskSheetProps = {
  state: Pick<RecapState, "task" | "working" | "problem" | "closeTask">;
  visible: boolean; // false while the app checks the access
  name: (id: string) => string;
  today: string;
  onConfirm: () => void;
};

export function RecapTaskSheet({ state: { task, working, problem, closeTask }, visible, name, today, onConfirm }: RecapTaskSheetProps) {
  const preview = task?.preview;
  const existing = preview?.outcome === "existing";
  const busy = working === "makeTask";
  const known = preview?.existingTask;
  return (
    <Sheet
      open={!!task && visible}
      title={existing ? "Link this task?" : "Make a task?"}
      busy={busy}
      error={problem || undefined}
      onClose={closeTask}
      actions={
        <>
          {busy ? null : <Button label="Go back" icon={icons.back} onPress={closeTask} />}
          <Button
            kind="primary"
            label={existing ? "Link this task" : "Make task"}
            icon={icons.tasks}
            busy={busy}
            busyLabel={existing ? "Linking…" : "Making the task…"}
            testID="recap-task-confirm"
            onPress={onConfirm}
          />
        </>
      }
    >
      {task && preview ? (
        <View style={styles.content}>
          <View>
            <Text style={styles.title}>{task.item.title}</Text>
            <Text style={styles.second}>{stepSecond(task.item, name, today)}</Text>
          </View>
          {existing ? (
            <Notice
              text={`This step is a task already${known ? `: ${known.title}, ${taskStatus(known.status).label}` : ""}. Linking does not change it.`}
            />
          ) : null}
          {preview.differences.map((one) => (
            <Text key={one.field} style={styles.words}>
              {differenceLabel(one, name)}
            </Text>
          ))}
          <View>
            <Text style={styles.label}>Who can see the task</Text>
            <Text style={styles.words}>{preview.audienceUserIds.map(name).join(", ") || "Only you"}</Text>
          </View>
          {preview.roleReaderIds.length ? (
            <View>
              <Text style={styles.label}>Were not in the meeting, but their role lets them see it</Text>
              <Text style={styles.words}>{preview.roleReaderIds.map(name).join(", ")}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.wide },
  title: { ...text.rowTitle, color: color.ink },
  second: { ...text.meta, color: color.sub },
  label: { ...text.label, color: color.ink },
  words: { ...text.longText, color: color.ink },
});
