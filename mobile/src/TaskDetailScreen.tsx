import {
  Surface,
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  RecordCard,
  StatusBadge,
  FilterBar,
  mobileUI,
} from "./MobileUI";
import IntelligenceLauncher from "./IntelligenceLauncher";
import {
  NativeImpact,
  NativeSchedule,
  NativeTemplates,
} from "./ExecutionControls";
import { readNativeDetail } from "./readScopes";
import CaptureControl from "./CaptureControl";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { StyleSheet } from "react-native";
import { Box, Checkbox, ProgressBar, Text, TextInput } from "./GluestackUI";
import { router } from "expo-router";
import { Page, useWorkspace, type WorkTask } from "./Workspace";
import { Action, Sheet, ui } from "./ConnectUI";
import NativeMedia from "./Media";
import TaskCollaboration from "./TaskCollaborationPanel";
import { useFeedback } from "./feedback";
import { canAdmin, canEditTask } from "./taskCollaboration";
import { canEditTaskDefinition } from "../../shared/taskDefinition";
import { client } from "./client";
import { useRamInput } from "./ramInput";
import { copy as copyStyle } from "./copy";
import { colors, metrics, space, typeScale } from "./mobileTheme";
import { formatWorkDate, taskDueLabel } from "./workDates";
import { taskPriorityLabel, taskStatus } from "./taskPresentation";
import { taskSections, type TaskSection } from "../../shared/workspaceNavigation";
import { TaskAuditTrail, TaskFacts, type TaskPerson } from "./TaskFacts";
type TaskChange = Partial<
  Pick<
    WorkTask,
    | "title"
    | "description"
    | "checklist"
    | "status"
    | "priority"
    | "progress"
    | "estimatedHours"
    | "blockerReason"
  >
>;
type Draft = {
  version: number;
  title?: string;
  description?: string;
  checks?: Record<string, boolean>;
  status?: string;
  priority?: string;
  progress?: string;
  effort?: string;
  blockerReason?: string;
};
const taskStatuses = [
  "backlog",
  "todo",
  "in_progress",
  "blocked",
  "in_review",
  "done",
  "cancelled",
];
const priorities = ["Critical", "High", "Medium", "Low"].map((label) => ({
  value: label.toLowerCase(),
  label,
}));
type TaskDetailResponse = { task: WorkTask; people?: TaskPerson[] };

export default function TaskDetailScreen({ id }: { id: string }) {
  const w = useWorkspace();
  const feedback = useFeedback();
  const [task, setTask] = useState<WorkTask | null>(null);
  const [evidencePeople, setEvidencePeople] = useState<TaskPerson[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showTools, setShowTools] = useState(false);
  const [showFacts, setShowFacts] = useState(false);
  const [section, setSection] = useState<TaskSection>("details");
  const [showProgress, setShowProgress] = useState(false);
  const [busyOwner, setBusyOwner] = useState<object | null>(null);
  const [execution, setExecution] = useState<
    "templates" | "impact" | "schedule" | ""
  >("");
  const [reason, setReason, retireReason] = useRamInput(
    "$task:" + id,
    "reason",
    "",
  );
  const [draft, setDraft, retireDraft] = useRamInput<Draft | null>(
    "$task:" + id,
    "details",
    null,
  );
  const pending = useRef<object | null>(null);
  const completionOwner = useRef<object | null>(null);
  const alive = useRef(true);
  const requestRevision = useRef(0);
  const editable = !!w.work && !!task && canEditTask(w.work, task);
  const definitionEditable = canEditTaskDefinition(w.work?.me.id, task ?? undefined);
  const open = task?.status !== "done" && task?.status !== "cancelled";
  const canReview =
    !!w.work &&
    !!task &&
    w.work.me.role !== "viewer" &&
    task.status === "in_review" &&
    task.ownerId !== w.work.me.id &&
    (task.reviewerId === w.work.me.id || canAdmin(w.work));
  const staleDraft = !!draft && draft.version !== task?.version;
  const draftError = [
    draft?.progress !== undefined &&
    (!draft.progress.trim() ||
      !Number.isFinite(Number(draft.progress)) ||
      Number(draft.progress) < 0 ||
      Number(draft.progress) > 100)
      ? "Enter a progress estimate from 0 to 100%."
      : "",
    draft?.effort !== undefined &&
    (!draft.effort.trim() ||
      !Number.isFinite(Number(draft.effort)) ||
      Number(draft.effort) < 0 ||
      Number(draft.effort) > 100000)
      ? "Enter estimated hours from 0 to 100,000."
      : "",
    (draft?.status ?? task?.status) === "blocked" &&
    !(draft?.blockerReason ?? task?.blockerReason)?.trim()
      ? "Describe what is blocking the task."
      : "",
  ].find(Boolean);
  const zone = w.work?.company.timezone ?? "Asia/Kolkata";
  const status = taskStatus(task?.status ?? "");
  const priority = taskPriorityLabel(task?.priority);
  const progress = task?.progress;
  const ownerName = w.work?.people.find(
    (person) => person.id === task?.ownerId,
  )?.name;
  const deadline = task ? taskDueLabel(task, zone) : "";
  const originalDeadline =
    task && (task.originalDueAt || task.originalDueDate)
      ? taskDueLabel(
          {
            deadlineMode:
              task.originalDeadlineMode ??
              (task.originalDueAt ? "timed" : "date"),
            dueAt: task.originalDueAt,
            dueDate: task.originalDueDate,
            dueTimezone: task.originalDueTimezone,
          },
          zone,
        )
      : "";
  const completionIdentity = useMemo(
    () => ({
      id,
      company: w.company,
      actor: w.session?.user.id,
      readBasis: w.work?.readBasis,
      policyEpoch: w.policyEpoch,
      foreground: w.foreground,
    }),
    [
      id,
      w.company,
      w.session?.user.id,
      w.work?.readBasis,
      w.policyEpoch,
      w.foreground,
    ],
  );
  const busy = busyOwner === completionIdentity;
  const setBusy = (value: boolean) =>
    setBusyOwner(value ? completionIdentity : null);
  useLayoutEffect(() => {
    completionOwner.current = completionIdentity;
    pending.current = null;
    return () => {
      if (completionOwner.current === completionIdentity)
        completionOwner.current = null;
    };
  }, [completionIdentity]);

  async function load(background = false) {
    if (!w.foreground || !w.work) return;
    if (background && pending.current) return;
    const revision = ++requestRevision.current;
    if (!background) setLoading(true);
    try {
      const v = await readNativeDetail<TaskDetailResponse>(
        (path) => client.request(path),
        `/companies/${w.company}/tasks/${id}`,
        "task",
      );
      if (alive.current && revision === requestRevision.current) {
        setTask(v.task);
        setEvidencePeople(v.people ?? []);
        setError("");
      }
    } catch (e) {
      if (alive.current && revision === requestRevision.current) {
        setTask(null);
        setEvidencePeople([]);
        setError((e as Error).message);
      }
    } finally {
      if (alive.current && revision === requestRevision.current)
        setLoading(false);
    }
  }
  const reload = useEffectEvent(load);
  useEffect(() => {
    alive.current = true;
    const invalidate = () => {
      requestRevision.current++;
    };
    void Promise.resolve().then(() => reload());
    const timer = setInterval(() => void reload(true), 15000);
    return () => {
      alive.current = false;
      invalidate();
      clearInterval(timer);
    };
  }, [id, w.company, w.foreground, w.work?.readBasis, w.recordEpoch]);
  function edit(current: WorkTask, change: Omit<Draft, "version">) {
    setDraft((old) => ({ version: current.version, ...old, ...change }));
  }
  function authoredChange(current: WorkTask): TaskChange {
    if (!draft) return {};
    return {
      ...(definitionEditable && draft.title !== undefined ? { title: draft.title.trim() } : {}),
      ...(definitionEditable && draft.description !== undefined
        ? { description: draft.description }
        : {}),
      ...(draft.status !== undefined ? { status: draft.status } : {}),
      ...(draft.priority !== undefined ? { priority: draft.priority } : {}),
      ...(draft.progress !== undefined
        ? { progress: Number(draft.progress) }
        : {}),
      ...(draft.effort !== undefined
        ? { estimatedHours: Number(draft.effort) }
        : {}),
      ...(draft.blockerReason !== undefined
        ? { blockerReason: draft.blockerReason }
        : {}),
      ...(draft.checks
        ? {
            checklist: (current.checklist ?? []).map((item) => ({
              ...item,
              done: draft.checks?.[item.id] ?? item.done,
            })),
          }
        : {}),
    };
  }
  function actOnTask(
    current: WorkTask,
    change:
      TaskChange | { decision: "approve" | "request_changes"; comment: string },
  ) {
    const review = "decision" in change;
    if (pending.current || (review ? !canReview : !editable || staleDraft))
      return;
    const attempt = {};
    const owner = completionOwner.current;
    const generation = client.generation;
    const currentAttempt = () =>
      owner !== null &&
      completionOwner.current === owner &&
      client.generation === generation;
    pending.current = attempt;
    setBusy(true);
    setError("");
    let committed = false;
    void (async () => {
      const fresh = await client.request<TaskDetailResponse>(
        `/companies/${w.company}/tasks/${id}`,
      );
      if (!currentAttempt()) return;
      if (fresh.task.version !== current.version) {
        await w.refresh("tasks");
        if (currentAttempt()) await load();
        if (currentAttempt()) {
          const message = "Task changed or access changed. Review current details before trying again.";
          setError(message);
          feedback(message, "warning");
        }
        return;
      }
      if (review)
        await client.request(
          `/companies/${w.company}/tasks/${id}/review`,
          "POST",
          { version: current.version, ...change },
        );
      else
        await client.request(`/companies/${w.company}/tasks/${id}`, "PATCH", {
          version: current.version,
          ...change,
        });
      if (!currentAttempt()) return;
      committed = true;
      if (review) retireReason(reason);
      else if (draft) retireDraft(draft);
      await w.refresh("tasks");
      if (currentAttempt()) {
        feedback(review
          ? change.decision === "approve" ? "Work accepted." : "Changes requested."
          : "Task saved.");
        await load();
      }
    })()
      .catch((e) => {
        if (currentAttempt()) {
          setError(e.message);
          if (committed) feedback("Task saved. Refresh to see the latest details.", "warning");
          else feedback(e.message, "error");
        }
      })
      .finally(() => {
        if (pending.current === attempt) {
          pending.current = null;
          if (currentAttempt()) setBusy(false);
        }
      });
  }
  return (
    <Page safeBottom showsHorizontalScrollIndicator={false} showsVerticalScrollIndicator={false}>
      {loading ? (
        <Text accessibilityRole="progressbar" style={ui.subtitle}>
          Checking current task access…
        </Text>
      ) : !task ? (
        <Surface>
          <SectionHeading title="Task unavailable" />
          {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
          <Action title="Check task access again" onPress={() => void load()} />
        </Surface>
      ) : (
        <Box style={taskDetailStyles.sections}>
          <ScreenHeading title={task.title} eyebrow={task.code} />
          <Box style={[mobileUI.surface, taskDetailStyles.summary]} testID="task-overview">
            <Box style={taskDetailStyles.summaryBadges}>
              <StatusBadge label={status.label} tone={status.tone} />
              {!!priority && (
                <StatusBadge label={`${priority} priority`} tone={task.priority === "critical" ? "error" : task.priority === "high" ? "accent" : "neutral"} />
              )}
            </Box>
            <Box style={taskDetailStyles.summaryFacts}>
              <Box
                accessible
                accessibilityLabel={`Deadline, ${deadline}`}
                style={taskDetailStyles.summaryFact}
              >
                <Text style={mobileUI.filterLabel}>Deadline</Text>
                <Text style={mobileUI.recordTitle}>{deadline}</Text>
              </Box>
              {!!ownerName && (
                <Box
                  accessible
                  accessibilityLabel={`Owner, ${ownerName}`}
                  style={taskDetailStyles.summaryFact}
                >
                  <Text style={mobileUI.filterLabel}>Owner</Text>
                  <Text style={mobileUI.recordTitle}>{ownerName}</Text>
                </Box>
              )}
            </Box>
            {!!originalDeadline && originalDeadline !== deadline && (
              <Text style={ui.subtitle}>
                Original deadline {originalDeadline}
              </Text>
            )}
            {progress !== undefined && progress >= 0 && progress <= 100 && (
              <Box style={taskDetailStyles.progress} accessible accessibilityLabel={`Progress estimate, ${progress} percent`}>
                <Box style={taskDetailStyles.progressHeading}>
                  <Text style={mobileUI.filterLabel}>Progress estimate</Text>
                  <Text style={mobileUI.recordTitle}>{progress}%</Text>
                </Box>
                <ProgressBar value={progress} label="Task progress"
                  style={taskDetailStyles.progressTrack} fillStyle={taskDetailStyles.progressFill} />
              </Box>
            )}
            {!!task.description && (
              <Text style={ui.body}>{task.description}</Text>
            )}
            {canReview && (
              <Text style={ui.subtitle}>
                This task is ready for your review.
              </Text>
            )}
          </Box>
          {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
          <FilterBar<TaskSection>
            label="Task sections"
            tabs
            value={section}
            options={taskSections.map((item) => ({
              ...item,
              label: item.value === "activity" && task.comments?.length
                ? `${item.label} · ${task.comments.length}`
                : item.label,
            }))}
            onChange={setSection}
          />
          {section === "details" && (
            <>
              {w.work && (
                <>
                  <Action
                    title={
                      showFacts ? "Hide task information" : "Show task information"
                    }
                    accessibilityLabel="Task information"
                    expanded={showFacts}
                    onPress={() => setShowFacts((value) => !value)}
                  />
                  {showFacts && <TaskFacts task={task} work={w.work} />}
                </>
              )}
              {editable && open && (
                <Surface>
                  <SectionHeading title="Task details" />
                  {!definitionEditable && (
                    <Text style={mobileUI.secondary}>
                      The title, outcome and start date are read-only for the assignee.
                    </Text>
                  )}
                  <Text style={copyStyle.text}>Task title</Text>
                  <TextInput
                    style={ui.input}
                    accessibilityLabel="Task title"
                    value={definitionEditable ? draft?.title ?? task.title : task.title}
                    onChangeText={(title) => edit(task, { title })}
                    editable={definitionEditable && !busy && !staleDraft}
                    maxLength={240}
                  />
                  <Text style={copyStyle.text}>Outcome and context</Text>
                  <TextInput
                    style={ui.input}
                    accessibilityLabel="Outcome and context"
                    value={definitionEditable ? draft?.description ?? task.description : task.description}
                    onChangeText={(description) => edit(task, { description })}
                    editable={definitionEditable && !busy && !staleDraft}
                    multiline
                    textAlignVertical="top"
                  />
                  <Action
                    title={
                      showProgress
                        ? "Hide progress and priority"
                        : "Edit progress and priority"
                    }
                    expanded={showProgress}
                    onPress={() => setShowProgress((value) => !value)}
                  />
                  {showProgress && (
                    <>
                      <FilterBar
                        label="Status"
                        value={draft?.status ?? task.status}
                        disabled={busy || staleDraft}
                        options={taskStatuses
                          .filter(
                            (value) => value !== "done" || !task.requiresApproval,
                          )
                          .map((value) => ({
                            value,
                            label: taskStatus(value).label,
                          }))}
                        onChange={(status) => edit(task, { status })}
                      />
                      <FilterBar
                        label="Priority"
                        value={draft?.priority ?? task.priority ?? "medium"}
                        options={priorities}
                        disabled={busy || staleDraft}
                        onChange={(priority) => edit(task, { priority })}
                      />
                      <Text style={mobileUI.filterLabel}>
                        Progress estimate (%)
                      </Text>
                      <TextInput
                        style={ui.input}
                        accessibilityLabel="Progress estimate"
                        keyboardType="decimal-pad"
                        value={draft?.progress ?? String(task.progress ?? 0)}
                        editable={!busy && !staleDraft}
                        onChangeText={(progress) => edit(task, { progress })}
                      />
                      <Text style={mobileUI.filterLabel}>
                        Estimated effort (hours)
                      </Text>
                      <TextInput
                        style={ui.input}
                        accessibilityLabel="Estimated effort"
                        keyboardType="decimal-pad"
                        value={draft?.effort ?? String(task.estimatedHours ?? 0)}
                        editable={!busy && !staleDraft}
                        onChangeText={(effort) => edit(task, { effort })}
                      />
                      <Text style={mobileUI.filterLabel}>Blocker reason</Text>
                      <TextInput
                        style={ui.input}
                        accessibilityLabel="Blocker reason"
                        multiline
                        value={draft?.blockerReason ?? task.blockerReason ?? ""}
                        editable={!busy && !staleDraft}
                        maxLength={4000}
                        onChangeText={(blockerReason) =>
                          edit(task, { blockerReason })
                        }
                      />
                    </>
                  )}
                </Surface>
              )}
              {!!task.checklist?.length && (
                <Surface>
                  <SectionHeading title="Acceptance checklist" />
                  {task.checklist.map((item) => {
                    const checked = draft?.checks?.[item.id] ?? item.done;
                    const disabled = !editable || !open || busy || staleDraft;
                    return (
                      <Checkbox
                        key={item.id}
                        value={item.id}
                        aria-label={item.text}
                        accessibilityLabel={item.text}
                        accessibilityState={{ checked, disabled }}
                        isChecked={checked}
                        isDisabled={disabled}
                        onChange={(next) =>
                          edit(task, {
                            checks: { ...draft?.checks, [item.id]: next },
                          })
                        }
                        style={({ pressed }) => [
                          taskDetailStyles.checkRow,
                          pressed && mobileUI.pressed,
                        ]}
                      >
                        <Text accessible={false} style={taskDetailStyles.check}>
                          {checked ? "☑" : "☐"}
                        </Text>
                        <Checkbox.Label style={[copyStyle.text, taskDetailStyles.checkLabel]}>
                          {item.text}
                        </Checkbox.Label>
                      </Checkbox>
                    );
                  })}
                </Surface>
              )}
              {editable && open && draft && (
                <Surface>
                  {!!draftError && (
                    <StatusNotice tone="error">{draftError}</StatusNotice>
                  )}
                  {staleDraft && (
                    <StatusNotice tone="error">
                      This task changed. Discard your draft and review the current
                      task.
                    </StatusNotice>
                  )}
                  <Action
                    title="Save changes"
                    primary
                    disabled={
                      busy ||
                      staleDraft ||
                      !!draftError ||
                      !(definitionEditable ? draft.title ?? task.title : task.title).trim()
                    }
                    onPress={() => actOnTask(task, authoredChange(task))}
                  />
                  <Action
                    title="Discard draft"
                    disabled={busy}
                    onPress={() => retireDraft()}
                  />
                </Surface>
              )}
              {!!execution && (
                <Sheet
                  keyboard
                  title={
                    execution === "templates"
                      ? "Reusable checklist"
                      : execution === "impact"
                        ? "Dependency impact"
                        : "Reviewed schedule"
                  }
                  onClose={() => setExecution("")}
                >
                  {execution === "templates" && (
                    <NativeTemplates
                      task={task}
                      onDone={() => {
                        setExecution("");
                        void load();
                      }}
                    />
                  )}
                  {execution === "impact" && <NativeImpact id={task.id} />}
                  {execution === "schedule" && (
                    <NativeSchedule
                      tasks={[task]}
                      onDone={() => {
                        setExecution("");
                        void load();
                      }}
                    />
                  )}
                </Sheet>
              )}
              {editable && open && (
                <Box style={copyStyle.stack}>
                  <Action
                    title="Mark in progress"
                    disabled={
                      busy ||
                      !!draft ||
                      task.status === "in_progress" ||
                      task.status === "in_review"
                    }
                    onPress={() => actOnTask(task, { status: "in_progress" })}
                  />
                  <Action
                    title={
                      task.requiresApproval ? "Submit for review" : "Complete task"
                    }
                    primary
                    disabled={
                      busy ||
                      staleDraft ||
                      task.status === "in_review" ||
                      !(draft?.title ?? task.title).trim()
                    }
                    onPress={() =>
                      actOnTask(task, {
                        ...authoredChange(task),
                        status: task.requiresApproval ? "in_review" : "done",
                      })
                    }
                  />
                </Box>
              )}
              {canReview && (
                <Surface>
                  <SectionHeading title="Your review is needed" />
                  <Text style={copyStyle.text}>Review feedback</Text>
                  <TextInput
                    placeholderTextColor={colors.secondary}
                    accessibilityLabel="Review feedback"
                    placeholder="Describe the outcome or the changes needed"
                    value={reason}
                    onChangeText={setReason}
                    editable={!busy}
                    maxLength={10000}
                    multiline
                    textAlignVertical="top"
                    style={ui.input}
                  />
                  <Action
                    title="Request changes"
                    disabled={busy || !reason.trim()}
                    onPress={() =>
                      actOnTask(task, {
                        decision: "request_changes",
                        comment: reason.trim(),
                      })
                    }
                  />
                  <Action
                    title="Accept work"
                    primary
                    disabled={busy}
                    onPress={() =>
                      actOnTask(task, {
                        decision: "approve",
                        comment: reason.trim(),
                      })
                    }
                  />
                </Surface>
              )}
              <Action
                title={showTools ? "Hide task tools" : "Show task tools"}
                accessibilityLabel="Task tools"
                expanded={showTools}
                onPress={() => setShowTools((visible) => !visible)}
              />
              {showTools && (
                <Surface>
                  {!!task.projectId && (
                    <Action
                      title="Open current project"
                      onPress={() =>
                        router.push({
                          pathname: "/project/[id]",
                          params: { id: task.projectId!, company: w.company },
                        })
                      }
                    />
                  )}
                  <Action
                    title="Reusable checklist"
                    onPress={() => setExecution("templates")}
                  />
                  <Action
                    title="Dependency impact and current blockers"
                    onPress={() => setExecution("impact")}
                  />
                  {editable && (
                    <Action
                      title="Review task schedule"
                      onPress={() => setExecution("schedule")}
                    />
                  )}
                  <Action
                    title="Planning"
                    onPress={() =>
                      router.push({
                        pathname: "/planning",
                        params: { company: w.company },
                      })
                    }
                  />
                  <Action
                    title="Measured outcomes"
                    onPress={() =>
                      router.push({
                        pathname: "/goals",
                        params: { company: w.company },
                      })
                    }
                  />
                  <IntelligenceLauncher
                    choices={[
                      {
                        label: "Selected task fields",
                        source: {
                          kind: "task_fields",
                          id: task.id,
                          expectedVersion: task.version,
                          selectedFieldSet: "narrative",
                        },
                      },
                      ...(task.comments ?? []).map((c) => ({
                        label: "Task comment: " + c.body.slice(0, 80),
                        source: {
                          kind: "task_comment" as const,
                          id: c.id,
                          parentId: task.id,
                          selectedFieldSet: "body",
                        },
                      })),
                    ]}
                  />
                </Surface>
              )}
            </>
          )}
          {section === "evidence" && (
            <Surface>
              <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
                Evidence
              </Text>
              {task.attachments.length === 0 && (
                <Text style={ui.subtitle}>No attachments yet.</Text>
              )}
              {task.attachments.map((attachment) => (
                <RecordCard
                  key={attachment.id}
                  title={attachment.fileName}
                  label={`Open attachment ${attachment.fileName}`}
                  detail={
                    [
                      evidencePeople.find(
                        (person) => person.id === attachment.uploadedBy,
                      )?.name,
                      attachment.createdAt &&
                        formatWorkDate(attachment.createdAt, zone),
                    ]
                      .filter(Boolean)
                      .join(" · ") || "Open attachment"
                  }
                  onPress={() =>
                    void NativeMedia.downloadPath(
                      `/companies/${w.company}/attachments/${attachment.id}`,
                      attachment.id,
                    ).catch((e) => setError(e.message))
                  }
                />
              ))}
              {editable && (
                <CaptureControl
                  scope={{
                    serverOrigin: client.endpoint,
                    companyId: w.company,
                    userId: w.session?.user.id ?? "",
                    targetKind: "task",
                    targetId: id,
                  }}
                  label="Task evidence"
                  onUploaded={async () => {
                    await w.refresh("tasks");
                    await load(true);
                  }}
                />
              )}
            </Surface>
          )}
          <TaskCollaboration
            task={task}
            section={section}
            evidencePeople={evidencePeople}
            onChanged={async () => {
              await w.refresh("tasks");
              await load(true);
            }}
          />
          {section === "activity" && w.work && (
            <TaskAuditTrail taskId={task.id} work={w.work} />
          )}
        </Box>
      )}
    </Page>
  );
}

const taskDetailStyles = StyleSheet.create({
  sections: { gap: space.md },
  summary: { marginVertical: 0 },
  summaryBadges: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  summaryFacts: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  summaryFact: { flexGrow: 1, flexBasis: 140, minWidth: 0, gap: space.xs, padding: space.md, borderRadius: metrics.radius, backgroundColor: colors.canvas },
  progress: { gap: space.sm },
  progressHeading: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: space.xs },
  progressTrack: { height: 6, overflow: "hidden", borderRadius: space.xs, backgroundColor: colors.surfaceMuted },
  progressFill: { height: "100%", borderRadius: space.xs, backgroundColor: colors.accent },
  checkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: metrics.touch,
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  check: { color: colors.accent, fontSize: typeScale.title },
  checkLabel: { flex: 1, minWidth: 0 },
});
