// No drawing: follows Reports
// M6-T06.2 (G-KPI-C17, G-KPI-C18, G-KPI-C13): a copy of a report whose numbers never change, its file, and an older
// copy beside it. Also the page behind Report ready in the Inbox.
import { router } from "expo-router";
import { useState } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import type { HistoricalMetric, HistoricalSnapshot } from "../../../../shared/reports/types";
import { useExecutionRead } from "../../execution";
import { FeedbackContext } from "../../feedback";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import type { Tone } from "../../ui/IconBox";
import { icons, type AppIcon } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { MenuRow } from "../../ui/MenuRow";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { RadioRow } from "../../ui/RadioRow";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { SelectField } from "../../ui/SelectField";
import { ShareCheckSheet } from "../../ui/ShareCheckSheet";
import { Sheet } from "../../ui/Sheet";
import { border, color, space, text } from "../../ui/theme";
import { Tile } from "../../ui/Tile";
import { useTextSize } from "../../ui/useMotion";
import { LocalHelp } from "../ai/localhelp/LocalHelp";
import { useExplainOffered } from "../goals/useGoal";
import { notAvailableText } from "../shell/accessRule";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { TaskRow } from "../tasks/TaskRow";
import { zoneName } from "../tasks/timeZones";
import {
  ALL_NUMBERS,
  changeWords,
  MAIN_NUMBERS,
  metricNote,
  metricText,
  MISSING_NUMBERS,
  momentWords,
  MORE_NUMBERS,
  numberTitle,
  rowFact,
} from "./copyWords";
import { ReportFileCard } from "./ReportFileCard";
import { periodWords } from "./reportWeeks";
import { useOffline } from "./useOffline";
import { useReportCopy, type CopyKind, type OpenNumber, type ReportCopy } from "./useReportCopy";

const LOOK: Record<string, { icon: AppIcon; of: Tone }> = {
  "state.cohort": { icon: icons.tasks, of: "grey" },
  "state.done": { icon: icons.done, of: "green" },
  "state.overdue": { icon: icons.late, of: "red" },
  "state.blocked": { icon: icons.blocked, of: "red" },
};
// Of a share of 100, the server knows the tasks on both sides
const PARTS = [
  { value: "denominator", label: "All that count" },
  { value: "numerator", label: "On time" },
] as const;

export type ReportCopyScreenProps = { id: string; kind: CopyKind };

/** Every error stands on the page, so the old banner must not say it once more. */
export function ReportCopyScreen(props: ReportCopyScreenProps) {
  return (
    <FeedbackContext.Provider value={null}>
      <CopyPage {...props} />
    </FeedbackContext.Provider>
  );
}

function CopyPage({ id, kind }: ReportCopyScreenProps) {
  const { company } = useWorkspace();
  const say = useMessage();
  const offline = useOffline();
  const explainOffered = useExplainOffered();
  const copy = useReportCopy(id, kind);
  const { snapshot, file } = copy;
  const [sheet, setSheet] = useState<"share" | "more" | "explain" | "older" | null>(null);
  const [height, setHeight] = useState(0);
  const time = snapshot ? periodWords(snapshot.request) : "";

  function openShare() {
    if (file.step !== "share") {
      if (file.step === "make") void file.make();
      else say({ kind: "working", title: file.title, detail: "You can share the file when it is ready." });
    } else if (file.ready) setSheet("share");
    else say({ kind: "info", title: "One moment", detail: "We are still checking the copy. Try again in a moment." });
  }
  async function share() {
    setSheet(null);
    if (await file.share()) say({ kind: "done", title: "File is ready", detail: "This app keeps no copy of it on your phone." });
  }

  return (
    <PageFrame
      page="/report/[id]"
      id={id}
      title="Report copy"
      subtitle={time || undefined}
      offlineTitle="This copy needs internet"
      actions={
        snapshot
          ? [
              ...(snapshot.rowCount
                ? [{ icon: icons.share, label: "Share the file", onPress: openShare, testID: "report-copy-share" }]
                : []),
              ...(explainOffered
                ? [{ icon: icons.moreActions, label: "More", onPress: () => setSheet("more"), testID: "report-copy-more" }]
                : []),
            ]
          : undefined
      }
    >
      {copy.refused ? (
        <ScreenState
          icon={icons.lock}
          title={notAvailableText.replace(/\.$/, "")}
          detail="Make a new copy from the reports that are open for you."
          action={{ label: "See reports", onPress: () => router.dismissTo({ pathname: "/reports", params: { company } }) }}
        />
      ) : copy.failed && !snapshot ? (
        <ScreenState
          icon={offline ? icons.offline : icons.failed}
          title="The copy did not load"
          detail={offline ? "Check your connection." : "Try again in a moment."}
          action={{ label: "Try again", icon: icons.retry, onPress: copy.reload }}
        />
      ) : (
        <>
          {snapshot && !snapshot.rowCount ? null : (
            <View style={styles.card}>
              <ReportFileCard file={file} onShare={openShare} />
            </View>
          )}
          {/* The page keeps its height during a new check, so that it does not jump to the top */}
          <View
            onLayout={snapshot ? ({ nativeEvent }) => setHeight(nativeEvent.layout.height) : undefined}
            style={!snapshot && height ? { minHeight: height } : undefined}
          >
            {snapshot ? <Numbers copy={copy} snapshot={snapshot} onChoose={() => setSheet("older")} /> : <Loading label="Checking the copy" />}
          </View>
        </>
      )}

      <ShareCheckSheet
        open={sheet === "share" && !!snapshot && file.step === "share"}
        contents={[
          `${snapshot?.rowCount === 1 ? "1 line" : `${snapshot?.rowCount ?? 0} lines`}, ${time}`,
          "Titles, status, dates and hours of tasks",
          "Names of the owners",
        ]}
        shareLabel="Share file"
        onShare={() => void share()}
        onClose={() => setSheet(null)}
      />
      <OlderCopiesSheet copy={copy} open={sheet === "older" && !copy.refused} onClose={() => setSheet(null)} />
      <Sheet open={sheet === "more"} title="More" onClose={() => setSheet(null)}>
        <MenuRow
          icon={icons.askAi}
          label="Explain this"
          detail="AI puts the numbers into words"
          testID="report-copy-explain"
          onPress={() => setSheet("explain")}
        />
      </Sheet>
      {sheet === "explain" ? (
        <LocalHelp
          operation="report_explanation"
          onClose={() => setSheet(null)}
          sourceRead={{ ready: !!snapshot, denied: copy.refused }}
          choices={
            snapshot
              ? [
                  {
                    label: `Report copy, ${time}`,
                    source: { kind: "report_snapshot", id: snapshot.id, selectedFieldSet: "metrics" },
                  },
                ]
              : []
          }
        />
      ) : null}
    </PageFrame>
  );
}

type NumbersProps = { copy: ReportCopy; snapshot: HistoricalSnapshot; onChoose: () => void };

function Numbers({ copy, snapshot, onChoose }: NumbersProps) {
  const { work, company } = useWorkspace();
  const { large } = useTextSize();
  const { request, summary } = snapshot;
  const { ownerId, departmentId, projectId } = request.filters;
  const projects = useExecutionRead<{ projects: { id: string; name: string }[] }>("/projects", !!projectId);
  const nameIn = (rows: readonly { id: string; name: string }[] | undefined, id: string, other: string) =>
    id ? (rows?.find((one) => one.id === id)?.name ?? other) : "";
  const filters = [
    nameIn(work?.people, ownerId, "One person"),
    nameIn(work?.departments, departmentId, "One department"),
    nameIn(projects.data?.projects, projectId, "One project"),
    request.reportZone === copy.zone ? "" : `Time zone ${zoneName(request.reportZone)}`,
  ].filter(Boolean);
  const made = `Made on ${momentWords(snapshot.generatedAt, copy.zone)}.`;

  if (!snapshot.rowCount)
    return (
      <ScreenState icon={icons.reports} title="No tasks in this copy" detail={`There was no work in this time. ${made}`} />
    );

  const metric = (code: string): HistoricalMetric | undefined => summary.metrics[code];
  // Nothing stands behind a zero
  const open = (one: HistoricalMetric) => {
    const part: OpenNumber["part"] = one.unit === "percent" ? "denominator" : "contributing";
    const some = one.unit === "percent" ? !!one.denominator : one.value > 0;
    return some ? () => copy.list.open({ code: one.code, part }) : undefined;
  };
  const row = ({ code, title }: { code: string; title: string }, index: number) => {
    const one = metric(code);
    if (!one) return null;
    const note = metricNote(one);
    return (
      <ListRow
        key={code}
        first={index === 0}
        title={title}
        second={note || undefined}
        trail={<Text style={styles.number}>{metricText(one)}</Text>}
        spokenLabel={[title, metricText(one), note].filter(Boolean).join(", ")}
        testID="report-copy-number"
        onPress={open(one)}
      />
    );
  };
  const missing = MISSING_NUMBERS.filter(({ code }) => (metric(code)?.value ?? 0) > 0);

  return (
    <>
      <View style={styles.around}>
        <Notice text={`${made} The numbers do not change later.`} />
        <Text testID="report-copy-filters" style={styles.quiet}>
          {filters.join(", ") || "All people, departments and projects"}
        </Text>
      </View>
      <View style={styles.tiles}>
        {MAIN_NUMBERS.map(({ code, title }) => {
          const one = metric(code);
          return one ? (
            <Tile
              key={code}
              label={title}
              value={metricText(one)}
              detail={metricNote(one) || undefined}
              icon={LOOK[code].icon}
              of={LOOK[code].of}
              testID={`report-copy-${code.split(".")[1]}`}
              onPress={open(one)}
              style={large ? styles.tileWide : styles.tile}
            />
          ) : null;
        })}
      </View>
      <Text style={styles.note}>As it was at the end of the last day. Late and Blocked count only work due in this time.</Text>

      <SectionTitle title="More numbers" />
      {MORE_NUMBERS.map(row)}

      {summary.coverage.length || missing.length ? (
        <>
          <SectionTitle title="Not complete" />
          <View style={styles.around}>
            <Text style={styles.quiet}>
              We do not know everything about the past of some tasks. The real numbers can be a little different.
            </Text>
          </View>
          {missing.map(row)}
        </>
      ) : null}

      <Compare copy={copy} onChoose={onChoose} />
      <TasksSheet
        list={copy.list}
        metric={copy.list.opened ? metric(copy.list.opened.code) : undefined}
        zone={request.reportZone}
        onOpen={(id) => {
          copy.list.close();
          router.push({ pathname: "/task/[id]", params: { id, company } });
        }}
      />
    </>
  );
}

const madeOn = (instant: string, zone: string) => `Made on ${momentWords(instant, zone)}`;

/** Beside the numbers and not in them: they go away for a moment at every check, and this list must stay open. */
function OlderCopiesSheet({ copy, open, onClose }: { copy: ReportCopy; open: boolean; onClose: () => void }) {
  const { compare, zone } = copy;
  return (
    <Sheet open={open} title="Choose an older copy" onClose={onClose}>
      {compare.choices.length ? (
        <View accessibilityRole="radiogroup" accessibilityLabel="Older copies">
          {compare.choices.map((one) => (
            <RadioRow
              key={one.id}
              label={periodWords(one.request)}
              detail={madeOn(one.generatedAt, zone)}
              selected={one.id === compare.chosen?.id}
              onPress={() => {
                compare.choose(one);
                onClose();
              }}
            />
          ))}
        </View>
      ) : (
        <View style={styles.around}>
          <Text style={styles.quiet}>
            Open an older copy with the same people, department and project first. Then you can choose it here.
          </Text>
        </View>
      )}
    </Sheet>
  );
}

function Compare({ copy, onChoose }: { copy: ReportCopy; onChoose: () => void }) {
  const { compare, zone } = copy;
  const { chosen, answer } = compare;
  return (
    <>
      <SectionTitle title="Compare" />
      <View style={styles.around}>
        <SelectField
          label="Compare with an older copy"
          placeholder="Choose a copy"
          icon={icons.copy}
          value={chosen ? `${periodWords(chosen.request)}. ${madeOn(chosen.generatedAt, zone)}` : undefined}
          onPress={onChoose}
        />
        {chosen && compare.gone ? (
          <Notice kind="red" text="The older copy is not available any more. Choose another one." />
        ) : chosen && compare.failed ? (
          <Notice
            kind="red"
            text="We could not compare the copies."
            action={{ label: "Try again", spokenLabel: "Try again, compare", onPress: compare.retry }}
          />
        ) : null}
      </View>
      {chosen && compare.loading ? <Loading label="Comparing the copies" /> : null}
      {chosen && answer ? (
        <View testID="report-copy-compared" style={styles.compared}>
          {ALL_NUMBERS.filter(({ code }) => answer[code]).map(({ code, title }, index) => {
            const { left, right, delta, percentagePoints } = answer[code];
            const change = changeWords(right.unit, delta, percentagePoints);
            const words = `Before ${metricText(left)}, now ${metricText(right)}`;
            return (
              <ListRow
                key={code}
                first={index === 0}
                title={title}
                second={words}
                trail={<Text style={styles.number}>{change}</Text>}
                spokenLabel={`${title}. ${words}. Difference: ${change}`}
              />
            );
          })}
        </View>
      ) : null}
    </>
  );
}

type TasksSheetProps = {
  list: ReportCopy["list"];
  metric: HistoricalMetric | undefined;
  zone: string;
  onOpen: (taskId: string) => void;
};

function TasksSheet({ list, metric, zone, onOpen }: TasksSheetProps) {
  const { opened } = list;
  return (
    <Sheet
      open={!!opened && !!metric}
      title={metric ? `${numberTitle(metric.code)}, ${metricText(metric)}` : "Tasks"}
      onClose={list.close}
      scroll={false}
    >
      {opened && metric?.unit === "percent" ? (
        <View style={styles.around}>
          <ChoiceSwitch
            label="Which tasks"
            options={PARTS}
            value={opened.part === "numerator" ? "numerator" : "denominator"}
            onChange={(part) => list.open({ code: opened.code, part })}
          />
        </View>
      ) : null}
      {list.loading ? (
        <Loading label="Loading the tasks" />
      ) : list.failed ? (
        <View style={styles.around}>
          <Notice kind="red" text="The tasks could not be loaded." action={{ label: "Try again", onPress: list.retry }} />
        </View>
      ) : (
        <FlatList
          testID="report-copy-tasks"
          data={list.rows}
          keyExtractor={({ rowId }) => rowId}
          initialNumToRender={12}
          renderItem={({ item, index }) => (
            <TaskRow
              id={item.taskId}
              title={item.state.title || "A task without its old name"}
              status={item.state.status}
              due={rowFact(item, zone)}
              owner={item.ownerLabel || undefined}
              first={index === 0}
              onOpen={onOpen}
            />
          )}
          ListEmptyComponent={
            <View style={styles.around}>
              <Text style={styles.quiet}>No tasks here.</Text>
            </View>
          }
        />
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  card: { paddingTop: space.md, paddingHorizontal: space.lg },
  around: { paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.md },
  tiles: { paddingHorizontal: space.lg, flexDirection: "row", flexWrap: "wrap", gap: space.near },
  tile: { flexGrow: 1, flexBasis: "40%" },
  tileWide: { flexGrow: 1, flexBasis: "100%" },
  note: { ...text.meta, color: color.sub, paddingTop: space.sm, paddingHorizontal: space.lg },
  quiet: { ...text.note, color: color.sub },
  number: { ...text.rowTitleHeavy, color: color.ink },
  compared: { borderBottomWidth: border.line, borderBottomColor: color.line, marginBottom: space.xl },
});
