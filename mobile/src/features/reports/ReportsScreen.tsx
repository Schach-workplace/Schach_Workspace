// M6-T05.3: one report for a chosen time: four numbers, accepted work by week, departments, the tasks behind
// a number and the file. Below them the other report tools: a fixed copy, saved reports and questions (D-KPI-03).
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { supportedQuestionOptions } from "../../reportQuestions";
import { BarRow } from "../../ui/BarRow";
import { IconBox, type Tone } from "../../ui/IconBox";
import { icons, type AppIcon } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { MenuRow } from "../../ui/MenuRow";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { TextButton } from "../../ui/TextButton";
import { border, color, size, space, text } from "../../ui/theme";
import { Tile } from "../../ui/Tile";
import { useTextSize } from "../../ui/useMotion";
import { useReportQuestionCapabilities } from "../../useReportQuestionCapabilities";
import { LocalHelp } from "../ai/localhelp/LocalHelp";
import { useExplainOffered } from "../goals/useGoal";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { KeepCopySheet } from "./KeepCopySheet";
import { ReportExportSheet } from "./ReportExportSheet";
import { ReportFiltersSheet } from "./ReportFiltersSheet";
import { countWords, type ReportPageContent } from "./reportPage";
import { ReportTasksSheet } from "./ReportTasksSheet";
import { periodWords } from "./reportWeeks";
import { REPORT_GROUPS, startFilters, useReport, type ReportGroup, type TaskReport } from "./useReport";

type Look = { group: ReportGroup; icon: AppIcon; of: Tone };
const TILES: readonly Look[] = [
  { group: "open", icon: icons.tasks, of: "grey" },
  { group: "accepted", icon: icons.done, of: "green" },
  { group: "late", icon: icons.late, of: "red" },
  { group: "blocked", icon: icons.blocked, of: "red" },
];
const ROWS: readonly Look[] = [
  { group: "review", icon: icons.review, of: "blue" },
  { group: "moved", icon: icons.dateSet, of: "grey" },
];

export function ReportsScreen() {
  const { company, session } = useWorkspace();
  return <ReportsPage key={`${company}:${session?.user.id}`} />;
}

function ReportsPage() {
  const w = useWorkspace();
  const { company } = w;
  const state = useReport();
  const { filters, report, problem, weeks, today } = state;
  const { capabilities } = useReportQuestionCapabilities();
  const explainOffered = useExplainOffered();
  const [sheet, setSheet] = useState<"filters" | "share" | "copy" | "explain" | null>(null);
  const [pulled, setPulled] = useState(false);
  if (pulled && !state.loading) setPulled(false);

  const people = w.work?.people ?? [];
  const departments = w.work?.departments ?? [];
  const nameIn = (rows: readonly { id: string; name: string }[], id: string) =>
    id ? (rows.find((one) => one.id === id)?.name ?? "Not in the list any more") : "";
  const filterWords =
    [
      nameIn(people, filters.ownerId),
      nameIn(departments, filters.departmentId),
      nameIn(state.projects, filters.projectId),
    ]
      .filter(Boolean)
      .join(", ") || "All people, departments and projects";
  const time = periodWords(filters);

  const departmentRows = Object.entries(report?.summary.departments ?? {})
    .filter(([, { cohort }]) => cohort > 0)
    .map(([id, { cohort, done }]) => ({
      id,
      cohort,
      done,
      name: id ? (departments.find((one) => one.id === id)?.name ?? "Other department") : "No department",
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const years = filters.from.slice(0, 4) !== filters.to.slice(0, 4);
  const bars = weeks.bars.map((bar) => ({ ...bar, name: periodWords(bar, { short: true, year: years }) }));
  const most = Math.max(1, ...bars.map(({ count }) => count));
  const weeksTitle = weeks.byWeek ? "Accepted work by week" : "Accepted work";

  const content: ReportPageContent = {
    time,
    filters: filterWords,
    parts: report
      ? [
          {
            title: "Tasks",
            lines: [...TILES, ...ROWS].map(({ group }) => {
              const { title, count } = REPORT_GROUPS[group];
              return [title, String(count(report.summary))] as const;
            }),
          },
          {
            title: weeksTitle,
            lines: weeks.state === "ready" ? bars.map(({ name, count }) => [name, String(count)] as const) : [],
          },
          {
            title: "Done by department",
            lines: departmentRows.map(({ name, done, cohort }) => [name, `${done} of ${cohort}`] as const),
          },
        ]
      : [],
  };

  const openFilters = () => setSheet("filters");
  const closeSheet = () => setSheet(null);
  const start = startFilters(today);
  const isStart = (Object.keys(start) as (keyof typeof start)[]).every((key) => start[key] === filters[key]);

  return (
    <PageFrame
      page="/reports"
      title="Reports"
      subtitle={time}
      offlineTitle="Reports need internet"
      onRefresh={() => {
        setPulled(true);
        state.reload();
      }}
      refreshing={pulled}
      actions={
        report?.summary.rows
          ? [{ icon: icons.share, label: "Share report", onPress: () => setSheet("share"), testID: "reports-share" }]
          : undefined
      }
    >
      <View style={styles.filter}>
        <Text testID="reports-filter" style={styles.filterWords}>
          {filterWords}
        </Text>
        <TextButton
          label="Change"
          spokenLabel="Change time and filters"
          testID="reports-change"
          onPress={openFilters}
        />
      </View>

      {problem ? (
        <ScreenState
          icon={problem.kind === "refused" ? icons.lock : icons.failed}
          title={problem.title}
          detail={problem.detail}
          action={
            problem.kind === "tooBig"
              ? { label: problem.next, icon: icons.filters, onPress: openFilters }
              : { label: problem.next, icon: icons.retry, onPress: state.reload }
          }
        />
      ) : !report ? (
        <Loading label="Loading the report" />
      ) : !report.summary.rows ? (
        <ScreenState
          icon={icons.reports}
          title="No tasks in this time"
          detail="Choose another time or other filters."
          action={{ label: "Change", icon: icons.filters, onPress: openFilters }}
        />
      ) : (
        <>
          <Numbers report={report} onOpen={state.list.open} />

          <SectionTitle title={weeksTitle} />
          {weeks.state === "loading" ? (
            <Loading label="Loading the weeks" />
          ) : weeks.state === "failed" ? (
            <View style={styles.around}>
              <Notice
                kind="red"
                text="The weeks could not be loaded."
                action={{ label: "Try again", spokenLabel: "Try again. Load the weeks", onPress: weeks.retry }}
              />
            </View>
          ) : weeks.state === "none" ? (
            <View style={styles.around}>
              <Text style={styles.quiet}>No accepted work in this time.</Text>
            </View>
          ) : (
            <View style={styles.bars}>
              {bars.map(({ from, name, count }) => (
                <BarRow
                  key={from}
                  label={name}
                  value={count}
                  max={most}
                  small
                  spokenLabel={`${name}, ${countWords(count)} accepted`}
                  testID="reports-week"
                />
              ))}
            </View>
          )}

          <SectionTitle title="Also in this time" />
          {ROWS.map(({ group, icon, of }, index) => {
            const { title, count } = REPORT_GROUPS[group];
            const number = count(report.summary);
            return (
              <ListRow
                key={group}
                first={index === 0}
                title={title}
                lead={<IconBox icon={icon} of={of} />}
                trail={<Text style={styles.number}>{number}</Text>}
                spokenLabel={`${title}, ${countWords(number)}`}
                testID={`reports-${group}`}
                onPress={number ? () => state.list.open(group) : undefined}
              />
            );
          })}

          {departmentRows.length ? (
            <>
              <SectionTitle title="By department" />
              <View style={styles.bars}>
                {departmentRows.map(({ id, name, done, cohort }) => (
                  <BarRow
                    key={id}
                    label={name}
                    value={done}
                    max={cohort}
                    valueText={`${done} of ${cohort}`}
                    spokenLabel={`${name}, ${done} of ${countWords(cohort)} done`}
                  />
                ))}
              </View>
              <Text style={styles.note}>Done, of the work due in this time.</Text>
            </>
          ) : null}
        </>
      )}

      <SectionTitle title="More reports" />
      <View style={styles.tools}>
        <MenuRow
          icon={icons.copy}
          label="Keep a copy of this report"
          detail="The numbers of a copy do not change later"
          testID="reports-copies"
          onPress={() => setSheet("copy")}
        />
        <MenuRow
          icon={icons.repeat}
          label="Saved reports"
          detail="Make them again, or send them automatically"
          testID="reports-saved"
          onPress={() => router.push({ pathname: "/report/saved", params: { company } })}
        />
        {capabilities?.enabled && supportedQuestionOptions(capabilities).length ? (
          <MenuRow
            icon={icons.question}
            label="Ask about tasks"
            testID="reports-questions"
            onPress={() => router.push({ pathname: "/report/questions", params: { company } })}
          />
        ) : null}
        {report && explainOffered ? (
          <MenuRow
            icon={icons.askAi}
            label="Explain this report"
            testID="reports-explain"
            onPress={() => setSheet("explain")}
          />
        ) : null}
      </View>

      <ReportFiltersSheet
        open={sheet === "filters"}
        onClose={closeSheet}
        filters={filters}
        onShow={state.setFilters}
        today={today}
        zone={w.work?.company.timezone || "UTC"}
        people={people}
        departments={departments}
        projects={state.projects}
      />
      <ReportTasksSheet
        list={state.list}
        ownerName={(id) =>
          id && id === w.session?.user.id ? "You" : people.find((person) => person.id === id)?.name
        }
        onOpenTask={(id) => router.push({ pathname: "/task/[id]", params: { id, company } })}
      />
      <ReportExportSheet open={sheet === "share"} onClose={closeSheet} state={state} content={content} />
      <KeepCopySheet
        open={sheet === "copy"}
        onClose={closeSheet}
        filters={filters}
        filterWords={filterWords}
        today={today}
        zone={w.work?.company.timezone || "UTC"}
        onMade={(id) => {
          closeSheet();
          router.push({ pathname: "/report/[id]", params: { id, company, kind: "snapshot" } });
        }}
      />
      {sheet === "explain" ? (
        <LocalHelp
          operation="report_explanation"
          onClose={closeSheet}
          sourceRead={{ ready: !!report, denied: problem?.kind === "refused" }}
          choices={
            report
              ? [
                  {
                    label: isStart ? "Current month report facts" : "Current report facts",
                    source: { kind: "report_current", id: report.snapshot, selectedFieldSet: "metrics" },
                  },
                ]
              : []
          }
        />
      ) : null}
    </PageFrame>
  );
}

function Numbers({ report, onOpen }: { report: TaskReport; onOpen: (group: ReportGroup) => void }) {
  const { large } = useTextSize();
  return (
    <>
      <View style={styles.tiles}>
        {TILES.map(({ group, icon, of }) => {
          const { title, count } = REPORT_GROUPS[group];
          const number = count(report.summary);
          return (
            <Tile
              key={group}
              label={title}
              value={number}
              small
              icon={icon}
              of={of}
              spokenLabel={`${title}, ${countWords(number)}`}
              testID={`reports-${group}`}
              // Nothing to show behind a zero
              onPress={number ? () => onOpen(group) : undefined}
              style={large ? styles.tileWide : styles.tile}
            />
          );
        })}
      </View>
      {/* G-KPI-D02: Late means something else on the page KPIs */}
      <Text style={styles.note}>Late and Blocked count only work due in this time.</Text>
    </>
  );
}

const styles = StyleSheet.create({
  filter: {
    paddingTop: space.xs,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: space.md,
  },
  filterWords: { ...text.meta, color: color.sub, flexShrink: 1 },
  tiles: { paddingTop: space.xs, paddingHorizontal: space.lg, flexDirection: "row", flexWrap: "wrap", gap: space.near },
  // 96 in the design: these tiles have no second line, on KPIs they are 112
  tile: { flexGrow: 1, flexBasis: "40%", minHeight: size.row + space.block },
  tileWide: { flexGrow: 1, flexBasis: "100%", minHeight: size.row + space.block },
  note: { ...text.meta, color: color.sub, paddingTop: space.sm, paddingHorizontal: space.lg },
  around: { paddingHorizontal: space.lg },
  quiet: { ...text.note, color: color.sub },
  bars: {
    paddingVertical: space.snug,
    paddingHorizontal: space.lg,
    backgroundColor: color.card,
    borderTopWidth: border.line,
    borderBottomWidth: border.line,
    borderColor: color.line,
  },
  number: { ...text.rowTitleHeavy, color: color.ink },
  tools: { borderBottomWidth: border.line, borderBottomColor: color.line, marginBottom: space.xl },
});
