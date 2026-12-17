import CalendarExport from "./CalendarExport";
import CallRecordings from "./CallRecordings";
import MeetingRecap from "./MeetingRecap";
import MeetingsSection from "./MeetingsSection";
import DeadlinePicker from "./DeadlinePicker";
import {
  EmptyState,
  RecordCard,
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
import { useState } from "react";
import { SectionList } from "react-native";
import { Text, Box } from "./GluestackUI";
import { router } from "expo-router";
import { Page, useWorkspace } from "./Workspace";
import { Action, ui } from "./ConnectUI";
import { useExecutionRead } from "./execution";
import { companyDate, formatWorkDate, shiftDate } from "./workDates";
import {
  AGENDA_DAYS,
  agendaPath,
  calendarMonth,
  groupAgenda,
  type AgendaView,
} from "./deadlineAgenda";
import { copy as copyStyle } from "./copy";
import { taskStatus } from "./taskPresentation";
/** Read-only, day-grouped view of open deadlines from /planning/calendar. */
export default function DeadlineAgenda() {
  const w = useWorkspace();
  const zone = w.work?.company.timezone || "Asia/Kolkata";
  const [exporting, setExporting] = useState(false);
  const [recapCall, setRecapCall] = useState("");
  const [start, setStart] = useState(() => companyDate(new Date(), zone));
  const [mode, setMode] = useState<"agenda" | "month">("agenda");
  const [dayFilter, setDayFilter] = useState("");
  const month = calendarMonth(start);
  const [from, to] = mode === "month" ? [month.from, month.to] : [start, shiftDate(start, AGENDA_DAYS - 1)];
  const agenda = useExecutionRead<AgendaView>(agendaPath(from, to));
  const complete = agenda.ready && agenda.data?.complete === true;
  const sections = complete
    ? groupAgenda(agenda.data!.tasks, zone).map(({ date, rows }) => ({
        key: date,
        date,
        data: rows,
      }))
    : [];
  const visibleSections = dayFilter && mode === "month"
    ? sections.filter(({ date }) => date === dayFilter) : sections;
  const counts = new Map(sections.map(({ date, data }) => [date, data.length]));
  function goTo(date: string) {
    if (!date) return;
    setExporting(false);
    setDayFilter("");
    setStart(date);
  }
  function step(direction: number) {
    goTo(mode === "month" ? calendarMonth(start, direction).from : shiftDate(start, direction * AGENDA_DAYS));
  }
  const person = (id: string) =>
    w.work?.people.find((p) => p.id === id)?.name || "Unassigned";
  const day = (date: string) =>
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "UTC",
      weekday: "short",
      day: "numeric",
      month: "short",
    }).format(new Date(date + "T12:00:00Z"));
  return (
    <Page scroll={false} safeBottom>
      <SectionList
        sections={visibleSections}
        keyExtractor={({ task }) => task.id}
        contentContainerStyle={mobileUI.listContent}
        stickySectionHeadersEnabled={false}
        showsVerticalScrollIndicator={false}
        refreshing={agenda.loading}
        onRefresh={agenda.retry}
        ListHeaderComponent={
          <Box style={copyStyle.stack}>
            <ScreenHeading title="Deadline agenda" />
            <Surface>
              <Box style={ui.row}>
                <Action title="Agenda" selected={mode === "agenda"}
                  onPress={() => { setMode("agenda"); setDayFilter(""); }} />
                <Action title="Month" selected={mode === "month"}
                  onPress={() => { setMode("month"); setDayFilter(""); }} />
              </Box>
              <SectionHeading
                title={`${formatWorkDate(from)} to ${formatWorkDate(to)}`}
                description={`Open work · ${zone}`}
              />
              <Box style={ui.row}>
                <Action
                  title={mode === "month" ? "Previous month" : "Earlier"}
                  onPress={() => step(-1)}
                />
                <Action
                  title="Today"
                  onPress={() => goTo(companyDate(new Date(), zone))}
                />
                <Action
                  title={mode === "month" ? "Next month" : "Later"}
                  onPress={() => step(1)}
                />
              </Box>
              <DeadlinePicker calendarOnly label="Jump to date" dateLabel="Jump to date"
                date={start} time="" timezone={zone} onChange={({ date }) => goTo(date)} />
              {mode === "month" && complete && (
                <Box>
                  <Action title="All dates this month" selected={!dayFilter} onPress={() => setDayFilter("")} />
                  <Box style={ui.row}>
                    {month.days.map((date) => {
                      const count = counts.get(date) ?? 0;
                      return (
                        <Action key={date} title={String(Number(date.slice(-2)))}
                          accessibilityLabel={`${day(date)}, ${count} ${count === 1 ? "deadline" : "deadlines"}`}
                          selected={date === dayFilter}
                          onPress={() => setDayFilter(date === dayFilter ? "" : date)} />
                      );
                    })}
                  </Box>
                </Box>
              )}
              <Action
                title="Export calendar"
                disabled={!complete}
                onPress={() => setExporting(true)}
              />
            </Surface>
            <MeetingsSection from={from} to={to} fallbackZone={zone} />
            {/* T044: company admins may play every recording of the company. */}
            {/* T046: an admin outside a room reads the call's approved recaps from here (audited by the server). */}
            {["founder", "ceo", "admin"].includes(w.work?.me?.role ?? "") && <CallRecordings company={w.company} conversationId={null} onRecap={setRecapCall} />}
            {agenda.loading && (
              <Text style={ui.subtitle} accessibilityRole="progressbar">
                Loading current deadlines…
              </Text>
            )}
            {(!!agenda.error || (agenda.ready && !complete)) && (
              <StatusNotice
                tone="error"
                action={
                  !agenda.denied ? (
                    <Action title="Retry calendar" onPress={agenda.retry} />
                  ) : undefined
                }
              >
                {agenda.error ||
                  "The calendar is incomplete. Retry before relying on it."}
              </StatusNotice>
            )}
          </Box>
        }
        ListEmptyComponent={
          complete ? (
            <EmptyState
              title={dayFilter && mode === "month" ? "No open deadlines on this date." : "No open deadlines in this range."}
              description="Check an earlier or later period."
            />
          ) : undefined
        }
        renderSectionHeader={({ section }) => (
          <SectionHeading
            title={day(section.date)}
            description={`${section.data.length} ${
              section.data.length === 1 ? "deadline" : "deadlines"
            }`}
          />
        )}
        renderItem={({ item: { task, time } }) => (
          <RecordCard
            title={task.title}
            label={`Open task: ${task.title}`}
            status={taskStatus(task.status).label}
            statusTone={taskStatus(task.status).tone}
            detail={`${time || "All day"} · ${person(task.ownerId)}`}
            onPress={() =>
              router.push({
                pathname: "/task/[id]",
                params: { id: task.id, company: w.company },
              })
            }
          />
        )}
      />
      {exporting && (
        <CalendarExport
          key={
            w.company +
            ":" +
            w.session?.user.id +
            ":" +
            w.policyEpoch +
            ":" +
            from
          }
          from={from}
          to={to}
          onClose={() => setExporting(false)}
        />
      )}
      {!!recapCall && (
        <MeetingRecap key={w.company + ":" + recapCall} call={recapCall} onClose={() => setRecapCall("")} />
      )}
    </Page>
  );
}
