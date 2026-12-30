// M4-T04: the tab Tasks. One virtual list with the groups in it, so that 2,000 tasks stay fast.
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, View, type ListRenderItemInfo } from "react-native";
import { assignmentLabel } from "../../../../shared/taskAssignment";
import { client } from "../../client";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { FilterChip } from "../../ui/FilterChip";
import { FloatingButton, useFloatingSpace } from "../../ui/FloatingButton";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { TextButton } from "../../ui/TextButton";
import { color, space } from "../../ui/theme";
import { notSentMessage } from "../shell/keepForm";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { TaskFiltersSheet } from "./TaskFiltersSheet";
import { dueWords, noFilters, type TaskView } from "./taskGroups";
import { TaskRow } from "./TaskRow";
import { TaskToolsSheet } from "./TaskToolsSheet";
import { useTaskList, type TaskListEntry } from "./useTaskList";

export type TaskListScreenProps = {
  start?: TaskView; // the choice at the top when the page opens
  late?: boolean; // opens with the filter "Late only" on, from "See all" of Late work on Home
};

// Another company, person or right: the filters of before may name things that this person must not
// see any more, so the page starts again. A short time without data is no change.
export function TaskListScreen({ start = "all", late = false }: TaskListScreenProps) {
  const w = useWorkspace();
  const live = w.foreground ? w.work : null;
  const basis = live ? `${live.readBasis ?? ""}:${live.me.role}` : "";
  const [known, setKnown] = useState({ basis, run: 0 });
  if (basis && basis !== known.basis) setKnown({ basis, run: known.basis ? known.run + 1 : known.run });
  return (
    <TaskListPage key={`${w.company}:${w.session?.user.id}:${w.policyEpoch}:${known.run}`} start={start} onlyLate={late && !known.run} />
  );
}

const keyOf = (entry: TaskListEntry) => entry.key;

function TaskListPage({ start, onlyLate }: { start: TaskView; onlyLate: boolean }) {
  const underButton = { paddingBottom: useFloatingSpace() };
  const w = useWorkspace();
  const { company } = w;
  const list = useTaskList(start, onlyLate ? { ...noFilters, due: "overdue" } : noFilters);
  const { zone, now, ownerName, filters, finished, counts, source } = list;
  const say = useMessage();
  const [sheet, setSheet] = useState<"filters" | "tools" | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const live = w.foreground ? w.work : null;
  const canCreate = !!live && live.me.role !== "viewer";
  const newTask = () => router.push({ pathname: "/task/new", params: { company } });
  const openTask = useCallback(
    (id: string) => router.push({ pathname: "/task/[id]", params: { id, company } }),
    [company],
  );

  async function refresh() {
    const generation = client.generation;
    setRefreshing(true);
    try {
      await (w.foreground ? w.refresh("tasks") : w.retryCompanyAccess());
    } catch (error) {
      if (alive.current && generation === client.generation)
        say(notSentMessage(error, { title: "Tasks not updated", tryAgain: () => void refresh() }));
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }

  // The file needs all fields of the tasks, in the order of the list
  const shownTasks = useMemo(() => {
    const tasks = new Map(live?.tasks.map((task) => [task.id, task]));
    return list.shown.flatMap(({ id }) => tasks.get(id) ?? []);
  }, [live, list.shown]);

  const renderItem = ({ item }: ListRenderItemInfo<TaskListEntry>) => {
    if ("task" in item) {
      const { task } = item;
      const due = dueWords(task, zone, now);
      const assignedBy = list.view === "mine"
        ? task.assignment?.kind === "person" && task.assignment.byName
          ? `Assigned by ${task.assignment.byName}`
          : assignmentLabel(task.assignment)
        : undefined;
      return (
        <TaskRow
          id={task.id}
          title={task.title}
          status={task.status}
          due={due.text}
          late={due.late}
          owner={ownerName(task.ownerId)}
          assignedBy={assignedBy}
          first={item.first}
          onOpen={openTask}
        />
      );
    }
    const folds = item.group === "finished" && finished.canFold;
    return (
      <SectionTitle
        title={item.title}
        end={
          folds ? (
            <TextButton
              label={finished.open ? "Hide" : `Show ${finished.count}`}
              spokenLabel={finished.open ? "Hide finished tasks" : `Show ${finished.count} finished tasks`}
              testID="task-list-finished"
              onPress={() => finished.setOpen(!finished.open)}
            />
          ) : undefined
        }
      />
    );
  };

  const withCount = (label: string, view: TaskView) => (counts ? `${label} ${counts[view]}` : label);
  const late = filters.due === "overdue";
  const { filterCount } = list;

  return (
    <PageFrame
      page="/work"
      title="Tasks"
      saved="tasks"
      offlineTitle="Tasks need internet"
      scroll={false}
      actions={
        live
          ? [
              {
                icon: icons.moreActions,
                label: "More for tasks",
                onPress: () => setSheet("tools"),
                testID: "task-list-more",
              },
            ]
          : undefined
      }
      floating={
        canCreate ? (
          <FloatingButton main={{ label: "New task", icon: icons.add, onPress: newTask, testID: "task-list-new" }} />
        ) : undefined
      }
    >
      {source ? (
        <FlatList
          testID="workspace-task-list"
          data={list.entries}
          keyExtractor={keyOf}
          renderItem={renderItem}
          // More than one screen, so that the first picture is complete
          initialNumToRender={12}
          contentContainerStyle={[styles.list, canCreate && underButton]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void refresh()}
              tintColor={color.sub}
              colors={[color.ink]}
            />
          }
          ListHeaderComponent={
            <View style={styles.head}>
              <ChoiceSwitch<TaskView>
                label="Which tasks"
                value={list.view}
                onChange={list.setView}
                options={[
                  { value: "mine", label: "My tasks" },
                  { value: "all", label: withCount("All", "all") },
                  { value: "review", label: withCount("To review", "review") },
                ]}
              />
              <View style={styles.chips}>
                <FilterChip
                  label="Late only"
                  icon={icons.late}
                  on={late}
                  onPress={() => list.setFilters({ ...filters, due: late ? "" : "overdue" })}
                  testID="task-list-late"
                />
                <FilterChip
                  label={filterCount ? `Filters ${filterCount}` : "Filters"}
                  spokenLabel={filterCount ? `Filters, ${filterCount} set` : "Filters"}
                  icon={icons.filters}
                  onPress={() => setSheet("filters")}
                  testID="task-list-filters"
                />
              </View>
            </View>
          }
          ListEmptyComponent={
            filterCount ? (
              <ScreenState
                icon={icons.filters}
                title="No task matches these filters"
                detail="Change a filter, or clear all of them."
                action={{ label: "Clear", icon: icons.close, onPress: () => list.setFilters(noFilters) }}
              />
            ) : list.view === "review" ? (
              <ScreenState
                icon={icons.review}
                title="Nothing to review"
                detail="Tasks that wait for your answer stand here."
              />
            ) : (
              <ScreenState
                icon={icons.tasks}
                title="No tasks yet"
                detail={
                  canCreate ? "Write down what must be done, and who does it." : "Tasks that you may see stand here."
                }
                action={canCreate ? { label: "New task", icon: icons.add, onPress: newTask } : undefined}
              />
            )
          }
        />
      ) : w.error ? (
        <ScreenState
          icon={icons.failed}
          title="We could not load your tasks"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: () => void refresh() }}
        />
      ) : (
        <Loading label="Loading your tasks" />
      )}
      {source ? (
        <TaskFiltersSheet
          open={sheet === "filters"}
          onClose={() => setSheet(null)}
          filters={filters}
          onChange={list.setFilters}
          sort={list.sort}
          onSort={list.setSort}
          assignmentGrouping={list.view === "mine" ? {
            enabled: list.groupByAssignmentDate,
            onChange: list.setGroupByAssignmentDate,
          } : undefined}
          me={source.me.id}
          hasTeam={source.team.size > 0}
          people={source.people}
          departments={source.departments}
          projects={source.projects}
        />
      ) : null}
      {live ? (
        <TaskToolsSheet
          open={sheet === "tools"}
          onClose={() => setSheet(null)}
          tasks={shownTasks}
          canCreate={canCreate}
        />
      ) : null}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  list: { flexGrow: 1 }, // an empty state can stand in the middle
  head: {
    paddingTop: space.wide,
    paddingHorizontal: space.lg,
    paddingBottom: space.xxs,
    gap: space.near,
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
