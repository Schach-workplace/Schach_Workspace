// M11-T22.2: one project: how far it is, dates, facts, milestones and tasks. What a person may not do is not shown.
// The server links no chat, meeting or call to a project yet, so these buttons are not here (G-PROJ-B03 to B05).
import { router, useIsFocused } from "expo-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { isTaskLate } from "../../../../shared/taskFilters";
import { client } from "../../client";
import { projectStatus } from "../../projectPresentation";
import { useReportQuestionCapabilities } from "../../useReportQuestionCapabilities";
import { companyDate } from "../../workDates";
import { FactGrid, type Fact } from "../../ui/FactGrid";
import { FloatingButton } from "../../ui/FloatingButton";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { LoadMore, useRowsInSteps } from "../../ui/loadMore";
import { MenuRow } from "../../ui/MenuRow";
import { useMessage } from "../../ui/Message";
import { Meta } from "../../ui/Meta";
import { Notice } from "../../ui/Notice";
import { ProgressBar } from "../../ui/ProgressBar";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { Sheet } from "../../ui/Sheet";
import { TextButton } from "../../ui/TextButton";
import { border, color, space, text, tone } from "../../ui/theme";
import type { TopBarAction } from "../../ui/TopBar";
import { aiIsOn } from "../ai/aiLinks";
import { useClock } from "../home/useClock";
import { notSentMessage } from "../shell/keepForm";
import { NeedsInternet } from "../shell/NeedsInternet";
import { isOffline, PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkData } from "../shell/workspaceTypes";
import { dueWords, isFinished } from "../tasks/taskGroups";
import { taskRights } from "../tasks/taskRights";
import { TaskRow } from "../tasks/TaskRow";
import { longDay } from "./planWords";
import { percentDone } from "./projectProgress";
import { useProject, type DatedDetail } from "./useProject";

const PAGE = "/project/[id]";
const NEEDS_INTERNET = "This project needs internet";
const LONG = 180; // about four lines

type ProjectPage = ReturnType<typeof useProject>;
type Milestone = NonNullable<ProjectPage["milestoneList"]>[number];
const zoneOf = (work: WorkData) => work.company.timezone || "Asia/Kolkata";

export type ProjectDetailScreenProps = {
  id: string;
  milestone?: string; // opens the page of this milestone
};

export function ProjectDetailScreen({ id, milestone }: ProjectDetailScreenProps) {
  const w = useWorkspace();
  const { company, work } = w;
  const page = useProject(id);
  const { read, detail } = page;
  const ai = useReportQuestionCapabilities(!!detail);
  const now = useClock(useIsFocused() && !!work);
  const say = useMessage();
  const [menu, setMenu] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const openMilestone = (one: string) =>
    router.push({ pathname: "/milestone/[id]", params: { company, id: one } });
  // A link can name a milestone that is not there any more. Then only the project opens
  const linked = !read.denied && !!milestone && !!page.milestoneList?.some((one) => one.id === milestone);
  const openLinked = useEffectEvent(() => {
    if (!milestone) return;
    // Used once: the way back from the milestone ends at the project and does not open it again
    router.setParams({ milestone: "" });
    openMilestone(milestone);
  });
  useEffect(() => {
    if (linked) openLinked();
  }, [linked]);
  // The project is gone for this person: nothing of it stays open
  if (read.denied && menu) setMenu(false);
  if (!work) return null; // the check of the access stands in front of this page

  const tasks = work.tasks.filter((task) => task.projectId === id);
  const canEdit = !!detail?.canEdit;
  const canMove = tasks.some((task) => taskRights(work, task).edit);
  const percent = detail ? percentDone(detail.summary.total, detail.summary.accepted) : null;

  const actions: TopBarAction[] = [];
  if (detail && aiIsOn(ai.capabilities))
    actions.push({
      icon: icons.askAi,
      label: "Ask AI about this project",
      testID: "project-ask-ai",
      onPress: () => router.push({ pathname: "/ai-chat", params: { company, project: id } }),
    });
  if (canEdit)
    actions.push({
      icon: icons.edit,
      label: "Edit project",
      testID: "project-edit",
      onPress: () => router.push({ pathname: "/project-form", params: { company, id } }),
    });
  if (detail && (canEdit || canMove))
    actions.push({ icon: icons.moreActions, label: "More", testID: "project-more", onPress: () => setMenu(true) });

  async function refresh() {
    const generation = client.generation;
    setRefreshing(true);
    try {
      // The tasks too. With them the project and its milestones are read again
      await w.refresh("tasks");
    } catch (error) {
      if (alive.current && generation === client.generation)
        say(notSentMessage(error, { title: "Project not updated", tryAgain: () => void refresh() }));
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }

  return (
    <PageFrame
      page={PAGE}
      id={id}
      title={detail?.project.name.trim() || "Project"}
      subtitle={!detail ? undefined : percent === null ? "Project" : `Project, ${percent}% done`}
      actions={actions}
      offlineTitle={NEEDS_INTERNET}
      onRefresh={() => void refresh()}
      refreshing={refreshing}
      floating={
        detail && work.me.role !== "viewer" ? (
          <FloatingButton
            main={{
              label: "New task",
              icon: icons.add,
              testID: "project-new-task",
              onPress: () => router.push({ pathname: "/task/new", params: { company, project: id } }),
            }}
          />
        ) : undefined
      }
    >
      {detail ? (
        <>
          <ProjectTop detail={detail} work={work} tasks={tasks} percent={percent} now={now} failed={read} />
          <Milestones page={page} work={work} now={now} onOpen={openMilestone} />
          <ProjectTasks work={work} tasks={tasks} now={now} company={company} />
        </>
      ) : (
        <NoProject read={read} />
      )}
      <Sheet open={menu} title="More" onClose={() => setMenu(false)}>
        {canMove ? (
          <MenuRow
            icon={icons.planDates}
            label="Move dates"
            detail="See what changes before you save"
            testID="project-move-dates"
            onPress={() => {
              setMenu(false);
              router.push({ pathname: "/move-dates", params: { company, project: id } });
            }}
          />
        ) : null}
        {canEdit ? (
          <MenuRow
            icon={icons.emojiSite}
            label="New milestone"
            testID="project-new-milestone"
            onPress={() => {
              setMenu(false);
              router.push({ pathname: "/milestone/[id]", params: { company, id: "new", project: id } });
            }}
          />
        ) : null}
      </Sheet>
    </PageFrame>
  );
}

/** There is no project to show: it loads, it failed, or this person may not see it. */
function NoProject({ read }: { read: ProjectPage["read"] }) {
  const { strip } = useConnection();
  const action = { label: "Try again", icon: icons.retry, onPress: read.retry };
  // Never say whether the project exists
  if (read.denied)
    return (
      <ScreenState
        icon={icons.notAllowed}
        title="This project is not available to you"
        detail="Check the link, or ask the person who sent it."
        action={action}
      />
    );
  if (!read.error) return <Loading label="Loading the project" />;
  if (isOffline(strip) && !strip?.server) return <NeedsInternet title={NEEDS_INTERNET} onRetry={read.retry} />;
  return (
    <ScreenState
      icon={icons.failed}
      title="We could not load the project"
      detail="Check your internet, then try again."
      action={action}
    />
  );
}

type Tasks = WorkData["tasks"];
type ProjectTopProps = {
  detail: DatedDetail;
  work: WorkData;
  tasks: Tasks;
  percent: number | null;
  now: Date;
  failed: { error?: string; retry: () => void };
};

function ProjectTop({ detail, work, tasks, percent, now, failed }: ProjectTopProps) {
  const { project, summary } = detail;
  const today = companyDate(now, zoneOf(work));
  const { startDate, dueDate } = project;
  const start = startDate ? `${startDate > today ? "Starts" : "Started"} ${longDay(startDate, today)}` : "";
  const past = !!dueDate && dueDate < today;
  const late = past && project.status === "active" && percent !== 100;
  const end = !dueDate
    ? "No end date"
    : late
      ? `Past its end date, ${longDay(dueDate, today)}`
      : `${past ? "End date" : "Ends"} ${longDay(dueDate, today)}`;
  const facts = factsOf(detail, work, tasks, today, now);
  const description = project.description?.trim();
  return (
    <View testID="project-delivery" style={styles.card}>
      {failed.error ? (
        <Notice
          kind="red"
          text="The project could not be updated."
          action={{ label: "Try again", spokenLabel: "Load the project again", onPress: failed.retry }}
        />
      ) : null}
      <View style={styles.progress}>
        {percent === null ? (
          <Text style={styles.quiet}>No tasks yet</Text>
        ) : (
          <ProgressBar
            thick
            value={percent}
            max={100}
            spokenLabel={`${summary.accepted} of ${summary.total} tasks accepted`}
          />
        )}
        <View style={styles.dates}>
          {start ? <Text style={styles.quiet}>{start}</Text> : null}
          <Text style={[styles.quiet, late && styles.late]}>{end}</Text>
        </View>
      </View>
      <FactGrid facts={facts} />
      {description ? <Description words={description} /> : null}
    </View>
  );
}

function factsOf({ project, summary }: DatedDetail, work: WorkData, tasks: Tasks, today: string, now: Date): Fact[] {
  const facts: Fact[] = [];
  const status = projectStatus(project.status);
  if (summary.total)
    facts.push({ icon: icons.done, label: "Tasks accepted", value: `${summary.accepted} of ${summary.total}` });
  if (status) facts.push({ icon: icons.projects, label: "Status", value: status.label });
  // Only when every counted task is on the phone. Otherwise the numbers would be wrong
  if (summary.total && tasks.length === summary.total) {
    const late = tasks.filter((task) => !isFinished(task) && isTaskLate(task, today, now.getTime())).length;
    const blocked = tasks.filter((task) => task.status === "blocked").length;
    facts.push({ icon: icons.late, label: "Late tasks", value: late ? String(late) : "None", late: late > 0 });
    facts.push({ icon: icons.blocked, label: "Blocked tasks", value: blocked ? String(blocked) : "None", late: blocked > 0 });
  }
  const owner = work.people.find(({ id }) => id === project.ownerId)?.name;
  const department = work.departments.find(({ id }) => id === project.departmentId)?.name;
  const team = work.people.filter(({ id, active }) => active && project.memberIds?.includes(id)).map(({ name }) => name);
  if (owner) facts.push({ icon: icons.person, label: "Owner", value: owner });
  if (department) facts.push({ icon: icons.place, label: "Department", value: department });
  if (team.length) facts.push({ icon: icons.people, label: "Team", value: team.join(", ") });
  return facts;
}

function Description({ words }: { words: string }) {
  const [all, setAll] = useState(false);
  const long = words.length > LONG || words.split("\n").length > 4;
  return (
    <View style={styles.description}>
      <Text selectable numberOfLines={long && !all ? 4 : undefined} style={styles.words}>
        {words}
      </Text>
      {long ? <TextButton label={all ? "Show less" : "Show more"} onPress={() => setAll(!all)} /> : null}
    </View>
  );
}

// "Open" also for a state of a newer server
const milestoneLook = (state: Milestone["state"]) =>
  state === "accepted"
    ? ({ icon: icons.done, of: "green", word: "Accepted" } as const)
    : state === "in_review"
      ? ({ icon: icons.inProgress, of: "blue", word: "In review" } as const)
      : ({ icon: icons.todo, of: "grey", word: "Open" } as const);

type MilestonesProps = { page: ProjectPage; work: WorkData; now: Date; onOpen: (id: string) => void };

function Milestones({ page, work, now, onOpen }: MilestonesProps) {
  const { milestones: read, milestoneList: list } = page;
  // Without milestones the page has no such part
  if (!read.error && list && !list.length) return null;
  const zone = zoneOf(work);
  const today = companyDate(now, zone);
  return (
    <View testID="project-milestones">
      <SectionTitle title="Milestones" />
      {read.error ? (
        <View style={styles.notice}>
          <Notice
            kind="red"
            text="The milestones could not be loaded."
            action={{ label: "Try again", spokenLabel: "Load the milestones again", onPress: read.retry }}
          />
        </View>
      ) : !list ? (
        <Loading label="Loading the milestones" />
      ) : null}
      {list?.map((one, at) => {
        const look = milestoneLook(one.state);
        const day = one.deadlineMode === "timed" && one.dueAt ? companyDate(new Date(one.dueAt), zone) : one.dueDate;
        const late = one.state !== "accepted" && isTaskLate(one, today, now.getTime());
        const due = day ? `${late ? "Late, " : ""}${longDay(day, today)}` : "No date";
        return (
          <ListRow
            key={one.id}
            testID="project-milestone"
            title={one.title}
            lead={<IconBox icon={look.icon} of={look.of} />}
            second={
              <>
                <Text style={[styles.state, { color: tone[look.of][0] }]}>{look.word}</Text>
                <Meta icon={late ? icons.late : icons.date} late={late}>
                  {due}
                </Meta>
              </>
            }
            spokenLabel={`${one.title}, ${look.word}, ${due}`}
            first={at === 0}
            onPress={() => onOpen(one.id)}
          />
        );
      })}
    </View>
  );
}

type ProjectTasksProps = { work: WorkData; tasks: Tasks; now: Date; company: string };

function ProjectTasks({ work, tasks, now, company }: ProjectTasksProps) {
  // Open tasks first, the next date first
  const sorted = [...tasks].sort(
    (a, b) =>
      Number(isFinished(a)) - Number(isFinished(b)) || (a.dueDate || "9999").localeCompare(b.dueDate || "9999"),
  );
  const { rows, more, showMore } = useRowsInSteps(sorted);
  if (!tasks.length) return null; // the top of the page says it
  const people = new Map(work.people.map(({ id, name }) => [id, name]));
  return (
    <View testID="project-work">
      <SectionTitle title="Tasks" />
      {rows.map((task, at) => {
        const due = dueWords(task, zoneOf(work), now);
        return (
          <TaskRow
            key={task.id}
            id={task.id}
            title={task.title}
            status={task.status}
            due={due.text}
            late={due.late}
            owner={people.get(task.ownerId)}
            first={at === 0}
            onOpen={(id) => router.push({ pathname: "/task/[id]", params: { id, company } })}
          />
        );
      })}
      <LoadMore more={more} load={showMore} testID="project-tasks-more" />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: space.lg,
    gap: space.lg,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  progress: { gap: space.sm },
  dates: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: space.md },
  quiet: { ...text.note, color: color.sub },
  late: { color: tone.red[0] },
  description: { alignItems: "flex-start" },
  words: { ...text.longText, color: color.ink },
  notice: { paddingHorizontal: space.lg, paddingBottom: space.md },
  state: { ...text.metaStrong, flexShrink: 1 },
});
