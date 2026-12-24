// M11-T24.2 and .3: Planning, the next seven days with tasks, milestones and meetings. The page with the hours and the
// dates of before is behind the icon Check the plan, until that page is drawn (M11-T23).
import { router, useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { RefreshControl, SectionList, StyleSheet, Text, View } from "react-native";
import { client } from "../../client";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { color, space, text } from "../../ui/theme";
import { useClock } from "../home/useClock";
import { notSentMessage } from "../shell/keepForm";
import { NeedsInternet } from "../shell/NeedsInternet";
import { isOffline, PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { dayTitle } from "./planWords";
import { usePlanningWeek, type WeekRow } from "./usePlanningWeek";

const NEEDS_INTERNET = "Planning needs internet";
const keyOf = (row: WeekRow) => row.key;

export function PlanningWeekScreen() {
  const w = useWorkspace();
  const { company } = w;
  const now = useClock(useIsFocused() && !!w.work);
  const { today, days, tasks, meetings } = usePlanningWeek(now);
  const { strip } = useConnection();
  const say = useMessage();
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const people = new Map(w.work?.people.map(({ id, name }) => [id, name]));
  const sections = days.map(({ date, rows }) => ({ date, data: rows }));
  const settled = (tasks.loaded || tasks.failed) && (meetings.loaded || meetings.failed);
  const nothingLoaded = !tasks.loaded && !meetings.loaded;
  const complete = tasks.loaded && meetings.loaded && !tasks.failed && !meetings.failed;
  const empty = complete && days.every(({ rows }) => !rows.length);

  const retry = () => {
    if (tasks.failed) tasks.retry();
    if (meetings.failed) meetings.retry();
  };

  async function refresh() {
    const generation = client.generation;
    setRefreshing(true);
    try {
      // With the tasks the plan is read again. The meetings have their own notice when they fail
      await Promise.all([w.refresh("tasks"), meetings.reload()]);
    } catch (error) {
      if (alive.current && generation === client.generation)
        say(notSentMessage(error, { title: "Planning not updated", tryAgain: () => void refresh() }));
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }

  function open(row: WeekRow) {
    if (row.kind === "meeting")
      router.push({ pathname: "/meeting/[id]", params: { company, id: row.meetingId, occurrence: row.occurrenceId } });
    else if (row.kind === "milestone")
      router.push({ pathname: "/milestone/[id]", params: { company, id: row.id, project: row.projectId } });
    else router.push({ pathname: "/task/[id]", params: { company, id: row.id } });
  }

  function state() {
    if (!settled) return <Loading label="Loading the next seven days" />;
    if (empty)
      return (
        <ScreenState
          icon={icons.planning}
          title="Nothing planned"
          detail="Tasks and meetings of the next seven days stand here."
        />
      );
    if (!nothingLoaded) return null;
    if (isOffline(strip) && !strip?.server) return <NeedsInternet title={NEEDS_INTERNET} onRetry={retry} />;
    return (
      <ScreenState
        icon={icons.failed}
        title="We could not load the planning"
        detail="Check your internet, then try again."
        action={{ label: "Try again", icon: icons.retry, onPress: retry }}
      />
    );
  }
  const instead = state();

  return (
    <PageFrame
      page="/planning"
      title="Planning"
      subtitle="The next seven days"
      offlineTitle={NEEDS_INTERNET}
      scroll={false}
      actions={[
        {
          icon: icons.workload,
          label: "Check the plan",
          testID: "planning-check",
          onPress: () => router.push({ pathname: "/planning", params: { company, check: "1" } }),
        },
      ]}
    >
      <SectionList
        testID="planning-week"
        sections={instead ? [] : sections}
        keyExtractor={keyOf}
        initialNumToRender={30}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={color.sub}
            colors={[color.ink]}
          />
        }
        ListHeaderComponent={
          !instead && (tasks.failed || meetings.failed) ? (
            <View style={styles.notices}>
              {tasks.failed ? (
                <Notice
                  kind="red"
                  text={tasks.loaded ? "The tasks could not be updated." : "The tasks could not be loaded. You see only the meetings."}
                  action={{ label: "Try again", spokenLabel: "Load the tasks again", onPress: tasks.retry }}
                />
              ) : null}
              {meetings.failed ? (
                <Notice
                  kind="red"
                  text={
                    meetings.loaded
                      ? "The meetings could not be updated. Some can be missing."
                      : "The meetings could not be loaded. You see only the tasks."
                  }
                  action={{ label: "Try again", spokenLabel: "Load the meetings again", onPress: meetings.retry }}
                />
              ) : null}
            </View>
          ) : undefined
        }
        ListEmptyComponent={instead ?? undefined}
        renderSectionHeader={({ section }) => <SectionTitle title={dayTitle(section.date, today)} />}
        renderSectionFooter={({ section }) =>
          // Only when everything is there: otherwise the day can have more
          complete && !section.data.length ? <Text style={styles.quiet}>Nothing planned</Text> : null
        }
        renderItem={({ item, index }) => (
          <PlanRow row={item} owner={item.kind === "task" ? people.get(item.ownerId) : undefined} first={index === 0} onOpen={open} />
        )}
      />
    </PageFrame>
  );
}

type PlanRowProps = { row: WeekRow; owner?: string; first: boolean; onOpen: (row: WeekRow) => void };

function PlanRow({ row, owner, first, onOpen }: PlanRowProps) {
  const { icon, red, words } = lookOf(row, owner);
  const second = words.filter(Boolean).join(", ") || "All day";
  return (
    <ListRow
      testID={`planning-${row.kind}`}
      title={row.title}
      lead={<IconBox icon={icon} of={red ? "red" : "grey"} />}
      second={second}
      spokenLabel={`${row.title}, ${second}`}
      first={first}
      onPress={() => onOpen(row)}
    />
  );
}

function lookOf(row: WeekRow, owner?: string) {
  if (row.kind === "meeting") return { icon: row.recurring ? icons.repeat : icons.meetings, red: false, words: [row.time] };
  if (row.kind === "milestone")
    return {
      icon: icons.emojiSite,
      red: row.late,
      words: [row.late ? "Late" : row.accepted ? "Accepted" : "", row.time || "All day"],
    };
  return {
    icon: row.blocked ? icons.blocked : row.late ? icons.late : icons.tasks,
    red: row.blocked || row.late,
    words: [row.blocked ? "Blocked" : "", row.late ? "Late" : "", row.time, owner],
  };
}

const styles = StyleSheet.create({
  list: { flexGrow: 1, paddingBottom: space.xl },
  notices: { padding: space.lg, paddingBottom: 0, gap: space.near },
  quiet: { ...text.note, color: color.sub, paddingHorizontal: space.lg },
});
