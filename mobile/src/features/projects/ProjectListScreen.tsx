// M11-T20.3: the list of projects, at /projects and in the hidden tab /project-list. A row opens in its place.
import { router, useIsFocused } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FlatList, RefreshControl, StyleSheet, View, type ListRenderItemInfo } from "react-native";
import { client } from "../../client";
import { projectStatusOptions } from "../../projectPresentation";
import { FilterChip } from "../../ui/FilterChip";
import { FloatingButton, FLOATING_SPACE } from "../../ui/FloatingButton";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { SearchField } from "../../ui/SearchField";
import { color, space } from "../../ui/theme";
import { useClock } from "../home/useClock";
import { notSentMessage } from "../shell/keepForm";
import { NeedsInternet } from "../shell/NeedsInternet";
import { isOffline, PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { TaskChoiceSheet } from "../tasks/TaskChoiceSheet";
import { progressByProject } from "./projectProgress";
import { ProjectRow } from "./ProjectRow";
import { useProjects, type ProjectEntry } from "./useProjects";

export type NewProjectForm = { onClose: () => void; onCreated: (id: string) => void };
export type ProjectListScreenProps = {
  page: "/projects" | "/project-list"; // the address that shows it
  newProject: (form: NewProjectForm) => ReactNode; // the form of before, until ProjectForm is drawn
};

// Another company, person or right: the filters of before go away
export function ProjectListScreen(props: ProjectListScreenProps) {
  const w = useWorkspace();
  return <ProjectListPage key={`${w.company}:${w.session?.user.id}:${w.policyEpoch}`} {...props} />;
}

const keyOf = ({ project }: ProjectEntry) => project.id;

function ProjectListPage({ page, newProject }: ProjectListScreenProps) {
  const w = useWorkspace();
  const { company } = w;
  const live = w.foreground ? w.work : null;
  const list = useProjects("active", { counts: true });
  const { read, all, visible, filters, change, departments, mayCreate } = list;
  const { strip } = useConnection();
  const now = useClock(useIsFocused() && !!live);
  const say = useMessage();
  const [openId, setOpenId] = useState("");
  const [searching, setSearching] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // The server sends the numbers. An older one does not: then the tasks are counted here, because with a sure access
  // every task that this person may see is on the phone
  const tasks = live?.tasks ?? null;
  const zone = live?.company.timezone || "Asia/Kolkata";
  const progress = useMemo(
    () => progressByProject((all ?? []).map(({ project }) => project), tasks, zone, now),
    [all, tasks, zone, now],
  );

  const openProject = (id: string) => router.push({ pathname: "/project/[id]", params: { id, company } });
  const create = () => setCreating(true);

  async function refresh() {
    const generation = client.generation;
    setRefreshing(true);
    try {
      // The tasks too, for the bars. With them the list of projects is read again
      await w.refresh("tasks");
    } catch (error) {
      if (alive.current && generation === client.generation)
        say(notSentMessage(error, { title: "Projects not updated", tryAgain: () => void refresh() }));
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }

  const activeCount = all?.filter(({ project }) => project.status === "active").length ?? 0;
  const onlyActive = filters.status === "active" && !filters.departmentId && !filters.search.trim();
  const subtitle = !all?.length
    ? undefined
    : onlyActive
      ? `${activeCount} active ${activeCount === 1 ? "project" : "projects"}`
      : `Showing ${visible.length} of ${all.length}`;
  const department = departments.find(({ id }) => id === filters.departmentId)?.name;

  function empty() {
    if (!all) {
      if (read.denied)
        return (
          <ScreenState
            icon={icons.notAllowed}
            title="You cannot open the projects"
            detail="Your access may have changed. Try again, or ask the person who manages the company."
            action={{ label: "Try again", icon: icons.retry, onPress: read.retry }}
          />
        );
      if (!read.error) return <Loading label="Loading the projects" />;
      if (isOffline(strip) && !strip?.server)
        return <NeedsInternet title="Projects need internet" onRetry={read.retry} />;
      return (
        <ScreenState
          icon={icons.failed}
          title="We could not load the projects"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: read.retry }}
        />
      );
    }
    if (!all.length)
      return (
        <ScreenState
          icon={icons.projects}
          title="No projects yet"
          detail={
            mayCreate ? "Make a project to keep tasks that belong together." : "Projects that you may see stand here."
          }
          action={mayCreate ? { label: "New project", icon: icons.add, onPress: create } : undefined}
        />
      );
    return (
      <ScreenState
        icon={icons.filters}
        title="No project matches"
        detail="Try another word, status or department."
        action={{ label: "Clear filters", icon: icons.close, onPress: list.clear }}
      />
    );
  }

  const renderItem = ({ item, index }: ListRenderItemInfo<ProjectEntry>) => {
    const { id } = item.project;
    return (
      <ProjectRow
        entry={item}
        progress={progress.get(id)}
        open={openId === id}
        first={index === 0}
        onToggle={() => setOpenId(openId === id ? "" : id)}
        onOpenProject={() => openProject(id)}
      />
    );
  };

  return (
    <PageFrame
      page={page}
      title="Projects"
      subtitle={subtitle}
      offlineTitle="Projects need internet"
      scroll={false}
      actions={
        all?.length
          ? [
              {
                icon: searching ? icons.close : icons.search,
                label: searching ? "Close search" : "Search projects",
                onPress: () => {
                  if (searching) change({ search: "" });
                  setSearching(!searching);
                },
                testID: "project-list-search",
              },
            ]
          : undefined
      }
      floating={
        mayCreate ? (
          <FloatingButton main={{ label: "New project", icon: icons.add, onPress: create, testID: "project-list-new" }} />
        ) : undefined
      }
    >
      <FlatList
        testID="workspace-projects"
        data={visible}
        keyExtractor={keyOf}
        renderItem={renderItem}
        initialNumToRender={12}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.list, mayCreate && styles.underButton]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={color.sub}
            colors={[color.ink]}
          />
        }
        ListHeaderComponent={
          all?.length ? (
            <View style={styles.head}>
              {read.error ? (
                <Notice
                  kind="red"
                  text="The projects could not be updated."
                  action={{ label: "Try again", spokenLabel: "Load the projects again", onPress: read.retry }}
                />
              ) : null}
              {searching ? (
                <SearchField
                  autoFocus
                  label="Find a project"
                  placeholder="Name, owner or department"
                  value={filters.search}
                  onChange={(search) => change({ search })}
                />
              ) : null}
              <View style={styles.chips}>
                {projectStatusOptions.map(({ value, label }) => (
                  <FilterChip
                    key={value}
                    label={label}
                    on={filters.status === value}
                    onPress={() => change({ status: filters.status === value ? "" : value })}
                    testID={`project-list-${value}`}
                  />
                ))}
                {departments.length ? (
                  <FilterChip
                    label={department ?? "Department"}
                    spokenLabel={`Department, ${department ?? "all"}`}
                    icon={icons.place}
                    onPress={() => setChoosing(true)}
                    testID="project-list-department"
                  />
                ) : null}
              </View>
            </View>
          ) : undefined
        }
        ListEmptyComponent={empty()}
      />
      <TaskChoiceSheet
        open={choosing && !!live}
        title="Department"
        none="All departments"
        search="Find a department"
        choices={departments.map(({ id, name }) => ({ id, label: name }))}
        value={filters.departmentId ? [filters.departmentId] : []}
        onChange={([departmentId = ""]) => change({ departmentId })}
        onClose={() => setChoosing(false)}
      />
      {creating && mayCreate
        ? newProject({
            onClose: () => setCreating(false),
            onCreated: (id) => {
              setCreating(false);
              read.retry();
              openProject(id);
            },
          })
        : null}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  list: { flexGrow: 1 }, // an empty state can stand in the middle
  underButton: { paddingBottom: FLOATING_SPACE },
  head: { paddingVertical: space.wide, paddingHorizontal: space.lg, gap: space.near },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
