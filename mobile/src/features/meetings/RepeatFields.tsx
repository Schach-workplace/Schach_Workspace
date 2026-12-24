// How a meeting repeats (G-MEET-C07), and one sentence that says the result.
import { StyleSheet, Text, View } from "react-native";
import {
  MEETING_WEEKDAYS,
  type MeetingForm,
  type MeetingFrequency,
  type MeetingWeekday,
} from "../../../../shared/communication/meetings";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { DateChoice } from "../../ui/DateChoice";
import { Field, FieldFrame } from "../../ui/Field";
import { FilterChip } from "../../ui/FilterChip";
import { icons } from "../../ui/icons";
import { Notice } from "../../ui/Notice";
import { color, space, text } from "../../ui/theme";
import { lastRepeatDay, weekdayOf, type MeetingField } from "./meetingFormCheck";
import { repeatWords, weekdayWords } from "./meetingWords";

const OFTEN: readonly { value: MeetingFrequency; label: string }[] = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
];
const UNITS: Record<MeetingFrequency, string> = { daily: "days", weekly: "weeks", monthly: "months" };
const ENDS: readonly { value: MeetingForm["end"]; label: string; spokenLabel: string }[] = [
  { value: "count", label: "After a number", spokenLabel: "After a number of meetings" },
  { value: "until", label: "On a day", spokenLabel: "On a day" },
];

export type RepeatFieldsProps = {
  form: MeetingForm;
  set: (patch: Partial<MeetingForm>) => void;
  errors: Partial<Record<MeetingField, string>>;
};

export function RepeatFields({ form, set, errors }: RepeatFieldsProps) {
  const { frequency, interval, end, count, until, date } = form;
  // Without a choice it is the day of the first meeting
  const days = form.byDay.length ? form.byDay : [weekdayOf(date)];
  const toggle = (day: MeetingWeekday) =>
    set({ byDay: MEETING_WEEKDAYS.filter((one) => (one === day ? !days.includes(one) : days.includes(one))) });
  const right = !errors.every && !errors.days && !errors.ends && (end === "count" || !!until);
  return (
    <View style={styles.fields}>
      <View>
        <Text style={styles.label}>How often</Text>
        <ChoiceSwitch label="How often" options={OFTEN} value={frequency} onChange={(next) => set({ frequency: next })} />
      </View>
      <Field
        label={`Every how many ${UNITS[frequency]}`}
        value={String(interval)}
        onChangeText={(words) => set({ interval: words })}
        keyboardType="number-pad"
        maxLength={2}
        error={errors.every}
        testID="meeting-every"
      />
      {frequency === "weekly" ? (
        <FieldFrame label="On which days" error={errors.days} loose>
          <View style={styles.days}>
            {MEETING_WEEKDAYS.map((day) => (
              <FilterChip key={day} label={weekdayWords[day]} on={days.includes(day)} onPress={() => toggle(day)} />
            ))}
          </View>
        </FieldFrame>
      ) : null}
      <View>
        <Text style={styles.label}>Ends</Text>
        <ChoiceSwitch label="Ends" options={ENDS} value={end} onChange={(next) => set({ end: next })} />
      </View>
      {end === "count" ? (
        <Field
          label="How many meetings"
          value={String(count)}
          onChangeText={(words) => set({ count: words })}
          keyboardType="number-pad"
          maxLength={3}
          error={errors.ends}
          testID="meeting-count"
        />
      ) : (
        <DateChoice
          label="Last day"
          required
          value={until}
          onChange={(day) => set({ until: day })}
          timeZone={form.timeZone}
          min={date}
          max={lastRepeatDay(date)}
          sheetTitle="Pick the last day"
          error={errors.ends}
        />
      )}
      {right ? (
        <Notice
          icon={icons.repeat}
          text={repeatWords({
            frequency,
            interval: Number(interval),
            byDay: days,
            ...(end === "count" ? { count: Number(count) } : { until }),
          })}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fields: { gap: space.xl },
  label: { ...text.label, color: color.ink, marginBottom: space.sm },
  days: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
