import { useRef, useState } from "react";
import { StyleSheet, Text, View, type HostInstance } from "react-native";
import { companyDate, shiftDate } from "../workDates";
import { FieldFrame, spokenField } from "./Field";
import { FilterChip } from "./FilterChip";
import { icons } from "./icons";
import { MonthGrid, dayLabel, weekdayName } from "./MonthGrid";
import { Sheet } from "./Sheet";
import { color, keepsSize, size, space, stroke, text } from "./theme";

export type DateChoiceProps = {
  label: string;
  required?: boolean;
  value: string; // "2026-12-30", or "" while nothing is chosen
  onChange: (day: string) => void;
  timeZone: string; // of the company: it decides which day is today
  min?: string; // the first and the last day that can be chosen
  max?: string;
  days?: "ahead" | "back"; // back: Today, Yesterday and the day before, for an expense or for time
  valueNote?: string; // after the chosen day: "end of the day"
  sheetTitle?: string; // "Pick the deadline"
  help?: string;
  error?: string;
};

// Days from today
const AHEAD: readonly number[] = [0, 1, 7];
const BACK: readonly number[] = [0, -1, -2];

const chipLabel = (offset: number, day: string) => {
  if (offset === 0) return "Today";
  if (offset === 1) return "Tomorrow";
  if (offset === 7) return "In a week";
  if (offset === -1) return "Yesterday";
  return weekdayName(day);
};

// A date without typing: three quick days, and a calendar for every other day.
export function DateChoice({
  label,
  required,
  value,
  onChange,
  timeZone,
  min,
  max,
  days = "ahead",
  valueNote,
  sheetTitle = "Pick a date",
  help,
  error,
}: DateChoiceProps) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState("");
  const chosenLine = useRef<HostInstance>(null);
  const today = companyDate(new Date(), timeZone);
  const quick = (days === "back" ? BACK : AHEAD)
    .map((offset) => ({ offset, day: shiftDate(today, offset) }))
    .filter(({ day }) => (!min || day >= min) && (!max || day <= max));
  const isQuick = quick.some(({ day }) => day === value);
  const openCalendar = () => {
    const near = min && today < min ? min : max && today > max ? max : today;
    setMonth((value || near).slice(0, 7));
    setOpen(true);
  };
  const Chosen = icons.dateSet;

  return (
    <FieldFrame label={label} required={required} help={help} error={error} loose>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={spokenField(label, required && "required", error)}
        style={styles.chips}
      >
        {quick.map(({ offset, day }) => (
          <FilterChip
            key={offset}
            choice="one"
            label={chipLabel(offset, day)}
            spokenLabel={`${chipLabel(offset, day)}, ${dayLabel(day)}`}
            on={day === value}
            // Asked again on the tap: a form can stay open over midnight
            onPress={() => onChange(shiftDate(companyDate(new Date(), timeZone), offset))}
          />
        ))}
        <FilterChip
          choice="one"
          label="Pick a date"
          spokenLabel="Pick a date, opens a calendar"
          on={!!value && !isQuick}
          onPress={openCalendar}
        />
      </View>
      {value ? (
        <View ref={chosenLine} accessible accessibilityLiveRegion="polite" style={styles.chosen}>
          <Chosen size={size.fieldIcon} color={color.ink} strokeWidth={stroke.icon} style={keepsSize} />
          <Text style={styles.chosenText}>{spokenField(dayLabel(value), valueNote)}</Text>
        </View>
      ) : null}
      <Sheet open={open} title={sheetTitle} onClose={() => setOpen(false)} returnFocusTo={chosenLine}>
        <View style={styles.month}>
          {month ? (
            <MonthGrid
              month={month}
              onMonth={setMonth}
              value={value}
              today={today}
              min={min}
              max={max}
              onSelect={(day) => {
                onChange(day);
                setOpen(false);
              }}
            />
          ) : null}
        </View>
      </Sheet>
    </FieldFrame>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chosen: { flexDirection: "row", alignItems: "center", gap: space.sm, marginTop: space.sm },
  chosenText: { ...text.rowTitle, color: color.ink, flexShrink: 1 },
  month: { paddingHorizontal: space.near, paddingBottom: space.wide },
});
