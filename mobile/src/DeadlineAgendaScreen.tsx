import CalendarExport from "./CalendarExport";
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
import { SectionList, Text, View } from "react-native";
import { router } from "expo-router";
import { Page, useWorkspace } from "./Workspace";
import { Action, ui } from "./ConnectUI";
import { useExecutionRead } from "./execution";
import { companyDate, formatWorkDate, shiftDate } from "./workDates";
import {
  AGENDA_DAYS,
  agendaPath,
  groupAgenda,
  type AgendaView,
} from "./deadlineAgenda";
import { copy as copyStyle } from "./copy";
/** Read-only, day-grouped view of open deadlines from /planning/calendar. */
export default function DeadlineAgenda() {
  const w = useWorkspace();
  const zone = w.work?.company.timezone || "Asia/Kolkata";
  const [exporting, setExporting] = useState(false);
  const [from, setFrom] = useState(() => companyDate(new Date(), zone));
  const to = shiftDate(from, AGENDA_DAYS - 1);
  const agenda = useExecutionRead<AgendaView>(agendaPath(from, to));
  const complete = agenda.ready && agenda.data?.complete === true;
  const sections = complete
    ? groupAgenda(agenda.data!.tasks, zone).map(({ date, rows }) => ({
        key: date,
        date,
        data: rows,
      }))
    : [];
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
        sections={sections}
        keyExtractor={({ task }) => task.id}
        contentContainerStyle={mobileUI.listContent}
        stickySectionHeadersEnabled={false}
        refreshing={agenda.loading}
        onRefresh={agenda.retry}
        ListHeaderComponent={
          <View style={copyStyle.stack}>
            <View style={ui.row}>
              <Action
                title="‹ Back"
                onPress={() => {
                  if (router.canGoBack()) router.back();
                  else router.replace("/(tabs)/more");
                }}
              />
            </View>
            <ScreenHeading title="Deadline agenda" />
            <Surface>
              <SectionHeading
                title={`${formatWorkDate(from)} to ${formatWorkDate(to)}`}
                description={`Open work · ${zone}`}
              />
              <View style={ui.row}>
                <Action
                  title="Earlier"
                  onPress={() => setFrom((d) => shiftDate(d, -AGENDA_DAYS))}
                />
                <Action
                  title="Today"
                  onPress={() => setFrom(companyDate(new Date(), zone))}
                />
                <Action
                  title="Later"
                  onPress={() => setFrom((d) => shiftDate(d, AGENDA_DAYS))}
                />
              </View>
              <Action
                title="Export calendar"
                disabled={!complete}
                onPress={() => setExporting(true)}
              />
            </Surface>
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
          </View>
        }
        ListEmptyComponent={
          complete ? (
            <EmptyState
              title="No open deadlines in this range."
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
            status={task.status}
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
    </Page>
  );
}
