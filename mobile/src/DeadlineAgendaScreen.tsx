import CalendarExport from "./CalendarExport";
import CallRecordings from "./CallRecordings";
import MeetingRecap from "./MeetingRecap";
import { CalendarMeetings, useMeetingCalendar } from "./MeetingsSection";
import DeadlinePicker from "./DeadlinePicker";
import { Choice, DropdownOptions, type Option } from "./InlinePicker";
import { meetingPersonLabels, parseWallTime } from "../../shared/communication/meetings";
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
  defaultAgendaFilters,
  groupAgenda,
  type AgendaFilters,
  type AgendaView,
} from "./deadlineAgenda";
import { copy as copyStyle } from "./copy";
import { taskStatus } from "./taskPresentation";

const dayFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: "UTC",
  weekday: "short",
  day: "numeric",
  month: "short",
});
const day = (date: string) => dayFormatter.format(new Date(date + "T12:00:00Z"));

function DeadlineFilters({ filters, onChange }: { filters: AgendaFilters; onChange: (value: AgendaFilters) => void }) {
  const { work } = useWorkspace();
  const [expanded, setExpanded] = useState("");
  const owners = meetingPersonLabels(work?.people ?? []);
  function picker(field: "departmentId" | "ownerId", label: string, options: Option[]) {
    const value = filters[field];
    const open = expanded === field;
    return (
      <Choice label={label} value={options.find((o) => o.id === value)?.label ?? "Unavailable"}
        expanded={open} disabled={false} onPress={() => setExpanded(open ? "" : field)}>
        {open && <DropdownOptions label={label} options={options} multiple={false} searchable={options.length > 8}
          initial={[value]} disabled={false} onSelect={([id]) => {
            onChange({ ...filters, [field]: id });
            setExpanded("");
          }} />}
      </Choice>
    );
  }
  return (
    <>
      {picker("departmentId", "Department", [
        { id: "", label: "All departments" },
        ...(work?.departments ?? []).map(({ id, name }) => ({ id, label: name })),
      ])}
      {picker("ownerId", "Owner", [
        { id: "", label: "All owners" },
        ...Array.from(owners, ([id, label]) => ({ id, label })),
      ])}
      <Box style={ui.row}>
        <Action title="Include completed deadlines" selected={!filters.openOnly}
          onPress={() => onChange({ ...filters, openOnly: !filters.openOnly })} />
        <Action title="Reset filters" onPress={() => { setExpanded(""); onChange(defaultAgendaFilters); }} />
      </Box>
    </>
  );
}

/** Day-grouped deadlines in company time and meetings in local time. */
export default function DeadlineAgenda() {
  const w = useWorkspace();
  const zone = w.work?.company.timezone || "Asia/Kolkata";
  const [exporting, setExporting] = useState(false);
  const [recapCall, setRecapCall] = useState("");
  const [start, setStart] = useState(() => companyDate(new Date(), zone));
  const [jumpDate, setJumpDate] = useState(start);
  const [filters, setFilters] = useState(defaultAgendaFilters);
  const [filtering, setFiltering] = useState(false);
  const [mode, setMode] = useState<"agenda" | "month">("agenda");
  const [dayFilter, setDayFilter] = useState("");
  const month = calendarMonth(start);
  const [from, to] = mode === "month" ? [month.from, month.to] : [start, shiftDate(start, AGENDA_DAYS - 1)];
  const agenda = useExecutionRead<AgendaView>(agendaPath(from, to, filters));
  const meetings = useMeetingCalendar(from, to, zone);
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
  function goTo(date: string, select = true) {
    setJumpDate(date);
    if (parseWallTime(`${date}T12:00`) === null) return;
    setExporting(false);
    setDayFilter(mode === "month" && select ? date : "");
    setStart(date);
  }
  function step(direction: number) {
    goTo(mode === "month" ? calendarMonth(start, direction).from : shiftDate(start, direction * AGENDA_DAYS), false);
  }
  const person = (id: string) =>
    w.work?.people.find((p) => p.id === id)?.name || "Unassigned";
  return (
    <Page scroll={false} safeBottom>
      <SectionList
        sections={visibleSections}
        keyExtractor={({ task }) => task.id}
        contentContainerStyle={mobileUI.listContent}
        stickySectionHeadersEnabled={false}
        showsVerticalScrollIndicator={false}
        refreshing={agenda.loading || meetings.loading}
        onRefresh={() => { agenda.retry(); void meetings.load(); }}
        ListHeaderComponent={
          <Box style={copyStyle.stack}>
            <ScreenHeading title="Calendar" eyebrow="Deadline agenda" />
            <Surface>
              <Box style={ui.row}>
                <Action title="Agenda" selected={mode === "agenda"}
                  onPress={() => { setMode("agenda"); setDayFilter(""); }} />
                <Action title="Month" selected={mode === "month"}
                  onPress={() => { setMode("month"); setDayFilter(""); }} />
              </Box>
              <SectionHeading
                title={`${formatWorkDate(from)} to ${formatWorkDate(to)}`}
                description={`${filters.openOnly ? "Open work" : "All work"} · ${zone}`}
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
              <DeadlinePicker calendarOnly pickerFirst label="Jump to date" dateLabel="Jump to date"
                date={jumpDate} time="" timezone={zone} onChange={({ date }) => goTo(date)} />
              {jumpDate !== start && <Text style={ui.error}>Enter a valid date in YYYY-MM-DD format.</Text>}
              <Action variant="tertiary" title={filters.departmentId || filters.ownerId || !filters.openOnly ? "Deadline filters applied" : "Deadline filters"}
                expanded={filtering} onPress={() => setFiltering(!filtering)} />
              {filtering && <DeadlineFilters filters={filters} onChange={setFilters} />}
              {mode === "month" && (
                <Box>
                  <Action title="All dates this month" selected={!dayFilter} onPress={() => setDayFilter("")} />
                  <Box style={ui.row}>
                    {month.days.map((date) => {
                      const count = counts.get(date) ?? 0;
                      const meetingCount = meetings.days.get(date)?.length ?? 0;
                      const deadlinesLabel = agenda.loading ? "Loading deadlines" : !complete ? "Deadline count unavailable"
                        : `${count} ${count === 1 ? "deadline" : "deadlines"}`;
                      const meetingsLabel = meetings.loading ? "Loading meetings" : meetings.error || !meetings.calendar?.complete
                        ? "Meeting count unavailable" : `${meetingCount} ${meetingCount === 1 ? "meeting" : "meetings"}`;
                      return (
                        <Action key={date} title={String(Number(date.slice(-2)))}
                          accessibilityLabel={`${day(date)} ${date.slice(0, 4)}, ${deadlinesLabel}, ${meetingsLabel}`}
                          selected={date === dayFilter}
                          onPress={() => goTo(date)} />
                      );
                    })}
                  </Box>
                </Box>
              )}
              <Action
                title={mode === "month" ? "Export month" : "Export calendar"}
                disabled={!complete}
                onPress={() => setExporting(true)}
              />
            </Surface>
            {!!dayFilter && <SectionHeading title={formatWorkDate(dayFilter)} />}
            <Text style={ui.subtitle}>Deadlines use company time. Meetings use your device time.</Text>
            <CalendarMeetings view={meetings} selectedDay={dayFilter} />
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
                {agenda.error ? `Deadlines unavailable. ${agenda.error}` :
                  "The calendar is incomplete. Retry before relying on these deadlines."}
              </StatusNotice>
            )}
          </Box>
        }
        ListEmptyComponent={
          complete ? (
            <EmptyState
              title={`No ${filters.openOnly ? "open " : ""}deadlines ${dayFilter ? "on this date" : "in this range"}.`}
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
          filters={filters}
          onClose={() => setExporting(false)}
        />
      )}
      {!!recapCall && (
        <MeetingRecap key={w.company + ":" + recapCall} call={recapCall} onClose={() => setRecapCall("")} />
      )}
    </Page>
  );
}
