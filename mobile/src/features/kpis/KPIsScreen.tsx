// M6-T02.3: the most important numbers of this month on one page. The old page Overview stays at /overview.
import { router, useIsFocused } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { BarRow } from "../../ui/BarRow";
import type { Tone } from "../../ui/IconBox";
import { icons, type AppIcon } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { TextButton } from "../../ui/TextButton";
import { border, color, font, radius, size, space, stroke, text } from "../../ui/theme";
import { Tile } from "../../ui/Tile";
import { useTextSize } from "../../ui/useMotion";
import { useClock } from "../home/useClock";
import { periodWords } from "../reports/reportWeeks";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { GoalRow } from "./GoalRow";
import {
  ALL_PIECES,
  finishedOnTime,
  GROUP_TITLE,
  KPI_GROUPS,
  noFinishedWords,
  taskWords,
  workDue,
  type KpiGroup,
  type KpiSummary,
} from "./kpiNumbers";
import { kpiPageContent } from "./kpiPdf";
import { KpiShareSheet } from "./KpiShareSheet";
import { KpiTasksSheet } from "./KpiTasksSheet";
import { useKpis, type KpiPart } from "./useKpis";

const TILE_LOOK: Record<KpiGroup, { icon: AppIcon; of: Tone }> = {
  open: { icon: icons.tasks, of: "grey" },
  late: { icon: icons.late, of: "red" },
  review: { icon: icons.review, of: "blue" },
  blocked: { icon: icons.blocked, of: "red" },
};

export function KPIsScreen() {
  const { company, session } = useWorkspace();
  return <KPIsPage key={`${company}:${session?.user.id}`} />;
}

function KPIsPage() {
  const w = useWorkspace();
  const { company } = w;
  const focused = useIsFocused();
  const { large } = useTextSize();
  const now = useClock(focused && w.appActive);
  const { state, zone, today, first, summary, goals, tiles } = useKpis(now);
  const [group, setGroup] = useState<KpiGroup | null>(null);
  const [sharing, setSharing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  async function refresh() {
    setRefreshing(true);
    summary.retry();
    goals.retry();
    try {
      await w.refresh("all");
    } catch (error) {
      w.setError((error as Error).message);
    } finally {
      setRefreshing(false);
    }
  }

  const time = periodWords({ from: first, to: today });
  const month = new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" }).format(new Date(`${today}T12:00:00Z`));
  const content =
    tiles && summary.data && goals.data
      ? kpiPageContent(
          time,
          summary.data,
          {
            open: tiles.tasks.open.length,
            late: tiles.tasks.late.length,
            review: tiles.tasks.review.length,
            blocked: tiles.tasks.blocked.length,
          },
          goals.data,
        )
      : null;

  const people = w.work?.people ?? [];
  const ownerName = (id: string) =>
    id && id === w.session?.user.id ? "You" : people.find((person) => person.id === id)?.name;
  const openGoals = () => router.push({ pathname: "/goals", params: { company } });

  function body() {
    if (state === "notForYou")
      return (
        <ScreenState
          icon={icons.lock}
          title="This page is for managers"
          detail="You find your goals on the page Goals."
          action={{ label: "Open Goals", icon: icons.goals, onPress: openGoals }}
        />
      );
    if (!tiles)
      return w.error ? (
        <ScreenState
          icon={icons.failed}
          title="We could not load the KPIs"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: () => void refresh() }}
        />
      ) : (
        <Loading label="Loading the KPIs" />
      );
    return (
      <>
        <Score time={time} summary={summary} />

        <View style={styles.tiles}>
          {KPI_GROUPS.map((one) => {
            const number = tiles.tasks[one].length;
            return (
              <Tile
                key={one}
                label={GROUP_TITLE[one]}
                value={number}
                detail={tiles.details[one]}
                {...TILE_LOOK[one]}
                testID={`kpis-${one}`}
                // Nothing to show behind a zero
                onPress={number ? () => setGroup(one) : undefined}
                style={large ? styles.tileWide : styles.tile}
              />
            );
          })}
        </View>

        <SectionTitle title="Work due this month" />
        {summary.data ? (
          <DueThisMonth summary={summary.data} month={month} />
        ) : (
          <Missing part={summary} what="the work due this month" />
        )}

        <SectionTitle
          title="Goals"
          end={<TextButton label="All goals" testID="kpis-all-goals" onPress={openGoals} />}
        />
        {!goals.data ? (
          <Missing part={goals} what="the goals" />
        ) : goals.data.length ? (
          <View style={styles.goals}>
            {goals.data.map((goal) => (
              <GoalRow
                key={goal.id}
                goal={goal}
                onPress={() => router.push({ pathname: "/goals/[id]", params: { company, id: goal.id } })}
              />
            ))}
          </View>
        ) : (
          <View style={styles.panel}>
            <Text style={styles.quiet}>No goals yet.</Text>
          </View>
        )}
      </>
    );
  }

  return (
    <PageFrame
      page="/kpis"
      title="KPIs"
      offlineTitle="KPIs need internet"
      onRefresh={state === "notForYou" ? undefined : () => void refresh()}
      refreshing={refreshing}
      actions={
        content
          ? [{ icon: icons.share, label: "Share as PDF", onPress: () => setSharing(true), testID: "kpis-share" }]
          : undefined
      }
      contentStyle={styles.page}
    >
      {body()}
      {tiles ? (
        <KpiTasksSheet
          group={group}
          tasks={group ? tiles.tasks[group] : []}
          zone={zone}
          now={now}
          ownerName={ownerName}
          onOpenTask={(id) => router.push({ pathname: "/task/[id]", params: { id, company } })}
          onClose={() => setGroup(null)}
        />
      ) : null}
      {content ? (
        <KpiShareSheet
          open={sharing}
          onClose={() => setSharing(false)}
          content={content}
          goals={goals.data?.length ?? 0}
        />
      ) : null}
    </PageFrame>
  );
}

/** A part without its data: it loads, or one sentence and Try again. */
function Missing({ part, what }: { part: KpiPart<unknown>; what: string }) {
  if (!part.problem) return <Loading label={`Loading ${what}`} />;
  return (
    <View style={styles.around}>
      <Notice
        kind="red"
        text={part.problem}
        action={{ label: "Try again", spokenLabel: `Try again. Load ${what}`, onPress: part.retry }}
      />
    </View>
  );
}

/** Finished on time, on charcoal. The parts under it say why there is no number, and offer Try again. */
function Score({ time, summary: { data, problem } }: { time: string; summary: KpiPart<KpiSummary> }) {
  const onTime = data ? finishedOnTime(data) : null;
  return (
    <View style={styles.score}>
      <View style={styles.time}>
        <icons.date size={size.metaIcon + space.xxs} color={color.onBarSub} strokeWidth={stroke.icon} />
        <Text style={styles.timeWords}>{time}</Text>
      </View>
      {onTime ? (
        <>
          <View
            accessible
            accessibilityLabel={`${onTime.percent} finished on time, ${onTime.words}`}
            testID="kpis-on-time"
            style={styles.numberLine}
          >
            <Text style={styles.number}>{onTime.percent}</Text>
            <View style={styles.beside}>
              <Text style={[styles.words, styles.strong]}>Finished on time</Text>
              <Text style={styles.words}>{onTime.words}</Text>
            </View>
          </View>
          {/* The number above says it already */}
          <View aria-hidden style={styles.pieces}>
            {Array.from({ length: ALL_PIECES }, (_, at) => (
              <View key={at} style={[styles.piece, at < onTime.pieces ? styles.full : styles.empty]} />
            ))}
          </View>
          <Text style={styles.rule}>The first deadline counts, also when it was moved.</Text>
        </>
      ) : (
        <View testID="kpis-on-time">
          <Text style={[styles.words, styles.strong]}>Finished on time</Text>
          <Text style={styles.none}>
            {data ? noFinishedWords(data) : problem ? "No number now" : "Loading the number"}
          </Text>
        </View>
      )}
    </View>
  );
}

function DueThisMonth({ summary, month }: { summary: KpiSummary; month: string }) {
  const { total, accepted, late, blocked } = workDue(summary);
  if (!total)
    return (
      <View style={styles.panel}>
        <Text style={styles.quiet}>No work is due in {month}.</Text>
      </View>
    );
  const spoken = (word: string, value: number) => `${word}, ${value} of ${taskWords(total)}`;
  return (
    <View style={styles.panel}>
      <Text style={styles.outOf}>Out of {taskWords(total)}</Text>
      <BarRow
        icon={icons.done}
        tone="green"
        label="Accepted"
        value={accepted}
        max={total}
        spokenLabel={spoken("Accepted", accepted)}
        testID="kpis-due-accepted"
      />
      <BarRow
        icon={icons.late}
        tone="red"
        label="Late"
        value={late}
        max={total}
        spokenLabel={spoken("Late", late)}
        testID="kpis-due-late"
      />
      <BarRow
        icon={icons.blocked}
        tone="red"
        label="Blocked"
        value={blocked}
        max={total}
        spokenLabel={spoken("Blocked", blocked)}
        testID="kpis-due-blocked"
      />
      {/* G-KPI-D02: the tile Late counts all late tasks */}
      <Text style={styles.foot}>A task can be both late and blocked. Only work due in {month}.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: space.lg },
  score: { backgroundColor: color.bar, paddingHorizontal: space.lg, paddingBottom: space.fields },
  time: { flexDirection: "row", alignItems: "center", gap: space.snug, marginBottom: space.near },
  timeWords: { ...text.note, color: color.onBarSub, flexShrink: 1 },
  numberLine: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", columnGap: space.wide, rowGap: space.sm },
  // The design sets this line 10 lower than the number is high. The theme has it whole, so the space is less
  number: { ...text.scoreNumber, letterSpacing: text.bigNumber.letterSpacing, color: color.onBar, marginVertical: -5 },
  beside: { flexGrow: 1, flexShrink: 1, flexBasis: 120, paddingBottom: space.xxs }, // large text goes under the number
  words: { ...text.longText, lineHeight: text.rowTitle.lineHeight, color: color.onBar },
  strong: { fontFamily: font.bold },
  none: { ...text.sheetTitle, color: color.onBar, marginTop: space.xs },
  pieces: { flexDirection: "row", gap: space.xs, marginTop: space.lg },
  piece: { flex: 1, height: size.bar, borderRadius: radius.bubbleCorner },
  full: { backgroundColor: color.onBar },
  empty: { borderWidth: border.control, borderColor: color.onBarSub },
  rule: { ...text.meta, color: color.onBarSub, marginTop: space.near },
  tiles: { paddingTop: space.wide, paddingHorizontal: space.lg, flexDirection: "row", flexWrap: "wrap", gap: space.near },
  tile: { flexGrow: 1, flexBasis: "40%" },
  tileWide: { flexGrow: 1, flexBasis: "100%" },
  // 44 to press, but the title keeps the height of a title without a word beside it
  around: { paddingHorizontal: space.lg },
  panel: {
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    backgroundColor: color.card,
    borderTopWidth: border.line,
    borderBottomWidth: border.line,
    borderColor: color.line,
  },
  outOf: { ...text.note, color: color.sub, marginBottom: space.xs },
  foot: { ...text.meta, color: color.sub, marginTop: space.snug },
  quiet: { ...text.note, color: color.sub },
  goals: { borderTopWidth: border.line, borderTopColor: color.line },
});
