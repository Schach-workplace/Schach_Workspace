// M4-T06.4: hours, day and note. The rules and the sending are in useTaskTime.
import { useState, type RefObject } from "react";
import { StyleSheet, Text, View, type HostInstance } from "react-native";
import { Button } from "../../ui/Button";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { dayLabel, MonthGrid } from "../../ui/MonthGrid";
import { Sheet } from "../../ui/Sheet";
import { color, space, text, tone } from "../../ui/theme";
import { companyDate, shiftDate } from "../../workDates";
import type { WorkTask } from "../shell/workspaceTypes";
import { HOURS_HELP, NOTE_LIMIT, type DayChoice } from "./timeRules";
import type { TaskWorkspace } from "./types";
import { useTaskTime } from "./useTaskTime";

export type LogTimeSheetProps = {
  open: boolean;
  w: TaskWorkspace;
  task: Pick<WorkTask, "id" | "timeEntries">;
  onSaved: () => Promise<void>; // reads the task again: a time entry raises its version
  onClose: () => void;
  returnFocusTo?: RefObject<HostInstance | null>;
};

export function LogTimeSheet({ open, w, task, onSaved, onClose, returnFocusTo }: LogTimeSheetProps) {
  const time = useTaskTime(w, task, { onSaved });
  const { draft, change, problems, failure, busy, zone } = time;
  const today = companyDate(new Date(), zone);
  const [month, setMonth] = useState(today.slice(0, 7));

  async function save() {
    if (await time.save()) onClose();
  }

  const DAYS: readonly { value: DayChoice; label: string; spokenLabel: string }[] = [
    { value: "today", label: "Today", spokenLabel: `Today, ${dayLabel(today)}` },
    { value: "yesterday", label: "Yesterday", spokenLabel: `Yesterday, ${dayLabel(shiftDate(today, -1))}` },
    { value: "pick", label: "Pick a date", spokenLabel: "Pick a date" },
  ];

  return (
    <Sheet
      open={open}
      title="Log time"
      onClose={onClose}
      busy={busy}
      error={failure || undefined}
      returnFocusTo={returnFocusTo}
      actions={
        <Button
          kind="primary"
          label="Save time"
          icon={icons.check}
          busy={busy}
          busyLabel="Saving…"
          testID="log-time-save"
          onPress={() => void save()}
        />
      }
    >
      <View style={styles.content}>
        <Field
          label="Hours worked"
          required
          tight
          icon={icons.effort}
          help={HOURS_HELP}
          error={problems.hours}
          keyboardType="decimal-pad"
          value={draft.hours}
          editable={!busy}
          maxLength={6}
          testID="log-time-hours"
          onChangeText={(next) => change({ hours: next })}
        />
        <View style={styles.day}>
          <Text style={styles.label}>Day</Text>
          <ChoiceSwitch label="Day" options={DAYS} value={draft.day} onChange={(day) => change({ day })} />
          {draft.day === "pick" ? (
            <>
              {draft.picked ? <Text style={styles.picked}>{dayLabel(draft.picked)}</Text> : null}
              <MonthGrid
                month={month}
                value={draft.picked || undefined}
                today={today}
                max={today}
                onMonth={setMonth}
                onSelect={(picked) => change({ picked })}
              />
            </>
          ) : null}
          {problems.day ? (
            <Text accessibilityRole="alert" style={styles.problem}>
              {problems.day}
            </Text>
          ) : null}
        </View>
        <Field
          label="Note"
          tight
          value={draft.note}
          error={problems.note}
          editable={!busy}
          maxLength={NOTE_LIMIT}
          testID="log-time-note"
          onChangeText={(note) => change({ note })}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.lg + space.xxs },
  day: { gap: space.sm },
  label: { ...text.label, color: color.ink },
  picked: { ...text.value, color: color.ink },
  problem: { ...text.metaStrong, color: tone.red[0] },
});
