// No drawing: follows KPIs
// M3-T03 (D-HOME-03): the work of the whole company on one page. It only reads what the app has loaded already.
import { router, useIsFocused } from "expo-router";
import { useMemo, useState, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { describeActivity } from "../../../../shared/taskActivity";
import { overview, overviewAvailable, percent, type OverviewSource } from "../../overviewModel";
import { BarRow } from "../../ui/BarRow";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { Meta } from "../../ui/Meta";
import { dayLabel } from "../../ui/MonthGrid";
import { ProgressBar } from "../../ui/ProgressBar";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { TextButton } from "../../ui/TextButton";
import { border, color, space, text } from "../../ui/theme";
import { Tile } from "../../ui/Tile";
import { Timeline } from "../../ui/Timeline";
import { useTextSize } from "../../ui/useMotion";
import { HOME_ZONE } from "../home/homeParts";
import { useClock } from "../home/useClock";
import { whenWords } from "../inbox/inboxModel";
import { taskWords } from "../kpis/kpiNumbers";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { dueWords } from "../tasks/taskGroups";
import { TaskRow } from "../tasks/TaskRow";
import { NeedsAttentionSheet } from "./NeedsAttentionSheet";

const SHOWN = 5; // rows under Needs attention. See all has the rest

type OverviewData = ReturnType<typeof overview>;

// Another company or person: nothing of before stays open
export function OverviewScreen() {
  const { company, session } = useWorkspace();
  return <OverviewPage key={`${company}:${session?.user.id}`} />;
}

function OverviewPage() {
  const w = useWorkspace();
  const { company } = w;
  const now = useClock(useIsFocused() && w.appActive);
  const [all, setAll] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const live = w.foreground ? w.work : null;
  const allowed = !!live && overviewAvailable(live.me.role);
  const zone = live?.company.timezone || HOME_ZONE;
  const data = useMemo(() => {
    if (!live || !allowed) return null;
    // The server also sends the status of a project, which the type of the app does not name
    const view = overview({ ...live, company: { timezone: zone } } as unknown as OverviewSource, now);
    const ids = new Set(view.attention.map(({ id }) => id));
    const late = new Set(view.focus.overdue.map(({ id }) => id));
    const tasks = live.tasks.filter(({ id }) => ids.has(id));
    return {
      view,
      // Late ones first: only a few rows show
      attention: [...tasks.filter(({ id }) => late.has(id)), ...tasks.filter(({ id }) => !late.has(id))],
    };
  }, [live, allowed, zone, now]);

  const personName = (id: string) => live?.people.find((one) => one.id === id)?.name ?? "Company member";
  const openTask = (id: string) => router.push({ pathname: "/task/[id]", params: { id, company } });

  async function refresh() {
    setRefreshing(true);
    try {
      await w.refresh("all");
    } catch (error) {
      w.setError((error as Error).message);
    } finally {
      setRefreshing(false);
    }
  }

  function body() {
    if (live && !allowed)
      return (
        <ScreenState
          icon={icons.lock}
          title="This page is for managers"
          detail="You find your own work on the page My tasks."
          action={{
            label: "Open My tasks",
            icon: icons.tasks,
            onPress: () => router.push({ pathname: "/(tabs)/my-work", params: { company } }),
          }}
        />
      );
    if (!data)
      return w.error ? (
        <ScreenState
          icon={icons.failed}
          title="We could not load the Overview"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: () => void refresh() }}
        />
      ) : (
        <Loading label="Loading the Overview" />
      );
    const { view, attention } = data;
    return (
      <>
        <Numbers view={view} />

        <SectionTitle
          title="Needs attention"
          end={
            attention.length > SHOWN ? (
              <TextButton
                label="See all"
                spokenLabel={`See all ${attention.length} tasks that need attention`}
                onPress={() => setAll(true)}
                testID="overview-see-all"
              />
            ) : undefined
          }
        />
        {attention.length ? (
          attention.slice(0, SHOWN).map((task, i) => {
            const due = dueWords(task, zone, now);
            return (
              <TaskRow
                key={task.id}
                id={task.id}
                title={task.title}
                status={task.status}
                due={due.text}
                late={due.late}
                owner={personName(task.ownerId)}
                first={!i}
                onOpen={openTask}
              />
            );
          })
        ) : (
          <Quiet>{live?.tasks.length ? "Nothing needs attention now." : "No tasks yet."}</Quiet>
        )}

        <SectionTitle title="Finished in the last 7 days" />
        <Week view={view} />

        <SectionTitle title="Departments" />
        {view.departments.length ? <Departments view={view} /> : <Quiet>No departments yet.</Quiet>}

        <SectionTitle title="Projects" />
        {view.projects.length ? (
          <Projects
            view={view}
            onOpen={(id) => router.push({ pathname: "/project/[id]", params: { id, company } })}
          />
        ) : (
          <Quiet>No active projects.</Quiet>
        )}

        <SectionTitle title="Latest activity" />
        {view.activities.length ? (
          <View testID="overview-activity">
            <Timeline
              items={view.activities.map(({ id, userId, action, detail: words, createdAt }) => {
                const { label, detail } = describeActivity(action, words);
                const more = detail.trim();
                const repeats = more.replace(/\.$/, "").toLowerCase() === label.toLowerCase();
                return {
                  id,
                  title: `${personName(userId)} ${label}`,
                  time: whenWords(createdAt, { zone, now }),
                  detail: repeats ? undefined : more,
                };
              })}
            />
          </View>
        ) : (
          <Quiet>No activity yet.</Quiet>
        )}
      </>
    );
  }

  return (
    <PageFrame
      page="/overview"
      title="Overview"
      onRefresh={live && !allowed ? undefined : () => void refresh()}
      refreshing={refreshing}
      contentStyle={styles.page}
    >
      {body()}
      {data ? (
        <NeedsAttentionSheet
          open={all}
          tasks={data.attention}
          zone={zone}
          now={now}
          personName={personName}
          onOpenTask={openTask}
          onClose={() => setAll(false)}
        />
      ) : null}
    </PageFrame>
  );
}

const Quiet = ({ children }: { children: ReactNode }) => (
  <View style={styles.panel}>
    <Text style={styles.quiet}>{children}</Text>
  </View>
);

function Numbers({ view: { cards, focus, projects } }: { view: OverviewData }) {
  const { large } = useTextSize();
  const style = large ? styles.tileWide : styles.tile;
  const [open, late, review, onTime] = cards;
  const owners = new Set(focus.overdue.map(({ ownerId }) => ownerId)).size;
  const counted = onTime.progress !== undefined;
  const onTimeWords = counted
    ? onTime.detail.replace("met the original deadline", "met the first deadline")
    : "No finished task with a deadline";
  return (
    <View style={styles.tiles}>
      <Tile
        label="Open tasks"
        value={open.value}
        detail={`In ${projects.length} active ${projects.length === 1 ? "project" : "projects"}`}
        icon={icons.tasks}
        style={style}
        testID="overview-open"
      />
      <Tile
        label="Late tasks"
        value={late.value}
        detail={owners ? `${owners} ${owners === 1 ? "owner" : "owners"} to help` : "Nothing is late"}
        icon={icons.late}
        of="red"
        style={style}
        testID="overview-late"
      />
      <Tile
        label="To review"
        value={review.value}
        detail={focus.review.length ? "Ready for a decision" : "Nothing waits"}
        icon={icons.review}
        of="blue"
        style={style}
        testID="overview-review"
      />
      <Tile
        label="Finished on time"
        value={onTime.value}
        detail={onTimeWords}
        spokenLabel={counted ? undefined : `Finished on time, no number yet, ${onTimeWords}`}
        icon={icons.done}
        of="green"
        style={style}
        testID="overview-on-time"
      />
    </View>
  );
}

function Week({ view: { date, pulse } }: { view: OverviewData }) {
  const most = Math.max(1, ...pulse.map(({ accepted }) => accepted));
  return (
    <View style={styles.panel} testID="overview-week">
      {pulse.map(({ day, accepted }) => {
        const [weekday, number, month] = dayLabel(day).split(" ");
        return (
          <BarRow
            key={day}
            label={day === date ? "Today" : `${weekday} ${number} ${month}`}
            value={accepted}
            max={most}
            tone="green"
            spokenLabel={`${day === date ? "Today" : dayLabel(day)}, ${taskWords(accepted)} finished`}
          />
        );
      })}
    </View>
  );
}

function Departments({ view: { departments } }: { view: OverviewData }) {
  return (
    <View style={[styles.panel, styles.departments]} testID="overview-departments">
      {departments.map(({ id, name, open, overdue, accepted, total }) => {
        const facts = [`${open} open`, overdue ? `${overdue} late` : "Nothing late"];
        if (!total)
          return (
            <View key={id} accessible>
              <Text style={styles.name}>{name}</Text>
              <Text style={styles.quiet}>No tasks yet</Text>
            </View>
          );
        return (
          <View key={id}>
            <BarRow
              label={name}
              value={accepted}
              max={total}
              valueText={`${accepted} of ${total}`}
              spokenLabel={[name, `${accepted} of ${taskWords(total)} finished`, ...facts].join(", ")}
            />
            {/* The row above says it already */}
            <View aria-hidden style={styles.facts}>
              <Meta icon={icons.tasks}>{facts[0]}</Meta>
              <Meta icon={overdue ? icons.late : icons.done} late={overdue > 0}>
                {facts[1]}
              </Meta>
            </View>
          </View>
        );
      })}
    </View>
  );
}

function Projects({ view: { projects }, onOpen }: { view: OverviewData; onOpen: (id: string) => void }) {
  return projects.map(({ id, name, risk, accepted, total }, i) => {
    const title = name.trim();
    const finished = `${accepted} of ${total} finished, ${percent(accepted, total)}%`;
    const state = !total ? "No tasks yet" : risk ? `${taskWords(risk)} at risk` : "Nothing at risk";
    return (
      <ListRow
        key={id}
        first={!i}
        title={title}
        second={
          <>
            <Meta icon={risk ? icons.late : total ? icons.done : icons.info} late={risk > 0}>
              {state}
            </Meta>
            {total ? (
              <>
                <Meta icon={icons.tasks}>{finished}</Meta>
                <View style={styles.bar}>
                  <ProgressBar decorative value={accepted} max={total} spokenLabel={title} />
                </View>
              </>
            ) : null}
          </>
        }
        spokenLabel={[title, state, total ? finished : ""].filter(Boolean).join(", ")}
        onPress={() => onOpen(id)}
        testID="overview-project"
      />
    );
  });
}

const styles = StyleSheet.create({
  page: { paddingBottom: space.lg },
  tiles: { paddingTop: space.wide, paddingHorizontal: space.lg, flexDirection: "row", flexWrap: "wrap", gap: space.near },
  tile: { flexGrow: 1, flexBasis: "40%" },
  tileWide: { flexGrow: 1, flexBasis: "100%" },
  panel: {
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    backgroundColor: color.card,
    borderTopWidth: border.line,
    borderBottomWidth: border.line,
    borderColor: color.line,
  },
  quiet: { ...text.note, color: color.sub },
  departments: { gap: space.md },
  name: { ...text.noteStrong, color: color.ink },
  facts: { flexDirection: "row", flexWrap: "wrap", columnGap: space.wide, rowGap: space.xxs },
  bar: { width: "100%", paddingTop: space.xxs },
});
