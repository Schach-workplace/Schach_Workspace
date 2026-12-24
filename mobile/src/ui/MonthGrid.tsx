import { Pressable, StyleSheet, Text, View } from "react-native";
import { calendarMonth } from "../deadlineAgenda";
import { icons } from "./icons";
import { border, color, radius, size, space, stroke, text } from "./theme";
import { useTextSize } from "./useMotion";

// Days are plain dates ("2026-12-30") that already belong to the company time zone.
// Noon in UTC keeps the same day everywhere.
const noon = (day: string) => new Date(`${day}T12:00:00Z`);
const shortDay = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});
const longDay = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long" });
const longMonth = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" });

const pick = (format: Intl.DateTimeFormat, day: string, order: Intl.DateTimeFormatPartTypes[]) => {
  if (Number.isNaN(noon(day).getTime())) return day; // no date: show what came, never stop the screen
  const parts = format.formatToParts(noon(day));
  return order.map((type) => parts.find((part) => part.type === type)?.value ?? "").join(" ");
};

// "Wed 30 Dec 2026"
export const dayLabel = (day: string) => pick(shortDay, day, ["weekday", "day", "month", "year"]);
// "Monday"
export const weekdayName = (day: string) => longDay.format(noon(day));
// "December 2026"
export const monthLabel = (month: string) => pick(longMonth, `${month.slice(0, 7)}-01`, ["month", "year"]);

const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export type MonthGridProps = {
  month: string; // "2026-12"
  value?: string; // the chosen day, "2026-12-30"
  onSelect: (day: string) => void;
  onMonth?: (month: string) => void; // gives the line with the name of the month and two arrows
  onName?: () => void; // a press on the name of the month, to choose any date
  marks?: Readonly<Record<string, number>>; // how many things a day has. With marks the days are larger
  today?: string; // companyDate(new Date(), timeZone)
  min?: string; // days before it cannot be chosen
  max?: string;
};

// One month, Monday first. Used to choose a date, and with marks as the calendar.
export function MonthGrid({ month, value, onSelect, onMonth, onName, marks, today, min, max }: MonthGridProps) {
  const { large } = useTextSize();
  const { from, days } = calendarMonth(month);
  const before = (noon(from).getUTCDay() + 6) % 7;
  const cells: (string | null)[] = [...Array<null>(before).fill(null), ...days];
  while (cells.length % 7) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
  const Before = icons.previous;
  const Next = icons.open;
  const move = (by: number) => onMonth?.(calendarMonth(from, by).from.slice(0, 7));

  return (
    <View>
      {onMonth ? (
        <View style={styles.head}>
          <Pressable
            onPress={() => move(-1)}
            accessibilityRole="button"
            accessibilityLabel="Month before"
            style={({ pressed }) => [styles.arrow, pressed && styles.pressed]}
          >
            <Before size={size.topBarIcon} color={color.ink} strokeWidth={stroke.icon} />
          </Pressable>
          {onName ? (
            <Pressable
              onPress={onName}
              accessibilityRole="button"
              accessibilityLabel={`${monthLabel(from)}. Go to a date`}
              accessibilityLiveRegion="polite"
              testID="calendar-go-to"
              style={({ pressed }) => [styles.name, pressed && styles.pressed]}
            >
              <Text style={styles.month}>{monthLabel(from)}</Text>
            </Pressable>
          ) : (
            <Text accessibilityLiveRegion="polite" style={styles.month}>
              {monthLabel(from)}
            </Text>
          )}
          <Pressable
            onPress={() => move(1)}
            accessibilityRole="button"
            accessibilityLabel="Next month"
            style={({ pressed }) => [styles.arrow, pressed && styles.pressed]}
          >
            <Next size={size.topBarIcon} color={color.ink} strokeWidth={stroke.icon} />
          </Pressable>
        </View>
      ) : null}
      {/* Every day says its own weekday */}
      <View aria-hidden style={styles.week}>
        {WEEK.map((name) => (
          <Text key={name} style={styles.weekday}>
            {large ? name.slice(0, 1) : name}
          </Text>
        ))}
      </View>
      {weeks.map((week, row) => (
        <View key={row} style={styles.week}>
          {week.map((day, column) => {
            if (!day) return <View key={column} style={styles.cell} />;
            const number = String(Number(day.slice(8)));
            if ((min && day < min) || (max && day > max))
              return (
                <View key={column} aria-hidden style={[styles.cell, styles.off, marks && styles.offLarge]}>
                  <Text style={styles.offText}>{number}</Text>
                </View>
              );
            const chosen = day === value;
            const now = day === today;
            const count = marks?.[day] ?? 0;
            const items = marks ? (count ? `, ${count} ${count === 1 ? "item" : "items"}` : ", no items") : "";
            return (
              <View key={column} style={styles.cell}>
                <Pressable
                  onPress={() => onSelect(day)}
                  accessibilityRole="button"
                  accessibilityLabel={`${dayLabel(day)}${items}${now ? ", today" : ""}`}
                  aria-selected={chosen}
                  style={({ pressed }) => [
                    marks ? styles.dayLarge : styles.day,
                    now && styles.today,
                    chosen ? styles.chosen : pressed && styles.pressed,
                  ]}
                >
                  <Text
                    style={[
                      marks ? styles.numberLarge : styles.number,
                      !marks && (now || chosen) && styles.strong,
                      chosen && styles.onChosen,
                    ]}
                  >
                    {number}
                  </Text>
                  {/* Also there when it is empty, so that the numbers of a week stay on one line */}
                  {marks ? (
                    <View style={[styles.count, count > 0 && (chosen ? styles.countChosen : styles.countOn)]}>
                      <Text style={[styles.countText, chosen && styles.countTextChosen]}>{count || " "}</Text>
                    </View>
                  ) : null}
                </Pressable>
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingBottom: space.xs },
  arrow: {
    minWidth: size.topBarBack, // 48
    minHeight: size.topBarBack,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  name: { minHeight: size.topBarBack, flexShrink: 1, paddingHorizontal: space.md, borderRadius: radius.pill, justifyContent: "center" },
  month: { ...text.workTitle, color: color.ink, flexShrink: 1, textAlign: "center" },
  week: { flexDirection: "row" },
  weekday: { ...text.metaSemi, color: color.sub, flex: 1, textAlign: "center", paddingVertical: space.snug },
  cell: { flex: 1, minWidth: 0 },
  off: { minHeight: size.button, alignItems: "center", justifyContent: "center" },
  offLarge: { minHeight: size.field },
  offText: { ...text.body, color: color.dayOff, textDecorationLine: "line-through" },
  day: {
    alignSelf: "center",
    minWidth: size.button, // 46
    minHeight: size.button,
    borderRadius: radius.pill,
    borderWidth: border.control,
    borderColor: "transparent",
    alignItems: "center",
    justifyContent: "center",
  },
  dayLarge: {
    minHeight: size.field, // 54
    borderRadius: radius.field,
    borderWidth: border.control,
    borderColor: "transparent",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xxs,
  },
  today: { borderColor: color.ink },
  chosen: { backgroundColor: color.ink, borderColor: color.ink },
  pressed: { backgroundColor: color.soft },
  number: { ...text.body, color: color.ink },
  numberLarge: { ...text.workTitle, color: color.ink },
  strong: { fontFamily: text.rowTitleHeavy.fontFamily },
  onChosen: { color: color.white },
  count: {
    minWidth: size.buttonIcon, // 20
    paddingHorizontal: space.snug,
    paddingVertical: border.line,
    borderRadius: radius.pill,
    alignItems: "center",
  },
  countOn: { backgroundColor: color.ink },
  countChosen: { backgroundColor: color.white },
  countText: { ...text.tabActive, color: color.white },
  countTextChosen: { color: color.ink },
});
