import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View, type HostInstance } from "react-native";
import { Button } from "./Button";
import { ChoiceSwitch } from "./ChoiceSwitch";
import { icons, type AppIcon } from "./icons";
import { SelectField } from "./SelectField";
import { Sheet } from "./Sheet";
import { border, color, radius, size, space, text } from "./theme";
import { useTextSize } from "./useMotion";

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const two = (value: number) => String(value).padStart(2, "0");

// "16:30" is shown as "4:30 pm"
export function timeLabel(time: string): string {
  const match = TIME.exec(time);
  if (!match) return time;
  const hour = Number(match[1]);
  return `${hour % 12 || 12}:${match[2]} ${hour < 12 ? "am" : "pm"}`;
}

export type TimeFieldProps = {
  label: string;
  required?: boolean;
  value: string; // "16:30" on the clock of the company, or "" while nothing is chosen
  onChange: (time: string) => void;
  step?: number; // minutes between two choices: 5, 10, 15 or 30
  start?: string; // where the choice begins while nothing is chosen
  icon?: AppIcon;
  help?: string; // for example the time zone: "India, IST"
  error?: string;
};

// A time without typing: hour, minutes, am or pm. It changes only with Done.
export function TimeField({
  label,
  required,
  value,
  onChange,
  step = 5,
  start = "09:00",
  icon = icons.time,
  help,
  error,
}: TimeFieldProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(start);
  const field = useRef<HostInstance>(null);
  const [hour = 0, minute = 0] = draft.split(":").map(Number);
  const late = hour >= 12;
  const set = (nextHour: number, nextMinute: number) => setDraft(`${two(nextHour)}:${two(nextMinute)}`);

  const gap = Math.min(60, Math.max(1, Math.round(step) || 1));
  const minutes = Array.from({ length: Math.ceil(60 / gap) }, (_, index) => index * gap);
  // A saved time such as 4:07 stays possible
  const saved = Number(TIME.exec(value)?.[2] ?? 0);
  if (!minutes.includes(saved)) minutes.push(saved);
  minutes.sort((a, b) => a - b);

  return (
    <>
      <SelectField
        ref={field}
        label={label}
        required={required}
        value={timeLabel(value)}
        placeholder="Choose a time"
        icon={icon}
        help={help}
        error={error}
        onPress={() => {
          setDraft(TIME.test(value) ? value : start);
          setOpen(true);
        }}
      />
      <Sheet
        open={open}
        title={label}
        onClose={() => setOpen(false)}
        returnFocusTo={field}
        actions={
          <Button
            label="Done"
            spokenLabel={`Done, ${timeLabel(draft)}`}
            kind="primary"
            icon={icons.check}
            onPress={() => {
              onChange(draft);
              setOpen(false);
            }}
          />
        }
      >
        <View style={styles.body}>
          <Text accessibilityLiveRegion="polite" style={styles.time}>
            {timeLabel(draft)}
          </Text>
          <Numbers
            label="Hour"
            numbers={HOURS}
            chosen={hour % 12 || 12}
            show={String}
            onChoose={(next) => set((next % 12) + (late ? 12 : 0), minute)}
          />
          <Numbers
            label="Minutes"
            numbers={minutes}
            chosen={minute}
            show={two}
            onChoose={(next) => set(hour, next)}
          />
          <ChoiceSwitch
            label="Morning or afternoon"
            options={HALVES}
            value={late ? "pm" : "am"}
            onChange={(half) => set((hour % 12) + (half === "pm" ? 12 : 0), minute)}
          />
        </View>
      </Sheet>
    </>
  );
}

const HOURS = Array.from({ length: 12 }, (_, index) => index + 1);
const HALVES = [
  { value: "am", label: "am" },
  { value: "pm", label: "pm" },
] as const;

type NumbersProps = {
  label: string;
  numbers: readonly number[];
  chosen: number;
  show: (value: number) => string;
  onChoose: (value: number) => void;
};

function Numbers({ label, numbers, chosen, show, onChoose }: NumbersProps) {
  const { large } = useTextSize();
  const across = large ? 4 : 6;
  const rows = Array.from({ length: Math.ceil(numbers.length / across) }, (_, row) =>
    Array.from({ length: across }, (_, column) => numbers[row * across + column]),
  );
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.group}>
      <Text style={styles.heading}>{label}</Text>
      {rows.map((row, index) => (
        <View key={index} style={styles.row}>
          {row.map((number, column) =>
            number === undefined ? (
              <View key={column} style={styles.gap} />
            ) : (
              <Pressable
                key={column}
                onPress={() => onChoose(number)}
                accessibilityRole="radio"
                accessibilityLabel={`${label} ${show(number)}`}
                aria-checked={number === chosen}
                style={({ pressed }) => [
                  styles.number,
                  number === chosen ? styles.chosen : pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.digits, number === chosen && styles.chosenDigits]}>{show(number)}</Text>
              </Pressable>
            ),
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.lg },
  time: { ...text.tabTitle, color: color.ink },
  group: { gap: space.sm },
  heading: { ...text.label, color: color.ink },
  row: { flexDirection: "row", gap: space.sm },
  gap: { flex: 1 },
  number: {
    flex: 1,
    minHeight: size.touch,
    borderRadius: radius.choice,
    borderWidth: border.button,
    borderColor: color.control,
    backgroundColor: color.card,
    alignItems: "center",
    justifyContent: "center",
  },
  chosen: { backgroundColor: color.ink, borderColor: color.ink },
  pressed: { backgroundColor: color.soft },
  digits: { ...text.label, color: color.ink },
  chosenDigits: { fontFamily: text.rowTitleHeavy.fontFamily, color: color.white },
});
