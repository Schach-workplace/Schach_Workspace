import { repeatDates } from "../../../../shared/taskRecurrence";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { TaskCreateDraft } from "../../taskCreateModel";
import { dayLabel } from "../../ui/MonthGrid";
import { Notice } from "../../ui/Notice";
import { RadioRow } from "../../ui/RadioRow";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { canRepeat, nextRepeatDate, repeat, REPEAT_NEEDS_ALL_DAY } from "./taskRepeat";

type Values = Pick<TaskCreateDraft, "recurrence" | "deadlineMode">;

export type RepeatSheetProps = Values & {
  open: boolean;
  dueDate: string;
  onChange: (change: Partial<Values>) => void;
  onClose: () => void;
};

export function RepeatSheet({ open, recurrence, deadlineMode, dueDate, onChange, onClose }: RepeatSheetProps) {
  // Tapped while the deadline has a time: it counts only after "Change to all day"
  const [wanted, setWanted] = useState("");
  const timed = deadlineMode === "timed";
  const upcoming = repeatDates(dueDate, recurrence);
  const close = () => {
    setWanted("");
    onClose();
  };
  return (
    <Sheet open={open} title="Repeat this task" onClose={close}>
      <Text style={styles.intro}>When this task is done, the next one is made.</Text>
      {upcoming.length ? (
        <Text accessibilityLiveRegion="polite" style={styles.intro}>
          Next deadlines: {upcoming.map((date) => dayLabel(date)).join(" \u00b7 ")}
        </Text>
      ) : null}
      {timed ? (
        <View style={styles.notice}>
          <Notice
            kind={wanted ? "red" : "grey"}
            text={REPEAT_NEEDS_ALL_DAY}
            action={{
              label: "Change to all day",
              onPress: () => {
                onChange({ deadlineMode: "all_day", ...(wanted ? { recurrence: wanted } : {}) });
                // With a choice it is done. Without one the person still has to choose
                if (wanted) close();
              },
            }}
          />
        </View>
      ) : null}
      <View accessibilityRole="radiogroup">
        {repeat.map(({ id, label }) => {
          const next = nextRepeatDate(dueDate, id);
          return (
            <RadioRow
              key={id}
              label={label}
              detail={next ? `Next deadline: ${dayLabel(next)}` : undefined}
              selected={recurrence === id}
              onPress={() => {
                if (!canRepeat(deadlineMode, id)) {
                  setWanted(id);
                  return;
                }
                onChange({ recurrence: id });
                close();
              }}
            />
          );
        })}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  intro: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.wide },
  notice: { paddingHorizontal: space.lg, paddingBottom: space.wide },
});
