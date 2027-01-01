// M4-T05.3 to .5 and M4-T06.2: the page of one task: status, facts, checks, what to do, files, details, and one
// button for the next step. Editing, comments and reminders have their own pages (/task/edit and /task/activity).
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { taskPriorityLabel } from "../../taskPresentation";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { FactGrid } from "../../ui/FactGrid";
import { icons } from "../../ui/icons";
import { useMessage } from "../../ui/Message";
import { dayLabel } from "../../ui/MonthGrid";
import { Notice } from "../../ui/Notice";
import { SectionTitle } from "../../ui/SectionTitle";
import { StatusBox } from "../../ui/StatusBox";
import { TextButton } from "../../ui/TextButton";
import { border, color, radius, size, space, stroke, text } from "../../ui/theme";
import { Tick } from "../../ui/Tick";
import { Tile } from "../../ui/Tile";
import { companyDate } from "../../workDates";
import { LocalHelp } from "../ai/localhelp/LocalHelp";
import { keptForms } from "../shell/keepForm";
import type { AppMessage } from "../shell/messages";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkTask } from "../shell/workspaceTypes";
import { ChangeStatusSheet, statusForm } from "./ChangeStatusSheet";
import { LogTimeSheet } from "./LogTimeSheet";
import { TaskDetailRows, type TaskDetailRow } from "./TaskDetailRows";
import {
  commentWords,
  dueFact,
  effortText,
  firstDeadline,
  instantDay,
  missingMessage,
  newestComment,
  readyNote,
  reviewNote,
  refusedReason,
  statusLookOf,
  statusWordOf,
  stillOpen,
} from "./taskDetailWords";
import { changedMessage, failedMessage, lookFirstMessage } from "./taskErrors";
import { TaskFiles } from "./TaskFiles";
import { TaskLinksSheet } from "./TaskLinksSheet";
import { repeat } from "./taskRepeat";
import { isClosed, taskRights } from "./taskRights";
import { TimeEntriesSheet } from "./TimeEntriesSheet";
import type { TaskChange } from "./types";
import { useDiscuss } from "./useDiscuss";
import type { TaskDetail, TickMarks } from "./useTaskDetail";
import { useTaskExtras } from "./useTaskExtras";
import { useTaskFiles } from "./useTaskFiles";

export type TaskDetailScreenProps = {
  task: WorkTask;
  detail: TaskDetail;
  /** Back to the decision. Only when the task waits for this person. */
  onReview?: () => void;
};

type OpenSheet = "status" | "reopen" | "time" | "entries" | "links" | "ai" | null;

export function TaskDetailScreen({ task, detail, onReview }: TaskDetailScreenProps) {
  const w = useWorkspace();
  const say = useMessage();
  const discuss = useDiscuss(task);
  const { sources, aiOffered } = useTaskExtras(w, task.id);
  const [sheet, setSheet] = useState<OpenSheet>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [now] = useState(() => new Date());
  const { company, work } = w;
  const rights = work ? taskRights(work, task) : null;
  const files = useTaskFiles(w, task, { allowed: !!rights?.addFiles, onSent: () => detail.load(true) });
  if (!work || !rights) return null; // the check of the access stands in front of this page

  const zone = work.company.timezone || "Asia/Kolkata";
  const today = companyDate(now, zone);
  const nameOf = (id: string) =>
    [...work.people, ...detail.people].find((person) => person.id === id)?.name;
  const checks = task.checklist ?? [];
  const open = stillOpen(task, work.tasks);
  const form = statusForm(company, task.id);
  const finishWith = task.requiresApproval ? "Submit for review" : "Complete task";
  const closeSheet = () => setSheet(null);
  const close = (which: OpenSheet) => () => setSheet((shown) => (shown === which ? null : shown));

  const go = (pathname: "/task/edit" | "/task/activity") =>
    router.push({ pathname, params: { id: task.id, company } });
  const openTasks = () => router.dismissTo({ pathname: "/(tabs)/work", params: { company } });

  function lookFirst() {
    say(lookFirstMessage);
    router.dismissTo({ pathname: "/task/[id]", params: { id: task.id, company } });
  }

  /** One change of the status with its message. The person can try again from the red card. */
  function save(
    change: TaskChange,
    done: AppMessage,
    { failed, refused, after, ownOnly }: {
      failed: string;
      refused?: (error: unknown) => AppMessage | null;
      after?: () => void;
      ownOnly?: boolean;
    },
  ) {
    void detail.act(task, change, {
      away: lookFirst,
      ownOnly,
      landed: (fresh) =>
        fresh.status === change.status &&
        (change.blockerReason === undefined || fresh.blockerReason?.trim() === change.blockerReason),
      committed: () => {
        closeSheet();
        say(done);
        after?.();
      },
      changed: () => {
        closeSheet();
        say(changedMessage);
      },
      failed: (error, committed) => {
        if (committed) return; // it is saved, and the page reads itself again
        closeSheet();
        say(refused?.(error) ?? failedMessage(error, failed, () => save(change, done, { failed, refused, after, ownOnly })));
      },
    });
  }

  const saveStatus = (status: string, reason: string) =>
    save(
      status === "blocked" ? { status, blockerReason: reason } : { status },
      {
        kind: "done",
        title: "Status saved",
        detail: status === "blocked" ? "This task is now Blocked." : "Everyone can see it now.",
      },
      { failed: "Status not saved", after: () => keptForms.drop(form) },
    );

  function finish() {
    const missing = missingMessage(open, task);
    if (missing) {
      say(missing);
      return;
    }
    const refused = (error: unknown) => refusedReason(error, task.requiresApproval);
    if (task.requiresApproval)
      save(
        { status: "in_review" },
        { kind: "done", title: "Sent for review", detail: "You will get the answer in your Inbox." },
        { failed: "Not sent for review", refused, after: openTasks },
      );
    else
      save(
        { status: "done" },
        { kind: "done", title: "Task completed", detail: "Everyone can see it now." },
        { failed: "Task not completed", refused },
      );
  }

  function tick(marks: TickMarks) {
    detail.tick(marks, {
      away: lookFirst,
      changed: () => say(changedMessage),
      failed: (error, back) => say(failedMessage(error, "Not saved", () => tick(back))),
    });
  }

  async function refresh() {
    setRefreshing(true);
    await detail.load();
    setRefreshing(false);
  }

  const due = dueFact(task, zone, now);
  const facts = [
    { icon: due.late ? icons.late : icons.date, ...due },
    { icon: icons.person, label: "Owner", value: nameOf(task.ownerId) ?? "Nobody" },
    { icon: icons.priority, label: "Priority", value: taskPriorityLabel(task.priority) ?? "Not set" },
    checks.length
      ? { icon: icons.checklist, label: "Checklist", value: `${checks.length - open.checks} of ${checks.length} done` }
      : { icon: icons.checklist, label: "Progress", value: `${Math.round(task.progress ?? 0)}%` },
  ];

  const comment = newestComment(task);
  const count = task.comments?.length ?? 0;
  const parent = work.tasks.find(({ id }) => id === task.parentId);
  const project = work.projects?.find(({ id }) => id === task.projectId);
  const helpers = (task.collaborators ?? []).flatMap((id) => nameOf(id) ?? []);
  const needed = task.dependencies?.length ?? 0;
  const first = firstDeadline(task, zone, now);
  const rows: (TaskDetailRow | null)[] = [
    {
      icon: icons.place,
      label: "Department",
      value: work.departments.find(({ id }) => id === task.departmentId)?.name ?? "None",
    },
    {
      icon: icons.projects,
      label: "Project",
      value: project?.name ?? "None",
      action: project && {
        label: "Open",
        spokenLabel: `Open project ${project.name}`,
        onPress: () => router.push({ pathname: "/project/[id]", params: { id: project.id, company } }),
      },
    },
    { icon: icons.reviewer, label: "Reviewer", value: (task.reviewerId && nameOf(task.reviewerId)) || "None" },
    {
      icon: icons.security,
      label: "Independent approval",
      value: task.requiresApproval ? "Needed before it is completed" : "Not needed",
    },
    { icon: icons.people, label: "Collaborators", value: helpers.join(", ") || "None" },
    { icon: icons.startDate, label: "Start date", value: task.startDate ? dayLabel(task.startDate) : "None" },
    {
      icon: icons.effort,
      label: "Estimated effort",
      value: effortText(task.estimatedHours, task.actualHours, task.estimateProvided) || "No estimate",
      action: {
        label: "Time",
        spokenLabel: "Show the logged time",
        testID: "task-time-entries",
        onPress: () => setSheet("entries"),
      },
    },
    {
      icon: icons.repeat,
      label: "Repeat this task",
      value: repeat.find(({ id }) => id === (task.recurrence || "none"))?.label ?? "Does not repeat",
    },
    {
      icon: icons.parentTask,
      label: "Parent task",
      value: parent?.title ?? (task.parentId ? "A task that you cannot see" : "None"),
      action: parent && {
        label: "Open",
        spokenLabel: `Open parent task ${parent.title}`,
        onPress: () => router.push({ pathname: "/task/[id]", params: { id: parent.id, company } }),
      },
    },
    {
      icon: icons.guestLink,
      label: "Depends on",
      value: needed ? (needed === 1 ? "Needs 1 other task" : `Needs ${needed} other tasks`) : "None",
      action: {
        label: "Links",
        spokenLabel: "Show linked tasks",
        testID: "task-links",
        onPress: () => setSheet("links"),
      },
    },
    { icon: icons.tag, label: "Tags", value: task.tags?.join(", ") || "None" },
    first ? { icon: icons.dateSet, label: "First deadline", value: first } : null,
    first && task.deadlineChangeReason
      ? { icon: icons.info, label: "Why the deadline moved", value: task.deadlineChangeReason }
      : null,
    task.createdBy && task.createdAt
      ? {
          icon: icons.edit,
          label: "Created by",
          value: [nameOf(task.createdBy), instantDay(task.createdAt, zone, now)].filter(Boolean).join(", "),
        }
      : null,
    task.status === "done" && task.completedAt
      ? { icon: icons.done, label: "Finished", value: instantDay(task.completedAt, zone, now) }
      : null,
    ...sources.map(({ conversationId = "", conversationTitle, messageId }, at) => ({
      icon: icons.chat,
      label: at ? `From chat ${at + 1}` : "From chat",
      value: conversationTitle || "Direct chat",
      action: {
        label: "Open",
        spokenLabel: `Open chat ${conversationTitle || ""}`.trim(),
        testID: "task-from-chat",
        onPress: () =>
          router.push({
            pathname: "/chat/[id]",
            params: { id: conversationId, company, ...(messageId ? { messageId } : {}) },
          }),
      },
    })),
    {
      icon: icons.history,
      label: "Comments and history",
      value: comment ? `${count === 1 ? "1 comment" : `${count} comments`}. ${commentWords(comment.body)}` : "No comments yet",
      action: {
        label: "Open",
        spokenLabel: "Open comments and history",
        testID: "task-activity",
        onPress: () => go("/task/activity"),
      },
    },
    aiOffered
      ? {
          icon: icons.askAi,
          label: "AI help with this task",
          value: "Summary and answers",
          action: {
            label: "Ask",
            spokenLabel: "Ask AI about this task",
            testID: "task-ai",
            onPress: () => setSheet("ai"),
          },
        }
      : null,
  ];

  const reviewer = nameOf(task.reviewerId) ?? "the reviewer";
  const takeBack = (
    <Button
      kind="line"
      label="Take back"
      icon={icons.undo}
      busy={detail.busy}
      testID="task-take-back"
      onPress={() =>
        save(
          { status: "in_progress" },
          { kind: "done", title: "Taken back", detail: "This task is in progress again." },
          // The reviewer can have sent it back a moment before: then the reason must be read
          { failed: "Not taken back", ownOnly: true },
        )
      }
    />
  );
  const strip = onReview ? (
    <ActionStrip aboveTabs note={reviewNote(task, work.me.id, nameOf)} noteIcon={icons.info}>
      {rights.takeBack ? takeBack : null}
      <Button kind="primary" label="Review" icon={icons.review} testID="task-review" onPress={onReview} />
    </ActionStrip>
  ) : rights.takeBack ? (
    <ActionStrip aboveTabs note={`Waiting for ${reviewer}`} noteIcon={icons.info}>
      {takeBack}
    </ActionStrip>
  ) : rights.submit || rights.complete ? (
    <ActionStrip aboveTabs note={readyNote(open, task.requiresApproval)} noteIcon={icons.info}>
      <Button
        kind="primary"
        label={finishWith}
        icon={task.requiresApproval ? icons.send : icons.check}
        busy={detail.busy}
        busyLabel={task.requiresApproval ? "Sending…" : "Saving…"}
        testID="task-finish"
        onPress={finish}
      />
    </ActionStrip>
  ) : rights.reopen ? (
    <ActionStrip aboveTabs>
      <Button
        kind="line"
        label="Open again"
        icon={icons.undo}
        testID="task-reopen"
        onPress={() => setSheet("reopen")}
      />
    </ActionStrip>
  ) : undefined;

  return (
    <PageFrame
      page="/task/[id]"
      id={task.id}
      title={task.title}
      subtitle={task.code ? `Task, ${task.code}` : "Task"}
      actions={[
        ...discuss,
        ...(rights.edit
          ? [{ icon: icons.edit, label: "Edit", testID: "task-edit", onPress: () => go("/task/edit") }]
          : []),
      ]}
      onRefresh={() => void refresh()}
      refreshing={refreshing}
      strip={strip}
    >
      <View testID="task-overview" style={styles.top}>
        <View style={styles.status}>
          <StatusBox of={statusLookOf(task.status)} />
          <View accessible accessibilityLabel={`Status: ${statusWordOf(task.status)}`} style={styles.statusWords}>
            <Text style={styles.small}>Status</Text>
            <Text style={styles.word}>{statusWordOf(task.status)}</Text>
          </View>
          {rights.edit && task.status !== "in_review" ? (
            <TextButton
              label="Change"
              spokenLabel={`Status: ${statusWordOf(task.status)}. Change`}
              testID="task-status-change"
              onPress={() => setSheet("status")}
              style={styles.change}
            />
          ) : null}
        </View>
        <FactGrid facts={facts} />
      </View>

      {rights.viewer ? (
        <View style={styles.notice}>
          <Notice text="You can look at this task, but not change it." />
        </View>
      ) : null}

      {rights.addFiles || rights.logTime ? (
        <View style={styles.tiles}>
          {rights.addFiles ? (
            <Tile
              kind="action"
              label="Add photo"
              icon={icons.photo}
              style={styles.tile}
              testID="task-add-photo"
              onPress={() => void files.add("camera")}
            />
          ) : null}
          {rights.logTime ? (
            <Tile
              kind="action"
              label="Log time"
              icon={icons.effort}
              style={styles.tile}
              testID="task-log-time"
              onPress={() => setSheet("time")}
            />
          ) : null}
          {rights.addFiles ? (
            <Tile
              kind="action"
              label="Add file"
              icon={icons.attach}
              style={styles.tile}
              testID="task-add-file"
              onPress={() => void files.add("files")}
            />
          ) : null}
        </View>
      ) : null}

      {checks.length ? (
        <>
          <SectionTitle title="Checklist" />
          <View style={styles.lined}>
            {checks.map((item) =>
              rights.edit ? (
                <Tick key={item.id} label={item.text} on={item.done} onChange={(on) => tick({ [item.id]: on })} />
              ) : (
                <View
                  key={item.id}
                  accessible
                  accessibilityLabel={`${item.text}, ${item.done ? "done" : "not done"}`}
                  style={styles.check}
                >
                  {item.done ? (
                    <icons.done size={size.icon} color={color.ink} strokeWidth={stroke.icon} />
                  ) : (
                    <icons.todo size={size.icon} color={color.sub} strokeWidth={stroke.icon} />
                  )}
                  <Text style={styles.checkWords}>{item.text}</Text>
                </View>
              ),
            )}
          </View>
          {!rights.edit && !isClosed(task.status) && nameOf(task.ownerId) ? (
            <Text style={styles.under}>{`${nameOf(task.ownerId)} ticks these.`}</Text>
          ) : null}
        </>
      ) : null}

      {task.status === "blocked" && task.blockerReason?.trim() ? (
        <>
          <SectionTitle title="What is blocking it" />
          <Text selectable style={styles.long}>
            {task.blockerReason.trim()}
          </Text>
        </>
      ) : null}
      {task.description.trim() ? (
        <>
          <SectionTitle title="What to do" />
          <Text selectable style={styles.long}>
            {task.description.trim()}
          </Text>
        </>
      ) : null}

      <TaskFiles
        title="Files"
        files={task.attachments}
        nameOf={nameOf}
        zone={zone}
        now={now}
        upload={files}
        onOpen={(file) =>
          router.push({ pathname: "/task/proof", params: { id: task.id, company, file: file.id } })
        }
      />

      <SectionTitle title="Details" />
      <TaskDetailRows rows={rows.filter((row): row is TaskDetailRow => row !== null)} />

      <ChangeStatusSheet
        open={sheet === "status"}
        form={form}
        status={task.status}
        reason={task.blockerReason}
        finishWith={finishWith}
        busy={detail.busy}
        onSave={({ status, reason }) => saveStatus(status, reason)}
        onClose={() => {
          keptForms.drop(form); // closed by hand: the next time starts with the status of the task
          close("status")();
        }}
      />
      <ConfirmSheet
        open={sheet === "reopen"}
        title="Open this task again?"
        detail="It goes back to In progress."
        confirmLabel="Open again"
        confirmIcon={icons.undo}
        busy={detail.busy}
        onClose={close("reopen")}
        onConfirm={() =>
          save(
            { status: "in_progress" },
            { kind: "done", title: "Task is open again", detail: "It is in progress." },
            { failed: "Not opened again" },
          )
        }
      />
      <LogTimeSheet
        open={sheet === "time"}
        w={w}
        task={task}
        onSaved={() => detail.load(true)}
        onClose={close("time")}
      />
      <TimeEntriesSheet
        open={sheet === "entries"}
        entries={task.timeEntries ?? []}
        nameOf={nameOf}
        today={today}
        onLogTime={rights.logTime ? () => setSheet("time") : undefined}
        onClose={close("entries")}
      />
      <TaskLinksSheet
        open={sheet === "links"}
        company={company}
        task={task}
        tasks={work.tasks}
        nameOf={nameOf}
        zone={zone}
        now={now}
        onClose={close("links")}
      />
      {sheet === "ai" ? (
        <LocalHelp
          onClose={closeSheet}
          choices={[
            {
              label: "Selected task fields",
              source: { kind: "task_fields", id: task.id, expectedVersion: task.version, selectedFieldSet: "narrative" },
            },
            ...(task.comments ?? []).map((one) => ({
              label: `Task comment: ${one.body.slice(0, 80)}`,
              source: {
                kind: "task_comment" as const,
                id: one.id,
                parentId: task.id,
                selectedFieldSet: "body",
              },
            })),
          ]}
        />
      ) : null}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  top: {
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    gap: space.sm,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  status: {
    minHeight: size.menuRow,
    paddingVertical: space.sm,
    paddingLeft: space.sm,
    paddingRight: space.wide,
    borderWidth: border.control,
    borderColor: color.control,
    borderRadius: radius.field,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.md,
  },
  statusWords: { flexGrow: 1, flexShrink: 1, flexBasis: 130, minWidth: 0 }, // with large text Change goes under it
  change: { marginLeft: "auto" },
  small: { ...text.meta, color: color.sub },
  word: { ...text.cardTitle, color: color.ink },
  notice: { paddingTop: space.wide, paddingHorizontal: space.lg },
  tiles: { paddingTop: space.wide, paddingHorizontal: space.lg, flexDirection: "row", flexWrap: "wrap", gap: space.near },
  tile: { flexGrow: 1, flexBasis: 90 }, // three in a line; with large text the last one goes under
  lined: { borderTopWidth: border.line, borderTopColor: color.line },
  check: {
    minHeight: size.tickRow,
    paddingHorizontal: space.lg,
    paddingVertical: size.tickRowSpace,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
    backgroundColor: color.card,
    flexDirection: "row",
    alignItems: "center",
    gap: space.wide,
  },
  checkWords: { ...text.body, color: color.ink, flex: 1, minWidth: 0 },
  under: { ...text.note, color: color.sub, paddingTop: space.sm, paddingHorizontal: space.lg },
  long: { ...text.longText, color: color.ink, paddingHorizontal: space.lg, paddingBottom: space.xl },
});
