// M9-T08: the calendar with meetings and task deadlines, as a month or as a list.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { AGENDA_DAYS, calendarMonth, defaultAgendaFilters } from "../../deadlineAgenda";
import { Button } from "../../ui/Button";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { FloatingButton } from "../../ui/FloatingButton";
import { icons } from "../../ui/icons";
import { useMessage } from "../../ui/Message";
import { MonthGrid, monthLabel } from "../../ui/MonthGrid";
import { Sheet } from "../../ui/Sheet";
import { space } from "../../ui/theme";
import { companyDate, shiftDate } from "../../workDates";
import { useClock } from "../home/useClock";
import { shortDay } from "../meetings/list/groupMeetings";
import { deviceTimeZone } from "../meetings/useMeetingCalendar";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { CalendarFileSheet } from "../tasks/CalendarFileSheet";
import { DeadlineFiltersSheet } from "../tasks/DeadlineFiltersSheet";
import { MAX_DEADLINE_DAYS, type DeadlineFilters } from "../tasks/useTaskDeadlines";
import { CalendarPart } from "./CalendarPart";

type Look = "month" | "list";
type OpenSheet = "" | "filters" | "share" | "date";

export function CalendarScreen() {
  const w = useWorkspace();
  // Another company, person or right starts the page again
  return <CalendarPage key={`${w.company}:${w.session?.user.id}:${w.policyEpoch}`} />;
}

function CalendarPage() {
  const w = useWorkspace();
  const { company, work } = w;
  const say = useMessage();
  const now = useClock(w.foreground);
  const today = companyDate(now, deviceTimeZone(work?.company.timezone || "Asia/Kolkata"));
  const [view, setView] = useState<Look>("month");
  // The open day of the month, and the first day of the list
  const [day, setDay] = useState(today);
  const [parts, setParts] = useState(1); // of the list, 28 days each
  const [filters, setFilters] = useState<DeadlineFilters>(defaultAgendaFilters);
  const [open, setOpen] = useState<OpenSheet>("");
  const [dateMonth, setDateMonth] = useState(today.slice(0, 7));
  const [again, setAgain] = useState(0);

  const goTo = (date: string) => {
    setDay(date);
    setParts(1);
    setOpen("");
  };
  const chooseDate = () => {
    setDateMonth(day.slice(0, 7));
    setOpen("date");
  };
  const month = calendarMonth(day);
  const [from, to] =
    view === "month" ? [month.from, month.to] : [day, shiftDate(day, parts * AGENDA_DAYS - 1)];
  // The server puts 84 days at most in one file. The sheet says the days
  const lastOfFile = shiftDate(from, MAX_DEADLINE_DAYS - 1);
  const filtered = !!(filters.departmentId || filters.ownerId || filters.projectId || !filters.openOnly);
  const canCreate = !!w.foreground && !!work && work.me.role !== "viewer";

  const share = () => {
    if (filters.projectId)
      say({
        kind: "missing",
        title: "The file cannot follow the project filter",
        detail: "Set Project to All projects, then share.",
      });
    else setOpen("share");
  };

  return (
    <PageFrame
      page="/calendar"
      title="Calendar"
      subtitle={view === "month" ? monthLabel(day) : `${shortDay(from, today)} to ${shortDay(to, today)}`}
      offlineTitle="Calendar needs internet"
      onRefresh={() => setAgain((n) => n + 1)}
      refreshing={false}
      actions={[
        {
          icon: icons.filters,
          label: filtered ? "Filter deadlines, a filter is on" : "Filter deadlines",
          onPress: () => setOpen("filters"),
          testID: "calendar-filters",
        },
        { icon: icons.share, label: "Share deadlines as a calendar file", onPress: share, testID: "calendar-share" },
      ]}
      floating={
        canCreate ? (
          <FloatingButton
            main={{
              label: "New meeting",
              icon: icons.newMeeting,
              onPress: () => router.push({ pathname: "/meeting/new", params: { company } }),
              testID: "calendar-new",
            }}
          />
        ) : undefined
      }
    >
      <View style={styles.head}>
        <ChoiceSwitch<Look>
          label="View"
          value={view}
          onChange={setView}
          options={[
            { value: "month", label: "Month" },
            { value: "list", label: "List" },
          ]}
        />
        <View style={styles.tools}>
          {day === today ? null : <Button label="Today" onPress={() => goTo(today)} testID="calendar-today" />}
          {/* In the month the name of the month does this */}
          {view === "list" ? (
            <Button label="Go to a date" icon={icons.date} onPress={chooseDate} testID="calendar-go-to" />
          ) : null}
          {filtered ? (
            <Button label="Filter is on" icon={icons.filters} onPress={() => setOpen("filters")} testID="calendar-filter-on" />
          ) : null}
        </View>
      </View>
      {view === "month" ? (
        <CalendarPart
          from={from}
          to={to}
          filters={filters}
          now={now}
          again={again}
          day={day}
          onDay={goTo}
          onMonthName={chooseDate}
          onMonth={(next) => goTo(next === today.slice(0, 7) ? today : `${next}-01`)}
        />
      ) : (
        <>
          {Array.from({ length: parts }, (_, i) => {
            const first = shiftDate(day, i * AGENDA_DAYS);
            return (
              <CalendarPart
                key={first}
                from={first}
                to={shiftDate(first, AGENDA_DAYS - 1)}
                filters={filters}
                now={now}
                again={again}
              />
            );
          })}
          <View style={styles.more}>
            <Button
              label={`Show the next ${AGENDA_DAYS} days`}
              onPress={() => setParts((n) => n + 1)}
              testID="calendar-more"
            />
          </View>
        </>
      )}

      <Sheet open={open === "date"} title="Go to a date" onClose={() => setOpen("")}>
        <View style={styles.date}>
          <MonthGrid month={dateMonth} value={day} today={today} onMonth={setDateMonth} onSelect={goTo} />
        </View>
      </Sheet>
      <DeadlineFiltersSheet
        open={open === "filters"}
        filters={filters}
        onChange={setFilters}
        onClose={() => setOpen("")}
      />
      <CalendarFileSheet
        open={open === "share"}
        from={from}
        to={to < lastOfFile ? to : lastOfFile}
        filters={filters}
        onClose={() => setOpen("")}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  head: { paddingVertical: space.md, paddingHorizontal: space.lg, gap: space.near },
  tools: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  more: { padding: space.lg, alignItems: "center" },
  date: { paddingHorizontal: space.lg },
});
