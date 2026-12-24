// No drawing: follows GoalUpdate
// M6-T04.4: the reminder to write a new result. Only the owner of the goal opens it, by the bell.
import { StyleSheet, Text, View } from "react-native";
import { FeedbackContext } from "../../feedback";
import { Button } from "../../ui/Button";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { FilterChip } from "../../ui/FilterChip";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { Notice } from "../../ui/Notice";
import { OnOff } from "../../ui/OnOff";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { TimeField } from "../../ui/TimeField";
import { LAST_MONTH_DAY, useGoalReminder, WEEKDAYS, type ReminderInput } from "./useGoalReminder";

export type GoalReminderSheetProps = ReminderInput & { onClose: () => void };

/** The old banner would say each error once more. Here every error stands in the sheet. */
export function GoalReminderSheet(props: GoalReminderSheetProps) {
  return (
    <FeedbackContext.Provider value={null}>
      <ReminderForm {...props} />
    </FeedbackContext.Provider>
  );
}

const CADENCE = [
  { value: "weekly", label: "Every week" },
  { value: "monthly", label: "Every month" },
] as const;
const MONTH_DAYS = Array.from({ length: LAST_MONTH_DAY }, (_, at) => at + 1);

function ReminderForm({ onClose, ...input }: GoalReminderSheetProps) {
  const form = useGoalReminder(input);
  const { choice, set } = form;
  const ready = form.known && !form.denied;
  return (
    <Sheet
      open={input.open}
      title="Remind me"
      onClose={onClose}
      busy={form.busy}
      error={form.problem || undefined}
      actions={
        ready ? (
          <Button
            kind="primary"
            label={form.conflict ? "Load it again" : form.unsure ? "Try again" : "Save"}
            icon={form.conflict || form.unsure ? icons.retry : icons.check}
            busy={form.busy || (form.conflict && form.checking)}
            busyLabel={form.busy ? "Saving…" : "Loading…"}
            testID="reminder-save"
            onPress={() => void form.save()}
          />
        ) : undefined
      }
    >
      {form.denied ? (
        <Text style={styles.quiet}>You cannot set a reminder for this goal any more.</Text>
      ) : form.failed ? (
        <View style={styles.notice}>
          <Notice kind="red" text="Your reminder did not load." action={{ label: "Try again", onPress: form.retry }} />
        </View>
      ) : !form.known ? (
        <Loading label="Loading your reminder" />
      ) : (
        <View testID="reminder-form" pointerEvents={form.locked ? "none" : "auto"}>
          <OnOff
            label="Remind me to update the result"
            detail="Only you get it."
            value={choice.enabled}
            onChange={(enabled) => set({ enabled })}
          />
          {choice.enabled ? (
            <View style={styles.form}>
              <ChoiceSwitch
                label="How often"
                options={CADENCE}
                value={choice.cadence}
                onChange={(cadence) => set({ cadence })}
              />
              {choice.cadence === "weekly" ? (
                <View accessibilityRole="radiogroup" accessibilityLabel="Day of the week" style={styles.chips}>
                  {WEEKDAYS.map((day, at) => (
                    <FilterChip
                      key={day}
                      choice="one"
                      label={day.slice(0, 3)}
                      spokenLabel={day}
                      on={choice.weekday === at + 1}
                      testID={`reminder-day-${at + 1}`}
                      onPress={() => set({ weekday: at + 1 })}
                    />
                  ))}
                </View>
              ) : (
                <View style={styles.month}>
                  <View accessibilityRole="radiogroup" accessibilityLabel="Day of the month" style={styles.chips}>
                    {MONTH_DAYS.map((day) => (
                      <FilterChip
                        key={day}
                        choice="one"
                        label={String(day)}
                        spokenLabel={`Day ${day}`}
                        on={choice.monthDay === day}
                        onPress={() => set({ monthDay: day })}
                      />
                    ))}
                  </View>
                  <Text style={styles.help}>Every month has these days.</Text>
                </View>
              )}
              <TimeField
                label="Time"
                help="Company time"
                step={15}
                value={choice.localTime}
                onChange={(localTime) => set({ localTime })}
              />
            </View>
          ) : null}
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  form: { padding: space.lg, gap: space.fields },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  month: { gap: space.sm },
  help: { ...text.meta, color: color.sub },
  quiet: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.lg },
  notice: { paddingHorizontal: space.lg, paddingBottom: space.lg },
});
