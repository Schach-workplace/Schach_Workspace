// M9-T08.2 and .3: a month with its numbers and one open day, or the days of one part of the list.
import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { wallTimeIn } from "../../../../shared/communication/meetings";
import { Loading } from "../../ui/Loading";
import { MonthGrid } from "../../ui/MonthGrid";
import { Notice } from "../../ui/Notice";
import { border, color, space, text } from "../../ui/theme";
import { companyDate } from "../../workDates";
import { shortDay, type MeetingContext } from "../meetings/list/groupMeetings";
import { useOnReturn } from "../meetings/list/useOnReturn";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { DeadlineFilters } from "../tasks/useTaskDeadlines";
import { DayList } from "./DayList";
import { useCalendarDays } from "./useCalendarDays";

export type CalendarPartProps = {
  from: string;
  to: string;
  filters: DeadlineFilters;
  now: Date;
  again: number;
  day?: string; // the open day: gives the month. Without it all the days stand in a list
  onDay?: (day: string) => void;
  onMonth?: (month: string) => void;
  onMonthName?: () => void; // choose any date
};

export function CalendarPart({ from, to, filters, now, again, day, onDay, onMonth, onMonthName }: CalendarPartProps) {
  const { work, conversations, session } = useWorkspace();
  const calendar = useCalendarDays({ from, to, filters, again });
  useOnReturn(calendar.reloadMeetings);
  const { days, missing, loading, phoneZone, companyZone } = calendar;
  const today = companyDate(now, phoneZone);
  const at = now.getTime();
  const people = work?.people;
  const me = session?.user.id ?? "";
  const context = useMemo<MeetingContext>(() => {
    const names = new Map(people?.map(({ id, name }) => [id, name]));
    const chats = new Map(conversations?.map((chat) => [chat.id, chat]));
    return { zone: phoneZone, now: at, me, personName: (id) => names.get(id), chatOf: (id) => chats.get(id) };
  }, [people, conversations, phoneZone, at, me]);
  const marks = useMemo(
    () => Object.fromEntries(days.map((one) => [one.date, one.meetings.length + one.deadlines.length])),
    [days],
  );
  const shown = days.filter((one) => (day ? one.date === day : one.meetings.length || one.deadlines.length));
  const empty = !shown.some((one) => one.meetings.length || one.deadlines.length);

  return (
    <View>
      {day && onDay ? (
        <View style={styles.month}>
          <MonthGrid
            month={from.slice(0, 7)}
            value={day}
            onSelect={onDay}
            onMonth={onMonth}
            onName={onMonthName}
            marks={marks}
            today={today}
          />
        </View>
      ) : null}
      {missing.length ? (
        <View style={styles.notices}>
          {missing.map(({ part, text: words, retry }) => (
            <Notice key={part} kind="red" text={words} action={retry && { label: "Try again", onPress: retry }} />
          ))}
        </View>
      ) : null}
      {shown.map((one) => (
        <DayList key={one.date} day={one} today={today} context={context} />
      ))}
      {loading ? (
        <Loading label="Loading meetings and deadlines" />
      ) : empty && !missing.length ? (
        <Text style={styles.note}>
          {day ? "Nothing planned on this day." : `Nothing planned from ${shortDay(from, today)} to ${shortDay(to, today)}.`}
        </Text>
      ) : null}
      {!empty && wallTimeIn(at, phoneZone) !== wallTimeIn(at, companyZone) ? (
        <Text style={styles.note}>
          {`Meetings are in the time of your phone. Deadlines are in the time of the company (${companyZone}).`}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  month: {
    paddingTop: space.near,
    paddingHorizontal: space.near,
    paddingBottom: space.sm,
    backgroundColor: color.card,
    borderTopWidth: border.line,
    borderBottomWidth: border.line,
    borderColor: color.line,
  },
  notices: { paddingTop: space.wide, paddingHorizontal: space.lg, gap: space.near },
  note: { ...text.meta, color: color.sub, paddingHorizontal: space.lg, paddingVertical: space.md },
});
