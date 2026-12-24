// M9-T05.3: when the phones of all people remind them (G-MEET-D06). New meeting has the same sheet.
import { StyleSheet, Text, View } from "react-native";
import { MEETING_REMINDER_CHOICES } from "../../../../shared/communication/meetings";
import { RadioRow } from "../../ui/RadioRow";
import { Sheet, type SheetProps } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { reminderWords } from "./meetingWords";

export type ReminderSheetProps = Pick<SheetProps, "open" | "onClose" | "busy" | "returnFocusTo"> & {
  value: number; // minutes, -1 is no reminder
  onChange: (minutes: number) => void;
};

export function ReminderSheet({ value, onChange, ...sheet }: ReminderSheetProps) {
  return (
    <Sheet title="Reminder" {...sheet}>
      <Text style={styles.note}>For all people of this meeting</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Reminder">
        {MEETING_REMINDER_CHOICES.map((minutes) => (
          <RadioRow
            key={minutes}
            label={reminderWords(minutes)}
            selected={minutes === value}
            onPress={() => onChange(minutes)}
          />
        ))}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  note: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.md },
});
