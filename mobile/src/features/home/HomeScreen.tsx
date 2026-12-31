// M3-T01 and M3-T02: Home. Fresh data, or the saved copy of the phone until the access is checked. What a
// person sees follows the role (homeParts.ts); the server still decides what is in every list.
import { RolePriorities } from "../overview/RolePriorities";
import { router, useIsFocused } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { dailyWork } from "../../home/dailyWorkModel";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { ScreenState } from "../../ui/ScreenState";
import { color, space, text } from "../../ui/theme";
import { useTextSize } from "../../ui/useMotion";
import { overviewAvailable } from "../../overviewModel";
import { isOffline, PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { ListTask } from "../tasks/taskGroups";
import { CompanyMark } from "../look/CompanyMark";
import { useCompanyLook } from "../look/useCompanyLook";
import { HomeHero } from "./HomeHero";
import {
  greeting,
  HOME_ZONE,
  homeNumber,
  homeParts,
  homeShortcuts,
  homeSource,
  type HomePart,
  type ShortcutId,
} from "./homeParts";
import { HomeShortcuts } from "./HomeShortcuts";
import { LateWork } from "./LateWork";
import { lateList, MOST_ROWS } from "./listRules";
import { monthPeriod } from "./monthNumber";
import { MyTasks } from "./MyTasks";
import { NeedsYouNow } from "./NeedsYouNow";
import { TeamWeek } from "./TeamWeek";
import { useClock } from "./useClock";
import { useHomeLists, type HomeList } from "./useHomeLists";
import { YourDay } from "./YourDay";

/** Height of the mark in the top bar. The opening ends with it (timeline.ts, markHome). */
const MARK_HEIGHT = 46;

const SHORTCUT_PAGE = {
  task: "/task/new",
  finance: "/finance",
  expense: "/expense/new",
  meeting: "/meeting/new",
  projects: "/(tabs)/project-list",
  calendar: "/calendar",
} as const satisfies Record<ShortcutId, string>;

export function HomeScreen() {
  const w = useWorkspace();
  const focused = useIsFocused();
  const { large } = useTextSize();
  const look = useCompanyLook();
  const [refreshing, setRefreshing] = useState(false);
  const visible = focused && w.appActive;
  const now = useClock(visible);
  const source = homeSource(w);
  const connection = useConnection("home");
  const { needs, day, team, reload } = useHomeLists(source, now, visible, isOffline(connection.strip));

  async function refresh() {
    setRefreshing(true);
    reload();
    try {
      await w.refresh();
    } catch (error) {
      w.setError((error as Error).message);
    } finally {
      setRefreshing(false);
    }
  }

  const params = { company: w.company };
  const openTask = (id: string) => router.push({ pathname: "/task/[id]", params: { ...params, id } });
  const openInbox = () => router.push({ pathname: "/(tabs)/inbox", params });
  const openCalendar = () => router.push({ pathname: "/calendar", params });

  function content() {
    if (!source)
      return w.error ? (
        <ScreenState
          icon={icons.failed}
          title="Your work could not be loaded"
          detail="Check your connection, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: () => void refresh() }}
        />
      ) : (
        <Loading label="Loading your work" />
      );
    const { me, zone, tasks } = source;
    const parts = homeParts(me.role);
    const shows = (part: HomePart) => parts.includes(part);
    const moment = { company: w.company, zone, now, me: me.id, people: source.people };
    return (
      <>
        <HomeHero
          number={homeNumber(source, now)}
          period={monthPeriod(now, zone)}
          userId={me.id}
          visible={visible}
          look={look}
          // Who may not see KPIs (useKpis.ts) has the goals
          onOpenKpis={() => router.push({ pathname: overviewAvailable(me.role) ? "/kpis" : "/goals", params })}
        />
        {me.role === "viewer" ? <Text style={styles.readOnly}>You can read, but not change.</Text> : null}
        {me.role==="member" && source.live && w.work && <RolePriorities work={w.work} now={now} openTask={openTask}/>}
        <HomeShortcuts
          shortcuts={homeShortcuts(me.role)}
          claims={source.claims}
          onOpen={(id) => router.push({ pathname: SHORTCUT_PAGE[id], params })}
        />
        {shows("needs") ? (
          <NeedsYouNow list={needs} onOpen={(route) => (route ? router.push(route) : openInbox())} />
        ) : null}
        {shows("day") ? (
          <YourDay
            list={day}
            onCalendar={openCalendar}
            onOpen={({ id, meetingId }) =>
              router.push({ pathname: "/meeting/[id]", params: { ...params, id: meetingId, occurrence: id } })}
            onJoin={({ id, meetingId }) =>
              router.push({
                pathname: "/meeting/[id]",
                params: { ...params, id: meetingId, occurrence: id, panel: "join" },
              })}
          />
        ) : null}
        {shows("late") && tasks ? (
          <LateWork
            list={lateList(tasks, moment, source.cut)}
            onOpen={openTask}
            onAll={(onlyLate) =>
              router.push({ pathname: "/(tabs)/work", params: onlyLate ? { ...params, view: "late" } : params })}
          />
        ) : null}
        {shows("mine") ? (
          <MyTasks
            list={mostUrgent(tasks, me, zone, now)}
            zone={zone}
            now={now}
            onOpen={openTask}
            onAll={() => router.push({ pathname: "/(tabs)/my-work", params })}
          />
        ) : null}
        {shows("team") ? (
          <TeamWeek
            list={team}
            onOpen={(id) => router.push({ pathname: "/people/[id]", params: { ...params, id } })}
            onWorkload={() => router.push({ pathname: "/workload", params })}
          />
        ) : null}
      </>
    );
  }

  return (
    <PageFrame
      page="/home"
      title={greeting(source?.me.name ?? w.session?.user.name ?? "", source?.zone ?? HOME_ZONE, now, large || look === "karotrip")} // the wide logo leaves less room
      before={<CompanyMark look={look} height={MARK_HEIGHT} />}
      saved="home"
      offlineTitle="Home needs internet"
      onRefresh={() => void refresh()}
      refreshing={refreshing}
      contentStyle={styles.page}
      testID="workspace-today"
    >
      {content()}
    </PageFrame>
  );
}

/** The own open tasks that must be done first. The order is the one of the old Home. */
function mostUrgent(
  tasks: readonly ListTask[] | null,
  me: { id: string; role: string },
  zone: string,
  now: Date,
): HomeList<readonly ListTask[]> {
  if (!tasks) return { state: "offline" };
  const { mine } = dailyWork({ me, company: { timezone: zone }, tasks, expenses: [] }, now);
  return { state: "ready", data: mine.slice(0, MOST_ROWS) };
}

const styles = StyleSheet.create({
  page: { paddingBottom: space.block },
  readOnly: {
    ...text.note,
    color: color.sub,
    backgroundColor: color.card,
    paddingTop: space.md,
    paddingHorizontal: space.xl,
  },
});
