// M9-T06.3: the fields that New meeting and Edit meeting share, in the order of the design. The parts that are not the
// same come from the page: who is invited, One time or Repeats, and the chat.
import { useState, type ReactNode } from "react";
import { StyleSheet, View, type HostInstance } from "react-native";
import { wallTimeIn, type MeetingForm } from "../../../../shared/communication/meetings";
import { DateChoice } from "../../ui/DateChoice";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { Notice } from "../../ui/Notice";
import { SelectField } from "../../ui/SelectField";
import { TimeField } from "../../ui/TimeField";
import { space } from "../../ui/theme";
import { useTextSize } from "../../ui/useMotion";
import { LengthField } from "./LengthField";
import type { MeetingField } from "./meetingFormCheck";
import { startNotes } from "./meetingTimes";
import { reminderWords } from "./meetingWords";
import { ReminderSheet } from "./ReminderSheet";
import { RepeatFields } from "./RepeatFields";
import { TimeZoneRow } from "./TimeZoneRow";

export type MeetingFieldsProps = {
  form: MeetingForm;
  set: (patch: Partial<MeetingForm>) => void;
  errors: Partial<Record<MeetingField, string>>;
  onPlace: (field: MeetingField, view: HostInstance | null) => void; // to move to the first field with an error
  now: number;
  phoneZone: string;
  companyZone: string;
  people: ReactNode;
  when?: ReactNode;
  children?: ReactNode; // under the reminder
};

export function MeetingFields({
  form, set, errors, onPlace, now, phoneZone, companyZone, people, when, children,
}: MeetingFieldsProps) {
  const { large } = useTextSize();
  const [reminder, setReminder] = useState(false);
  const planned = form.kind !== "instant";
  const today = wallTimeIn(now, form.timeZone).slice(0, 10);
  return (
    <View style={styles.form}>
      <View ref={(view) => onPlace("people", view)} collapsable={false}>
        {people}
      </View>
      <View ref={(view) => onPlace("title", view)} collapsable={false}>
        <Field
          label="Meeting title"
          required
          value={form.title}
          onChangeText={(title) => set({ title })}
          error={errors.title}
          testID="meeting-title"
        />
      </View>
      <View ref={(view) => onPlace("about", view)} collapsable={false}>
        <Field
          label="What is it about?"
          value={form.description}
          onChangeText={(description) => set({ description })}
          multiline
          help="Optional. All invited people can read it."
          error={errors.about}
          testID="meeting-about"
        />
      </View>
      {when}
      {planned ? (
        <DateChoice
          label="Day"
          required
          value={form.date}
          onChange={(date) => set({ date })}
          timeZone={form.timeZone}
          // The first date of a running series can be over
          min={form.date < today ? form.date : today}
          sheetTitle="Pick the day"
        />
      ) : null}
      <View ref={(view) => onPlace("start", view)} collapsable={false} style={styles.time}>
        <View style={large ? styles.fields : styles.columns}>
          {planned ? (
            <View style={large ? undefined : styles.column}>
              <TimeField label="Starts" value={form.time} onChange={(time) => set({ time })} error={errors.start} />
            </View>
          ) : null}
          <View style={large ? undefined : styles.column}>
            <LengthField
              value={form.durationMinutes}
              onChange={(durationMinutes) => set({ durationMinutes })}
              error={errors.length}
            />
          </View>
        </View>
        {planned
          ? startNotes(`${form.date}T${form.time}`, form.timeZone, phoneZone, now).map((note) => (
              <Notice key={note} icon={icons.time} text={note} />
            ))
          : null}
      </View>
      {form.kind === "recurring" ? (
        <View ref={(view) => onPlace("ends", view)} collapsable={false}>
          <RepeatFields form={form} set={set} errors={errors} />
        </View>
      ) : null}
      {planned ? (
        <>
          <TimeZoneRow value={form.timeZone} companyZone={companyZone} onChange={(timeZone) => set({ timeZone })} />
          <SelectField
            label="Reminder"
            icon={icons.inbox}
            value={reminderWords(form.reminderMinutes)}
            onPress={() => setReminder(true)}
          />
          <ReminderSheet
            open={reminder}
            value={form.reminderMinutes}
            onChange={(reminderMinutes) => {
              set({ reminderMinutes });
              setReminder(false);
            }}
            onClose={() => setReminder(false)}
          />
        </>
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.xl },
  time: { gap: space.md },
  fields: { gap: space.xl },
  columns: { flexDirection: "row", alignItems: "flex-start", gap: space.near },
  column: { flex: 1, minWidth: 0 },
});
