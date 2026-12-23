import {
  EmptyState,
  FilterBar,
  RecordCard,
  ScreenHeading,
  SectionHeading,
  StatusBadge,
  Surface,
  mobileUI,
} from "./MobileUI";
import { useEffect, useEffectEvent, useState } from "react";
import { StyleSheet } from "react-native";
import { Box, ProgressBar, Text } from "./GluestackUI";
import { router } from "expo-router";
import { Page, useWorkspace, type WorkTask } from "./Workspace";
import { Action, Sheet, ui } from "./ConnectUI";
import PersonPicker, { ProjectTeamPicker } from "./PersonPicker";
import { canAdmin, ownsScope } from "./taskCollaboration";
import DeadlinePicker from "./DeadlinePicker";
import { emptyTaskFilters, filterTaskList } from "../../shared/taskFilters";
import { clearConversationDrafts } from "./conversationDrafts";
import { useRamInput } from "./ramInput";
import { businessKey } from "./businessAttempts";
import { client } from "./client";
import { companyDate, workDeadline, deadlineLocalTime, formatWorkDate, taskDueLabel } from "./workDates";
import {
  NativeDeadline,
  NativeSchedule,
  ExecutionField,
  ExecutionStatus,
  ExecutionAttempt,
} from "./ExecutionControls";
import {
  useExecutionGuard,
  useExecutionBasis,
  useAuthoredRetirement,
  useExecutionRead,
  useExecutionMutation,
  type ProjectDetail,
  type ExecutionProject,
  type MilestoneView,
  type TaskBasis,
} from "./execution";
import { copy as copyStyle } from "./copy";
import { colors, metrics, space, typeScale } from "./mobileTheme";
import { milestoneStatus, projectStatus, projectStatusOptions } from "./projectPresentation";
import { taskStatus } from "./taskPresentation";
import { useUnsavedForm } from "./features/shell/unsavedForm";

const taskOwnerLabels: Record<ExecutionProject["taskOwnerPolicy"], string> = {
  actor: "Task creator",
  project_owner: "Project owner",
  fixed: "Selected person",
};

export default function ProjectScreen({ id }: { id: string }) {
  const w = useWorkspace();
  const q = useExecutionRead<ProjectDetail>(`/projects/${id}`);
  const [defaults, setDefaults] = useState(false);
  const [schedule, setSchedule] = useState(false);
  if (q.denied && (defaults || schedule)) {
    setDefaults(false);
    setSchedule(false);
  }
  const project = q.data?.project;
  const tasks = w.work?.tasks.filter((task) => task.projectId === id) ?? [];
  return (
    <Page safeBottom aiChatProjectId={id} showsHorizontalScrollIndicator={false} showsVerticalScrollIndicator={false}>
      <ExecutionStatus query={q} />
      {q.data && (
        <>
          <ScreenHeading
            title={q.data.project.name.trim()}
            description={q.data.project.description}
          />
          <ProjectDelivery detail={q.data} tasks={tasks} onSchedule={() => setSchedule(true)} />
          <Surface>
            <SectionHeading
              title="Project settings"
              description={
                taskOwnerLabels[q.data.project.taskOwnerPolicy]
                  ? `Task ownership: ${taskOwnerLabels[q.data.project.taskOwnerPolicy]}`
                  : undefined
              }
            />
            {q.data.canEdit && (
              <Action
                title="Edit project settings"
                onPress={() => setDefaults(true)}
              />
            )}
          </Surface>
          {defaults && (
            <Sheet
              keyboard
              title="Project settings"
              onClose={() => setDefaults(false)}
            >
              <ProjectDefaults
                project={q.data.project}
                onDone={() => {
                  setDefaults(false);
                  q.retry();
                }}
              />
            </Sheet>
          )}
          {schedule && (
            <Sheet
              keyboard
              title="Project schedule"
              onClose={() => setSchedule(false)}
            >
              <NativeSchedule
                project={q.data.project}
                tasks={tasks}
                onDone={() => {
                  setSchedule(false);
                  q.retry();
                }}
              />
            </Sheet>
          )}
        </>
      )}
      {w.foreground && !!w.work && !q.denied && (
        <NativeMilestones
          key={id}
          project={{ id, version: q.data?.project.version ?? 0 }}
          currentProject={q.data?.project}
          sourceReady={q.ready}
          canEdit={!!q.data?.canEdit}
        />
      )}
      {q.ready && project?.id === id && (
        <Box style={mobileUI.surface} testID="project-work">
          <Text accessibilityRole="header" style={mobileUI.sectionTitle}>Project work</Text>
          {w.foreground && w.work && w.work.me.role !== "viewer" && (
            <Action title="Create task in this project" onPress={() => router.push({
              pathname: "/(tabs)/work",
              params: { company: w.company, create: "1", project: id },
            })} />
          )}
          {tasks.length ? tasks.map((task) => {
            const status = task.status ? taskStatus(task.status) : undefined;
            const deadline = taskDueLabel(task, w.work?.company.timezone ?? "UTC");
            return (
              <RecordCard key={task.id} title={task.title} label={`Open task: ${task.title}`}
                status={status?.label} statusTone={status?.tone} reference={task.code}
                detail={deadline === "No deadline" ? deadline : `Due ${deadline}`}
                onPress={() => router.push({ pathname: "/task/[id]", params: { id: task.id, company: w.company } })} />
            );
          }) : <Text style={mobileUI.secondary}>No visible tasks are linked to this project yet.</Text>}
        </Box>
      )}
    </Page>
  );
}

function ProjectDelivery({ detail, tasks, onSchedule }: {
  detail: ProjectDetail;
  tasks: WorkTask[];
  onSchedule: () => void;
}) {
  const w = useWorkspace();
  const { project, summary } = detail;
  const status = projectStatus(project.status);
  const owner = w.work?.people.find((person) => person.id === project.ownerId)?.name;
  const department = w.work?.departments?.find((entry) => entry.id === project.departmentId)?.name;
  const team = w.work?.people.filter(
    (person) => person.active && project.memberIds?.includes(person.id),
  ).map((person) => person.name) ?? [];
  const rate = summary.total ? Math.round(100 * summary.accepted / summary.total) : undefined;
  const delivered = `${summary.accepted} of ${summary.total} ${summary.total === 1 ? "task" : "tasks"} accepted`;
  const zone = w.work?.company.timezone ?? "UTC";
  const completeTaskList = w.foreground && !!w.work && tasks.length === summary.total;
  const overdue = filterTaskList(tasks, { ...emptyTaskFilters, due: "overdue" }, companyDate(new Date(), zone)).length;
  const blocked = tasks.filter((task) => task.status === "blocked").length;
  return (
    <Box style={mobileUI.surface} testID="project-delivery">
      <Box style={projectStyles.headingRow}>
        <Text accessibilityRole="header" style={mobileUI.sectionTitle}>Delivery</Text>
        {status && <StatusBadge label={status.label} tone={status.tone} />}
      </Box>
      {rate !== undefined ? (
        <Box accessible accessibilityLabel={`${delivered}, ${rate} percent`} style={projectStyles.progress}>
          <Text style={projectStyles.rate}>{rate}%</Text>
          <Text style={mobileUI.secondary}>{delivered}</Text>
          <ProgressBar
            value={rate}
            style={projectStyles.track}
            fillStyle={[projectStyles.fill, summary.accepted === summary.total && projectStyles.complete]}
          />
        </Box>
      ) : <Text style={mobileUI.secondary}>No visible tasks to measure yet.</Text>}
      <Box style={projectStyles.facts}>
        {completeTaskList && (
          <>
            <ProjectFact label="Overdue" value={String(overdue)} />
            <ProjectFact label="Blocked" value={String(blocked)} />
          </>
        )}
        <ProjectFact label="Target date" value={project.dueDate ? formatWorkDate(project.dueDate) : "No target date"} />
        {!!owner && <ProjectFact label="Owner" value={owner} />}
        {!!department && <ProjectFact label="Department" value={department} />}
        {team.length > 0 && <ProjectFact label="Project team" value={team.join(", ")} />}
      </Box>
      <Action title="Review project schedule" onPress={onSchedule} />
    </Box>
  );
}

function ProjectFact({ label, value }: { label: string; value: string }) {
  return (
    <Box style={projectStyles.fact} accessible accessibilityLabel={`${label}, ${value}`}>
      <Text style={mobileUI.filterLabel}>{label}</Text>
      <Text style={mobileUI.recordTitle}>{value}</Text>
    </Box>
  );
}

const projectStyles = StyleSheet.create({
  headingRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: space.sm },
  progress: { gap: space.xs, paddingVertical: space.xs },
  rate: { color: colors.text, fontSize: typeScale.display, fontWeight: "700", fontVariant: ["tabular-nums"] },
  track: { height: space.sm, marginTop: space.xs, borderRadius: space.xs, backgroundColor: colors.surfaceMuted, overflow: "hidden" },
  fill: { height: "100%", borderRadius: space.xs, backgroundColor: colors.accent },
  complete: { backgroundColor: colors.success },
  facts: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  fact: { flexBasis: 125, flexGrow: 1, minWidth: 0, gap: space.xs, padding: space.md, borderRadius: metrics.radius, backgroundColor: colors.canvas },
});
function ProjectDefaults({
  project,
  onDone,
}: {
  project: ExecutionProject;
  onDone: () => void;
}) {
  const w = useWorkspace();
  const { basis: version, freeze: freezeBasis } = useExecutionBasis(
    "$project:" + project.id,
    project.version,
  );
  const [policy, setPolicy] = useRamInput(
    "$project:" + project.id,
    "policy",
    project.taskOwnerPolicy,
  );
  const [owner, setOwner] = useRamInput(
    "$project:" + project.id,
    "owner",
    project.defaultTaskOwnerId,
  );
  const [reviewer, setReviewer] = useRamInput(
    "$project:" + project.id,
    "reviewer",
    project.defaultReviewerId,
  );
  const [required, setRequired] = useRamInput(
    "$project:" + project.id,
    "required",
    project.defaultRequiresApproval,
  );
  const [memberIds, setMemberIds] = useRamInput(
    "$project:" + project.id,
    "memberIds",
    project.memberIds ?? [],
  );
  const savedDetails = {
    name: project.name,
    description: project.description,
    ownerId: project.ownerId,
    departmentId: project.departmentId,
    dueDate: project.dueDate,
    color: project.color,
    status: project.status,
  };
  const [details, setDetails] = useRamInput("$project:" + project.id, "details", savedDetails);
  const sent = useUnsavedForm(
    JSON.stringify([policy, owner, reviewer, required, memberIds, details]) !==
      JSON.stringify([
        project.taskOwnerPolicy, project.defaultTaskOwnerId, project.defaultReviewerId,
        project.defaultRequiresApproval, project.memberIds ?? [], savedDetails,
      ]),
  );
  const work = w.work;
  const teamOptions = work ? work.people.filter(
    (person) => memberIds.includes(person.id) || ownsScope(work, person.id),
  ) : [];
  const retire = useAuthoredRetirement("$project:" + project.id);
  const action = useExecutionMutation("project-defaults:" + project.id);
  const locked = action.busy || !!action.attempt;
  const changeDetails = (patch: Partial<typeof details>) => {
    if (locked) return;
    freezeBasis();
    setDetails((previous) => ({ ...previous, ...patch }));
  };
  const mayChooseAnyDepartment = !!work && (canAdmin(work) || work.me.role !== "head");
  const departments = work?.departments?.filter((department) =>
    mayChooseAnyDepartment || department.id === work.me.departmentId ||
    department.id === details.departmentId,
  ) ?? [];
  const eligibleOwners = work?.people.filter((person) =>
    person.id === details.ownerId || (person.active && ownsScope(work, person.id)),
  ) ?? [];
  const valid = !!details.name.trim() && details.name.trim().length <= 160 &&
    details.description.length <= 8000 && !!details.ownerId &&
    /^#[0-9a-f]{6}$/i.test(details.color);
  return (
    <Box style={copyStyle.stack}>
      <SectionHeading title="Project details" />
      <ExecutionField label="Project name" value={details.name} disabled={locked}
        onChange={(name) => changeDetails({ name })} />
      <ExecutionField label="Description" value={details.description} multiline disabled={locked}
        onChange={(description) => changeDetails({ description })} />
      <PersonPicker label="Project owner" people={eligibleOwners} value={details.ownerId}
        disabled={locked} onChange={(ownerId) => changeDetails({ ownerId })} />
      <FilterBar label="Department" value={details.departmentId} disabled={locked}
        options={[
          ...(mayChooseAnyDepartment || !details.departmentId ? [{ value: "", label: "No department" }] : []),
          ...departments.map(({ id, name }) => ({ value: id, label: name })),
        ]}
        onChange={(departmentId) => changeDetails({ departmentId })} />
      <DeadlinePicker calendarOnly label="Target date" dateLabel="Project target date"
        date={details.dueDate} time="" timezone={work?.company.timezone ?? "UTC"} disabled={locked}
        onChange={({ date }) => changeDetails({ dueDate: date })} />
      <FilterBar label="Status" value={details.status} options={projectStatusOptions}
        disabled={locked} onChange={(status) => changeDetails({ status: status as ExecutionProject["status"] })} />
      <ExecutionField label="Colour (hex)" value={details.color} disabled={locked}
        onChange={(color) => changeDetails({ color })} />
      <SectionHeading title="Project team and task defaults" />
      <ProjectTeamPicker
        people={teamOptions}
        value={memberIds}
        disabled={locked}
        onChange={(members) => {
          freezeBasis();
          setMemberIds(members);
        }}
      />
      {(["actor", "project_owner", "fixed"] as const).map((p) => (
        <Action
          key={p}
          title={"Owner policy: " + p}
          selected={policy === p}
          disabled={locked}
          onPress={() => {
            freezeBasis();
            setPolicy(p);
          }}
        />
      ))}
      {policy === "fixed" && (
        <PersonPicker
          label="Default task owner"
          people={w.work?.people ?? []}
          value={owner}
          onChange={(v) => {
            freezeBasis();
            setOwner(v);
          }}
          disabled={locked}
        />
      )}
      <PersonPicker
        label="Default independent reviewer"
        people={w.work?.people ?? []}
        value={reviewer}
        excludeIds={[
          policy === "fixed"
            ? owner
            : policy === "project_owner"
              ? details.ownerId
              : w.session!.user.id,
        ]}
        allowNone
        onChange={(v) => {
          freezeBasis();
          setReviewer(v);
        }}
        disabled={locked}
      />
      <Action
        title={
          required
            ? "Independent approval required"
            : "Require independent approval"
        }
        selected={required}
        disabled={locked}
        onPress={() => {
          freezeBasis();
          setRequired((v) => !v);
        }}
      />
      <Action
        title={
          action.attempt
            ? "Retry same project settings"
            : "Save project settings"
        }
        primary
        disabled={action.busy || (!action.attempt && !valid)}
        onPress={() =>
          void action
            .execute(
              `/projects/${project.id}`,
              {
                ...details,
                memberIds,
                version,
                taskOwnerPolicy: policy,
                defaultTaskOwnerId: owner,
                defaultReviewerId: reviewer,
                defaultRequiresApproval: required,
              },
              "PATCH",
              () => {
                sent();
                retire({
                  policy,
                  owner,
                  reviewer,
                  required,
                  memberIds,
                  details,
                  expectedBasis: version,
                });
              },
            )
            .then(onDone)
            .catch(() => {})
        }
      />
      <ExecutionAttempt action={action} />
    </Box>
  );
}
function NativeMilestones({
  project,
  currentProject,
  sourceReady,
  canEdit,
}: {
  project: Pick<ExecutionProject, "id" | "version">;
  currentProject?: ExecutionProject;
  sourceReady: boolean;
  canEdit: boolean;
}) {
  const w = useWorkspace();
  const q = useExecutionRead<{ milestones: MilestoneView[] }>(
    `/projects/${project.id}/milestones`,
    sourceReady,
  );
  const [selected, setSelected] = useRamInput(
    "$project:" + project.id,
    "selectedMilestone",
    "",
  );
  const [creating, setCreating] = useRamInput(
    "$project:" + project.id,
    "creatingMilestone",
    false,
  );
  return (
    <Box style={copyStyle.stack}>
      <SectionHeading
        title="Project milestones"
      />
      <ExecutionStatus query={q} />
      {canEdit && (
        <Action
          title="New project milestone"
          onPress={() => setCreating(true)}
        />
      )}
      {q.data?.milestones.map((m) => {
        const status = milestoneStatus(m.state);
        const deadline = taskDueLabel(m, w.work?.company.timezone ?? "UTC");
        return (
          <RecordCard key={m.id} title={m.title} label={`Open milestone: ${m.title}`}
            status={status.label} statusTone={status.tone}
            reference={deadline === "No deadline" ? deadline : `Due ${deadline}`}
            onPress={() => setSelected(m.id)} />
        );
      })}
      {q.ready && !q.data?.milestones.length && (
        <EmptyState
          title="No milestones yet."
          description={
            canEdit
              ? "Create a milestone to review delivery against agreed criteria."
              : "Milestones will appear here when available."
          }
        />
      )}
      {creating && (
        <Sheet
          keyboard
          title="Milestone criteria"
          onClose={() => setCreating(false)}
        >
          <MilestoneForm
            project={project}
            sourceReady={sourceReady && canEdit}
            onDone={() => {
              setCreating(false);
              q.retry();
            }}
          />
        </Sheet>
      )}
      {!!selected && (
        <Sheet
          keyboard
          title="Milestone review"
          onClose={() => setSelected("")}
        >
          {currentProject && (
            <MilestoneDetail project={currentProject} id={selected} />
          )}
        </Sheet>
      )}
    </Box>
  );
}
function MilestoneForm({
  project,
  sourceReady = true,
  milestone,
  onDone,
}: {
  project: Pick<ExecutionProject, "id" | "version">;
  sourceReady?: boolean;
  milestone?: MilestoneView;
  onDone: () => void;
}) {
  const w = useWorkspace();
  const form = "$milestone:" + (milestone?.id ?? project.id);
  const retire = useAuthoredRetirement(form);
  const action = useExecutionMutation(
    "milestone-form:" + (milestone?.id ?? project.id),
  );
  const { basis, freeze: freezeBasis } = useExecutionBasis(form, {
    projectVersion: project.version,
    version: milestone?.version,
  });
  const { projectVersion, version } = basis;
  const [title, setTitle] = useRamInput(form, "title", milestone?.title ?? "");
  const [description, setDescription] = useRamInput(
    form,
    "description",
    milestone?.description ?? "",
  );
  const [owner, setOwner] = useRamInput(
    form,
    "owner",
    milestone?.ownerId ?? w.session!.user.id,
  );
  const [reviewer, setReviewer] = useRamInput(
    form,
    "reviewer",
    milestone?.reviewerId ?? "",
  );
  const [criteria, setCriteria] = useRamInput(
    form,
    "criteria",
    milestone?.criteria.map((c) => c.text).join("\n") ?? "",
  );
  const [ids, setIds] = useRamInput<string[]>(
    form,
    "tasks",
    milestone?.taskIds ?? [],
  );
  const [date, setDate] = useRamInput(form, "date", milestone?.dueDate ?? "");
  const [timezone, setTimezone] = useRamInput(
    form,
    "timezone",
    milestone?.dueTimezone || w.work!.company.timezone,
  );
  const [time, setTime] = useRamInput(form, "time", () =>
    milestone?.deadlineMode === "timed"
      ? deadlineLocalTime(
          milestone.dueAt,
          milestone.dueTimezone || w.work!.company.timezone,
        )
      : "",
  );
  const [instant, setInstant] = useRamInput(
    form,
    "instant",
    milestone?.dueAt ?? "",
  );
  const [reason, setReason] = useRamInput(form, "reason", "");
  const companyZone = w.work!.company.timezone;
  const sent = useUnsavedForm(
    JSON.stringify([
      title, description, owner, reviewer, criteria, ids, date, timezone, time, instant, reason,
    ]) !==
      JSON.stringify([
        milestone?.title ?? "", milestone?.description ?? "",
        milestone?.ownerId ?? w.session!.user.id, milestone?.reviewerId ?? "",
        milestone?.criteria.map((c) => c.text).join("\n") ?? "", milestone?.taskIds ?? [],
        milestone?.dueDate ?? "", milestone?.dueTimezone || companyZone,
        milestone?.deadlineMode === "timed"
          ? deadlineLocalTime(milestone.dueAt, milestone.dueTimezone || companyZone)
          : "",
        milestone?.dueAt ?? "", "",
      ]),
  );
  const locked = action.busy || !!action.attempt;
  return (
    <Box style={copyStyle.stack}>
      {!sourceReady && (
        <Text style={copyStyle.text}>
          Checking current project access. Save becomes available after the
          check.
        </Text>
      )}
      <ExecutionField
        label="Milestone title"
        value={title}
        onChange={(v) => {
          freezeBasis();
          setTitle(v);
        }}
        disabled={locked}
      />
      <ExecutionField
        label="Milestone description"
        value={description}
        onChange={(v) => {
          freezeBasis();
          setDescription(v);
        }}
        disabled={locked}
        multiline
      />
      {!milestone && (
        <>
          <PersonPicker
            label="Milestone owner"
            authorized={sourceReady}
            people={w.work?.people ?? []}
            value={owner}
            onChange={(v) => {
              freezeBasis();
              setOwner(v);
            }}
            disabled={locked}
          />
          <PersonPicker
            label="Independent milestone reviewer"
            authorized={sourceReady}
            people={(w.work?.people ?? []).filter((p) => p.role !== "viewer")}
            value={reviewer}
            excludeIds={[owner]}
            onChange={(v) => {
              freezeBasis();
              setReviewer(v);
            }}
            disabled={locked}
          />
        </>
      )}
      <ExecutionField
        label="Acceptance criteria, one per line"
        value={criteria}
        onChange={(v) => {
          freezeBasis();
          setCriteria(v);
        }}
        disabled={locked}
        multiline
      />
      <NativeDeadline
        timezone={timezone}
        onTimezone={(v) => {
          freezeBasis();
          setTimezone(v);
          setInstant("");
        }}
        date={date}
        time={time}
        instant={instant}
        setDate={(v) => {
          freezeBasis();
          setDate(v);
        }}
        setTime={(v) => {
          freezeBasis();
          setTime(v);
        }}
        setInstant={(v) => {
          freezeBasis();
          setInstant(v);
        }}
        disabled={locked}
      />
      {milestone && (
        <ExecutionField
          label="Milestone deadline change reason"
          value={reason}
          onChange={(v) => {
            freezeBasis();
            setReason(v);
          }}
          disabled={locked}
        />
      )}
      <Text style={copyStyle.text}>
        Select independently visible tasks in this project.
      </Text>
      {sourceReady &&
        w.work?.tasks
          .filter((t) => t.projectId === project.id)
          .map((t) => (
            <Action
              key={t.id}
              title={(ids.includes(t.id) ? "Selected: " : "Select: ") + t.title}
              selected={ids.includes(t.id)}
              disabled={locked}
              onPress={() => {
                freezeBasis();
                setIds((ids) =>
                  ids.includes(t.id)
                    ? ids.filter((id) => id !== t.id)
                    : [...ids, t.id],
                );
              }}
            />
          ))}
      <Action
        title={
          action.attempt
            ? "Retry same milestone save"
            : "Save milestone criteria"
        }
        primary
        disabled={
          !sourceReady ||
          action.busy ||
          !title.trim() ||
          !criteria.trim() ||
          !ids.length ||
          (!milestone && !reviewer)
        }
        onPress={() => {
          if (!sourceReady) return;
          let deadline;
          try {
            deadline = workDeadline(date, time, timezone, instant);
          } catch {
            return;
          }
          void action
            .execute(
              milestone
                ? `/project-milestones/${milestone.id}`
                : `/projects/${project.id}/milestones`,
              {
                expectedProjectVersion: projectVersion,
                ...(milestone
                  ? { version }
                  : { ownerId: owner, reviewerId: reviewer }),
                title,
                description,
                criteria: criteria
                  .split("\n")
                  .map((v) => v.trim())
                  .filter(Boolean)
                  .map((text, i) => ({
                    id: milestone?.criteria[i]?.id ?? businessKey(),
                    text,
                  })),
                taskIds: ids,
                ...deadline,
                ...(milestone ? { deadlineChangeReason: reason } : {}),
              },
              milestone ? "PATCH" : "POST",
              () => {
                sent();
                retire({
                  expectedBasis: basis,
                  title,
                  description,
                  owner,
                  reviewer,
                  criteria,
                  tasks: ids,
                  date,
                  time,
                  instant,
                  timezone,
                  reason,
                });
              },
            )
            .then(onDone)
            .catch(() => {});
        }}
      />
      <ExecutionAttempt action={action} />
    </Box>
  );
}
function MilestoneDetail({
  project,
  id,
}: {
  project: ExecutionProject;
  id: string;
}) {
  const w = useWorkspace();
  const q = useExecutionRead<{ milestone: MilestoneView }>(
    `/project-milestones/${id}`,
  );
  const m = q.data?.milestone;
  const badge = m && milestoneStatus(m.state);
  const capture = useExecutionGuard("milestone-basis:" + id);
  const retire = useAuthoredRetirement("$milestone:" + id);
  const action = useExecutionMutation("milestone-transition:" + id);
  const [assertions, setAssertions] = useRamInput<Record<string, string>>(
    "$milestone:" + id,
    "assertions",
    {},
  );
  const [basis, setBasis] = useState<TaskBasis[]>();
  const [reason, setReason] = useRamInput(
    "$milestone:" + id,
    "transitionReason",
    "",
  );
  const [note, setNote] = useRamInput("$milestone:" + id, "note", "");
  const sent = useUnsavedForm(
    [reason, note, ...Object.values(assertions)].some((text) => !!text.trim()),
  );
  const [editing, setEditing] = useRamInput(
    "$milestone:" + id,
    "editing",
    false,
  );
  const [error, setError] = useState("");
  const scrubBasis = useEffectEvent(() => {
    action.abandon();
    clearConversationDrafts(
      w.company,
      w.session?.user.id ?? "",
      "$milestone:" + id,
    );
    setBasis(undefined);
    setError("");
  });
  useEffect(() => {
    if (q.denied) void Promise.resolve().then(() => scrubBasis());
  }, [q.denied]);
  async function inspectBasis() {
    if (!m) return;
    const isCurrent = capture();
    try {
      const rows = await Promise.all(
        m.taskIds.map((task) =>
          client.request<{ task: WorkTask }>(
            `/companies/${w.company}/tasks/${task}`,
          ),
        ),
      );
      if (!isCurrent()) return;
      if (rows.some((r) => r.task.status !== "done"))
        throw Error("Every selected task must be accepted as done.");
      setBasis(
        rows.map((r) => ({ taskId: r.task.id, version: r.task.version })),
      );
      setError("");
    } catch (e) {
      if (isCurrent()) setError((e as Error).message);
    }
  }
  async function transition(kind: string) {
    if (!m) return;
    await action.execute(
      `/project-milestones/${id}/transition`,
      {
        action: kind,
        version: m.version,
        expectedProjectVersion: project.version,
        ...(kind === "submit"
          ? {
              criteriaVersion: m.criteriaVersion,
              assertions: m.criteria.map((c) => ({
                criterionId: c.id,
                statement: assertions[c.id] ?? "",
              })),
              tasks: basis,
            }
          : kind === "reopen"
            ? { reason }
            : {
                criteriaVersion: m.criteriaVersion,
                tasks: m.submittedTasks,
                ...(kind === "approve" ? { note } : { reason }),
              }),
      },
      "POST",
      () => {
        sent();
        retire({ assertions, transitionReason: reason, note });
      },
    );
    setBasis(undefined);
    q.retry();
  }
  return (
    <Box style={copyStyle.stack}>
      <ExecutionStatus query={q} />
      {m && (
        <>
          <SectionHeading
            title={m.title}
            description={m.description}
          />
          <Surface>
            <Box style={projectStyles.headingRow}>
              {badge && <StatusBadge label={badge.label} tone={badge.tone} />}
              <Text style={mobileUI.secondary}>Criteria version {m.criteriaVersion}</Text>
            </Box>
            <Box style={projectStyles.facts}>
              <ProjectFact label="Original deadline" value={formatWorkDate(
                m.originalDueAt || m.originalDueDate || "", m.originalDueTimezone || w.work?.company.timezone,
              ) || "No deadline"} />
              <ProjectFact label="Current deadline" value={taskDueLabel(m, w.work?.company.timezone ?? "UTC")} />
              <ProjectFact label="Owner" value={w.work?.people.find((person) => person.id === m.ownerId)?.name ?? "Assigned owner"} />
              <ProjectFact label="Independent reviewer" value={w.work?.people.find((person) => person.id === m.reviewerId)?.name ?? "Assigned reviewer"} />
            </Box>
          </Surface>
          {!m.basisCurrent && (
            <Text accessibilityRole="alert">{m.basisNotice}</Text>
          )}
          <SectionHeading title="Acceptance criteria" />
          {m.criteria.map((c) => (
            <Box key={c.id} style={mobileUI.surface}>
              <Text style={copyStyle.text}>{c.text}</Text>
              {m.canSubmit && !action.attempt && (
                <ExecutionField
                  label={"Criterion assertion: " + c.text}
                  value={assertions[c.id] ?? ""}
                  disabled={action.busy || !!action.attempt}
                  onChange={(v) => setAssertions((a) => ({ ...a, [c.id]: v }))}
                  multiline
                />
              )}
            </Box>
          ))}
          {!!m.taskIds.length && (
            <SectionHeading title="Selected task evidence" />
          )}
          {m.taskIds.map((t) => (
            <Action
              key={t}
              title="Inspect selected task evidence"
              onPress={() =>
                router.push({
                  pathname: "/task/[id]",
                  params: { id: t, company: w.company },
                })
              }
            />
          ))}
          {m.canEdit && (
            <Action
              title="Edit draft milestone"
              disabled={!!action.attempt}
              onPress={() => setEditing(true)}
            />
          )}
          {m.canSubmit && !action.attempt && (
            <>
              <Action
                title="Inspect current submission basis"
                disabled={action.busy || !!action.attempt}
                onPress={() => void inspectBasis()}
              />
              {basis && (
                <Text style={copyStyle.text}>
                  Inspected {basis.length} currently accepted tasks.
                </Text>
              )}
              <Action
                title={
                  action.attempt
                    ? "Retry same milestone submission"
                    : "Submit milestone for independent review"
                }
                primary
                disabled={
                  action.busy ||
                  !basis ||
                  m.criteria.some((c) => !assertions[c.id]?.trim())
                }
                onPress={() => void transition("submit").catch(() => {})}
              />
            </>
          )}
          {m.canReview && !action.attempt && (
            <>
              <Text style={copyStyle.text}>
                Inspect each assertion against current task evidence. Bound task
                versions: {m.submittedTasks.map((t) => t.version).join(", ")}.
              </Text>
              {m.assertions.map((a) => (
                <Text key={a.criterionId}>{a.statement}</Text>
              ))}
              <ExecutionField
                label="Independent review note"
                value={note}
                onChange={setNote}
                disabled={action.busy || !!action.attempt}
              />
              <Action
                title={
                  action.attempt
                    ? "Retry same milestone decision"
                    : "Accept reviewed milestone"
                }
                primary
                disabled={action.busy}
                onPress={() => void transition("approve").catch(() => {})}
              />
              <ExecutionField
                label="Request changes reason"
                value={reason}
                onChange={setReason}
                disabled={action.busy || !!action.attempt}
              />
              <Action
                title="Request milestone changes"
                disabled={action.busy || !!action.attempt || !reason.trim()}
                onPress={() =>
                  void transition("request_changes").catch(() => {})
                }
              />
            </>
          )}
          {m.canReopen && !action.attempt && (
            <>
              <ExecutionField
                label="Reopen milestone reason"
                value={reason}
                onChange={setReason}
                disabled={action.busy || !!action.attempt}
              />
              <Action
                title={
                  action.attempt
                    ? "Retry same milestone reopen"
                    : "Reopen milestone for fresh review"
                }
                disabled={action.busy || !reason.trim()}
                onPress={() => void transition("reopen").catch(() => {})}
              />
            </>
          )}
          {!!action.attempt && (
            <Action
              title="Retry same milestone action"
              primary
              disabled={action.busy}
              onPress={() =>
                void action
                  .execute(
                    `/project-milestones/${id}/transition`,
                    action.attempt!.payload,
                  )
                  .then(() => {
                    sent();
                    q.retry();
                  })
                  .catch(() => {})
              }
            />
          )}
          {!!m.acceptances.length && (
            <SectionHeading title="Acceptance history" />
          )}
          {m.acceptances.map((a) => (
            <Box key={a.id} style={mobileUI.surface}>
              <Text style={mobileUI.recordTitle}>
                Accepted {formatWorkDate(a.createdAt, w.work?.company.timezone)}
              </Text>
              <Text style={ui.subtitle}>
                Criteria version {a.criteriaVersion} · Project version{" "}
                {a.projectVersion}
              </Text>
              {!!a.note && <Text style={copyStyle.text}>{a.note}</Text>}
              {a.assertions.map((c) => (
                <Text key={c.criterionId}>{c.statement}</Text>
              ))}
              <Text style={copyStyle.text}>
                Task versions: {a.tasks.map((t) => t.version).join(", ")}
              </Text>
            </Box>
          ))}
          {editing && (
            <Sheet
              keyboard
              title="Edit draft milestone"
              onClose={() => setEditing(false)}
            >
              <MilestoneForm
                project={project}
                milestone={m}
                onDone={() => {
                  setEditing(false);
                  q.retry();
                }}
              />
            </Sheet>
          )}
        </>
      )}
      {!!error && <Text accessibilityRole="alert">{error}</Text>}
      <ExecutionAttempt action={action} />
    </Box>
  );
}
