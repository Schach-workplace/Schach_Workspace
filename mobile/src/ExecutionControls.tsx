import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Text, TextInput, Box } from "./GluestackUI";
import { router } from "expo-router";
import { useWorkspace, type WorkTask } from "./Workspace";
import { Action, Sheet, ui } from "./ConnectUI";
import PersonPicker, { ProjectTeamPicker } from "./PersonPicker";
import DeadlinePicker from "./DeadlinePicker";
import AttentionInbox from "./AttentionInbox";
import { client } from "./client";
import { clearConversationDrafts } from "./conversationDrafts";
import { useRamInput } from "./ramInput";
import {
  companyDate,
  workDeadline,
  DeadlineChoiceError,
  deadlineLocalTime,
  formatWorkDate,
} from "./workDates";
import {
  useExecutionBasis,
  useExecutionGuard,
  useAuthoredRetirement,
  useExecutionMutation,
  useExecutionRead,
  type ExecutionProject,
  type ProjectDetail,
  type TaskImpactView,
  type TaskTemplateView,
  type TemplatePreview,
  type ScheduleChange,
  type ScheduleProposalView,
} from "./execution";
import type { ScheduleContext } from "../../shared/business/types";
import { commitmentLabel } from "../../shared/business/types";
import { canEditTaskDefinition } from "../../shared/taskDefinition";
import { copy as copyStyle } from "./copy";
import {
  EmptyState,
  FilterBar,
  RecordCard,
  ScreenHeading,
  SectionHeading,
  mobileUI,
} from "./MobileUI";
import { colors, space } from "./mobileTheme";
import { projectStatus, projectStatusOptions } from "./projectPresentation";
import { canAdmin, ownsScope } from "./taskCollaboration";
import { isRefused, notAvailableText } from "./features/shell/accessRule";
import { useUnsavedForm } from "./features/shell/unsavedForm";
export function ExecutionField({
  label,
  value,
  onChange,
  disabled = false,
  multiline = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  multiline?: boolean;
}) {
  return (
    <Box style={copyStyle.stack}>
      <Text style={copyStyle.text}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        editable={!disabled}
        multiline={multiline}
        style={ui.input}
      />
    </Box>
  );
}
export function ExecutionStatus({
  query,
}: {
  query: { loading: boolean; error?: string; denied?: boolean; retry: () => void };
}) {
  return (
    <Box style={copyStyle.stack}>
      {query.loading && (
        <Text style={copyStyle.text}>Checking current source access…</Text>
      )}
      {!!query.error && (
        <>
          <Text accessibilityRole="alert">{query.denied ? notAvailableText : query.error}</Text>
          <Action title="Retry current source" onPress={query.retry} />
        </>
      )}
    </Box>
  );
}
export function ExecutionAttempt({
  action,
}: {
  action: ReturnType<typeof useExecutionMutation>;
}) {
  return (
    <Box style={copyStyle.stack}>
      {!!action.error && <Text accessibilityRole="alert">{action.error}</Text>}
      {!!action.attempt && (
        <>
          <Text style={copyStyle.text}>
            The result may already exist. Retry the frozen submission, or
            abandon it deliberately before authoring another.
          </Text>
          <Action
            title="Abandon retry; prior result may exist"
            disabled={action.busy}
            onPress={action.abandon}
          />
        </>
      )}
    </Box>
  );
}
export function NativeDeadline({
  date,
  time,
  instant,
  setDate,
  setTime,
  setInstant,
  onChange,
  disabled = false,
  timezone,
  onTimezone,
}: {
  date: string;
  time: string;
  instant: string;
  setDate?: (v: string) => void;
  setTime?: (v: string) => void;
  setInstant?: (v: string) => void;
  onChange?: (v: { date: string; time: string; instant: string }) => void;
  timezone?: string;
  onTimezone?: (v: string) => void;
  disabled?: boolean;
}) {
  const w = useWorkspace();
  const zone = timezone || w.work?.company.timezone || "Asia/Kolkata";
  let choices: string[] = [];
  let error = "";
  try {
    workDeadline(date, time, zone, instant);
  } catch (e) {
    error = (e as Error).message;
    if (e instanceof DeadlineChoiceError) choices = e.candidates;
  }
  return (
    <Box style={copyStyle.stack}>
      {onTimezone && (
        <ExecutionField
          label="Commitment timezone"
          value={zone}
          onChange={onTimezone}
          disabled={disabled}
        />
      )}
      <DeadlinePicker
        date={date}
        time={time}
        timezone={zone}
        disabled={disabled}
        onChange={(v) => {
          if (onChange) onChange({ ...v, instant: "" });
          else {
            setDate?.(v.date);
            setTime?.(v.time);
            setInstant?.("");
          }
        }}
      />
      {!!error && <Text accessibilityRole="alert">{error}</Text>}
      {choices.map((at) => (
        <Action
          key={at}
          title={"Use explicit instant " + at}
          disabled={disabled}
          selected={instant === at}
          onPress={() =>
            onChange ? onChange({ date, time, instant: at }) : setInstant?.(at)
          }
        />
      ))}
    </Box>
  );
}
export function NativeProjects() {
  const w = useWorkspace();
  const q = useExecutionRead<{ projects: ExecutionProject[] }>("/projects");
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const query = search.trim().toLocaleLowerCase();
  const people = w.work?.people ?? [];
  const departments = w.work?.departments ?? [];
  const projects = (q.data?.projects ?? []).map((project) => ({
    project,
    owner: people.find((person) => person.id === project.ownerId)?.name,
    department: departments.find((department) => department.id === project.departmentId)?.name,
  }));
  const visible = projects.filter(({ project, owner, department }) =>
    (!status || project.status === status) &&
    (!departmentId || project.departmentId === departmentId) &&
    [project.name, owner, department].filter(Boolean).join(" ").toLocaleLowerCase().includes(query),
  );
  const manage =
    w.foreground &&
    w.work &&
    ["founder", "ceo", "admin", "head", "manager"].includes(w.work.me.role);
  return (
    <Box style={copyStyle.stack} testID="workspace-projects">
      <ScreenHeading
        title="Projects"
        action={
          manage ? (
            <Action
              title="New project"
              primary
              onPress={() => setCreating(true)}
            />
          ) : undefined
        }
      />
      <ExecutionStatus query={q} />
      {!!projects.length && (
        <>
          <Box style={{ gap: space.xs }}>
            <Text accessible={false} style={mobileUI.filterLabel}>Search projects</Text>
            <TextInput
              accessibilityLabel="Search projects"
              placeholder="Name, owner or department"
              placeholderTextColor={colors.secondary}
              returnKeyType="search"
              value={search}
              onChangeText={setSearch}
              style={[ui.input, { marginVertical: 0 }]}
            />
          </Box>
          <FilterBar label="Project status" value={status}
            options={[{ value: "", label: "All" }, ...projectStatusOptions]}
            onChange={setStatus} />
          {departments.length > 0 && (
            <FilterBar
              label="Project department"
              value={departmentId}
              options={[{ value: "", label: "All departments" }, ...departments.map((department) => ({
                value: department.id, label: department.name,
              }))]}
              onChange={setDepartmentId}
            />
          )}
          <Text style={mobileUI.filterLabel} accessibilityLiveRegion="polite">
            {visible.length} {visible.length === 1 ? "project" : "projects"}
          </Text>
          <Box>
            {visible.map(({ project, owner, department }) => {
              const badge = projectStatus(project.status);
              const name = project.name.trim();
              return (
                <RecordCard key={project.id} title={name} label={`Open project: ${name}`}
                  status={badge?.label} statusTone={badge?.tone}
                  reference={project.dueDate ? `Target ${formatWorkDate(project.dueDate)}` : "No target date"}
                  detail={[owner, department].filter(Boolean).join(" · ")}
                  onPress={() => router.push({ pathname: "/project/[id]", params: { id: project.id, company: w.company } })} />
              );
            })}
            {!visible.length && (
              <EmptyState title="No matching projects" description="Try a different search, department or status."
                action={<Action title="Clear project filters" onPress={() => {
                  setSearch("");
                  setStatus("");
                  setDepartmentId("");
                }} />} />
            )}
          </Box>
        </>
      )}
      {q.ready && !q.data?.projects.length && (
        <EmptyState
          title="No authorized projects."
          description={
            manage
              ? "Create a project to coordinate related work."
              : "Projects appear here when they are shared with you."
          }
        />
      )}
      {creating && manage && (
        <NewProject
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            q.retry();
            router.push({
              pathname: "/project/[id]",
              params: { id, company: w.company },
            });
          }}
        />
      )}
    </Box>
  );
}

function NewProject({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const w = useWorkspace();
  const work = w.work!;
  const authority = canAdmin(work);
  const baseline = {
    name: "",
    description: "",
    ownerId: work.me.id,
    memberIds: [] as string[],
    departmentId: work.me.departmentId ?? "",
    dueDate: "",
    color: "#F97316",
    status: "active",
    taskOwnerPolicy: "actor",
    defaultTaskOwnerId: "",
    defaultReviewerId: "",
    defaultRequiresApproval: false,
  };
  const [draft, setDraft, retire] = useRamInput(
    "$project-new",
    "form",
    baseline,
  );
  const sent = useUnsavedForm(JSON.stringify(draft) !== JSON.stringify(baseline));
  const action = useExecutionMutation("project-create");
  const locked = action.busy || !!action.attempt;
  const set = (patch: Partial<typeof baseline>) => {
    if (!locked) setDraft((old) => ({ ...old, ...patch }));
  };
  const people = work.people.filter((person) => ownsScope(work, person.id));
  const departments = work.departments.filter(
    (department) => authority || department.id === work.me.departmentId,
  );
  const independentOf =
    draft.taskOwnerPolicy === "fixed"
      ? draft.defaultTaskOwnerId
      : draft.ownerId;
  const valid =
    draft.name.trim() &&
    draft.name.trim().length <= 160 &&
    draft.description.length <= 8000 &&
    draft.ownerId &&
    (work.me.role !== "head" || draft.departmentId) &&
    /^#[0-9a-fA-F]{6}$/.test(draft.color) &&
    (draft.taskOwnerPolicy !== "fixed" || draft.defaultTaskOwnerId) &&
    (!draft.defaultRequiresApproval || draft.defaultReviewerId);
  const choices = (values: [string, string][]) =>
    values.map(([value, label]) => ({ value, label }));

  return (
    <Sheet keyboard busy={action.busy} title="New project" onClose={onClose}>
      <SectionHeading title="Project details" />
      <ExecutionField
        label="Project name"
        value={draft.name}
        onChange={(name) => set({ name })}
        disabled={locked}
      />
      <ExecutionField
        label="Description"
        value={draft.description}
        onChange={(description) => set({ description })}
        multiline
        disabled={locked}
      />
      <PersonPicker
        label="Project owner"
        people={people}
        value={draft.ownerId}
        onChange={(ownerId) => set({ ownerId })}
        disabled={locked}
      />
      <ProjectTeamPicker
        people={people}
        value={draft.memberIds ?? []}
        onChange={(memberIds) => set({ memberIds })}
        disabled={locked}
      />
      <FilterBar
        label="Department"
        disabled={locked}
        value={draft.departmentId}
        options={[
          ...(work.me.role !== "head"
            ? [{ value: "", label: "No department" }]
            : []),
          ...departments.map((department) => ({
            value: department.id,
            label: department.name,
          })),
        ]}
        onChange={(departmentId) => set({ departmentId })}
      />
      <DeadlinePicker
        calendarOnly
        date={draft.dueDate}
        time=""
        timezone={work.company.timezone}
        label="Target date"
        dateLabel="Project target date"
        disabled={locked}
        onChange={({ date }) => set({ dueDate: date })}
      />
      <FilterBar
        label="Status"
        disabled={locked}
        value={draft.status}
        options={projectStatusOptions}
        onChange={(status) => set({ status })}
      />
      <ExecutionField
        label="Colour (hex)"
        value={draft.color}
        onChange={(color) => set({ color })}
        disabled={locked}
      />
      <SectionHeading
        title="New task defaults"
        description="Set the starting owner and review requirements for new project tasks."
      />
      <FilterBar
        label="Task owner default"
        disabled={locked}
        value={draft.taskOwnerPolicy}
        options={choices([
          ["actor", "Task creator"],
          ["project_owner", "Project owner"],
          ["fixed", "Selected person"],
        ])}
        onChange={(taskOwnerPolicy) => set({ taskOwnerPolicy })}
      />
      {draft.taskOwnerPolicy === "fixed" && (
        <PersonPicker
          label="Default task owner"
          people={people}
          value={draft.defaultTaskOwnerId}
          onChange={(defaultTaskOwnerId) => set({ defaultTaskOwnerId })}
          disabled={locked}
        />
      )}
      <PersonPicker
        label="Default independent reviewer"
        people={work.people}
        excludeIds={[independentOf]}
        value={draft.defaultReviewerId}
        allowNone
        disabled={locked}
        onChange={(defaultReviewerId) => set({ defaultReviewerId })}
      />
      <Action
        title="Require independent task review"
        selected={draft.defaultRequiresApproval}
        disabled={locked}
        onPress={() =>
          set({ defaultRequiresApproval: !draft.defaultRequiresApproval })
        }
      />
      <Action
        title={
          action.attempt ? "Retry same project creation" : "Create project"
        }
        primary
        busy={action.busy}
        disabled={!action.attempt && !valid}
        onPress={() => {
          void action
            .execute<{ id: string }>(
              "/projects",
              {
                ...draft,
                name: draft.name.trim(),
                defaultTaskOwnerId:
                  draft.taskOwnerPolicy === "fixed"
                    ? draft.defaultTaskOwnerId
                    : "",
              },
              "POST",
              () => {
                sent();
                retire(draft);
              },
            )
            .then((result) => onCreated(result.id))
            .catch(() => {});
        }}
      />
      <ExecutionAttempt action={action} />
    </Sheet>
  );
}
export function NativeImpact({ id }: { id: string }) {
  const q = useExecutionRead<TaskImpactView>(`/tasks/${id}/impact`);
  return (
    <Box style={copyStyle.stack}>
      <Text style={ui.title}>Dependency impact</Text>
      <ExecutionStatus query={q} />
      {q.data && (
        <>
          <Text style={copyStyle.text}>{q.data.notice}</Text>
          {q.data.nodes.map((n) => (
            <Box key={n.id}>
              <Text style={copyStyle.text}>
                {n.code} · {n.title}
              </Text>
              <Text style={copyStyle.text}>
                Original: {commitmentLabel(n.originalCommitment)}
              </Text>
              <Text style={copyStyle.text}>
                Current: {commitmentLabel(n.currentCommitment)}
              </Text>
            </Box>
          ))}
          {q.data.edges.map((e) => (
            <Text key={e.from + e.to}>
              {q.data!.nodes.find((n) => n.id === e.from)?.title} →{" "}
              {q.data!.nodes.find((n) => n.id === e.to)?.title}
            </Text>
          ))}
          <AttentionInbox sourceTaskId={id} />
        </>
      )}
    </Box>
  );
}
export function NativeSchedule({
  tasks,
  onDone,
  project,
  context,
  ready = true,
}: {
  tasks: WorkTask[];
  onDone?: () => void;
  project?: ExecutionProject;
  context?: ScheduleContext;
  ready?: boolean;
}) {
  const w = useWorkspace();
  const identity = tasks
    .map((t) => t.id)
    .sort()
    .join(":");
  const [inspectedContext, freezeContext] = useRamInput<
    ScheduleContext | undefined
  >("$schedule:" + identity, "context", context);
  const retireSchedule = useAuthoredRetirement("$schedule:" + identity);
  const preview = useExecutionMutation("schedule-preview:" + identity);
  const apply = useExecutionMutation("schedule-apply:" + identity);
  const [rows, setRows] = useRamInput<ScheduleChange[]>(
    "$schedule:" + identity,
    "rows",
    () =>
      tasks
        .filter((t) => !["done", "cancelled"].includes(t.status))
        .map((t) => ({
          taskId: t.id,
          version: t.version,
          startDate: t.startDate ?? "",
          dueDate: t.dueDate,
          deadlineMode: t.deadlineMode === "timed" ? "timed" : "all_day",
          dueAt: t.dueAt ?? "",
          dueTimezone: t.dueTimezone ?? "",
          reason: "",
        })),
  );
  const [selected, setSelected] = useRamInput<string[]>(
    "$schedule:" + identity,
    "selected",
    () => rows.map((r) => r.taskId),
  );
  const [proposalId, setProposalId] = useRamInput(
    "$schedule:" + identity,
    "proposal",
    "",
  );
  const [method, setMethod] = useRamInput<"manual" | "calendar_day_shift">(
    "$schedule:" + identity,
    "method",
    "manual",
  );
  const [offset, setOffset] = useRamInput(
    "$schedule:" + identity,
    "offset",
    "1",
  );
  const q = useExecutionRead<{ proposal: ScheduleProposalView }>(
    `/task-schedule/${proposalId}`,
    !!proposalId,
  );
  const [error, setError] = useState("");
  const [changed, setChanged] = useState(false);
  const sent = useUnsavedForm(changed || rows.some((r) => !!r.reason.trim()));
  const locked = preview.busy || !!preview.attempt;
  const freezeInspected = () => {
    setChanged(true);
    freezeContext(inspectedContext);
    setRows(rows);
  };
  const update = (id: string, key: keyof ScheduleChange, value: unknown) => {
    setChanged(true);
    freezeContext(inspectedContext);
    setRows((rows) =>
      rows.map((r) => (r.taskId === id ? { ...r, [key]: value } : r)),
    );
  };
  const scrubProposal = useEffectEvent(() => {
    preview.abandon();
    apply.abandon();
    clearConversationDrafts(
      w.company,
      w.session?.user.id ?? "",
      "$schedule:" + identity,
    );
    setProposalId("");
    setChanged(false);
    setError(notAvailableText);
  });
  useEffect(() => {
    if (q.denied) void Promise.resolve().then(() => scrubProposal());
  }, [q.denied]);
  async function run(fn: () => Promise<void>) {
    setError("");
    try {
      await fn();
    } catch {
      setError(
        "Inspect the current source and retry the same reviewed submission.",
      );
    }
  }
  return (
    <Box style={copyStyle.stack}>
      <Text style={ui.title}>Reviewed schedule</Text>
      <Text style={copyStyle.text}>
        Review original, current and proposed commitments. Cancel changes no
        tasks.
      </Text>
      {!proposalId && (
        <>
          <Action
            title={"Method: " + method}
            disabled={locked}
            onPress={() => {
              freezeInspected();
              setMethod(method === "manual" ? "calendar_day_shift" : "manual");
            }}
          />
          {method === "calendar_day_shift" && (
            <ExecutionField
              label="Signed company-calendar day offset"
              value={offset}
              onChange={(value) => {
                freezeInspected();
                setOffset(value);
              }}
              disabled={locked}
            />
          )}
          {rows.map((r) => {
            const t = tasks.find((t) => t.id === r.taskId);
            const canEditStart = canEditTaskDefinition(w.work?.me.id, t);
            return (
              <Box key={r.taskId}>
                <Action
                  title={
                    (selected.includes(r.taskId) ? "Selected: " : "Select: ") +
                    (ready ? (t?.title ?? "Task") : "Selected work")
                  }
                  disabled={locked}
                  onPress={() => {
                    freezeInspected();
                    setSelected((ids) =>
                      ids.includes(r.taskId)
                        ? ids.filter((id) => id !== r.taskId)
                        : [...ids, r.taskId],
                    );
                  }}
                />
                <Text style={copyStyle.text}>
                  Original:{" "}
                  {ready &&
                    commitmentLabel({
                      dueDate: t?.originalDueDate,
                      deadlineMode:
                        t?.originalDeadlineMode === "timed"
                          ? "timed"
                          : "all_day",
                      dueAt: t?.originalDueAt,
                      dueTimezone: t?.originalDueTimezone,
                    })}
                </Text>
                <Text style={copyStyle.text}>
                  Current:{" "}
                  {ready &&
                    commitmentLabel({
                      ...t,
                      deadlineMode:
                        t?.deadlineMode === "timed" ? "timed" : "all_day",
                    })}
                </Text>
                {method === "manual" && (
                  <>
                    <ExecutionField
                      label={
                        "Start date: " + (ready ? t?.title : "Selected work")
                      }
                      value={canEditStart ? r.startDate : (t?.startDate ?? "")}
                      onChange={(v) => update(r.taskId, "startDate", v)}
                      disabled={locked || !canEditStart}
                    />
                    <ScheduleDeadline
                      row={r}
                      disabled={locked}
                      onChange={(v) => {
                        setChanged(true);
                        freezeContext(inspectedContext);
                        setRows((rows) =>
                          rows.map((old) =>
                            old.taskId === r.taskId ? { ...old, ...v } : old,
                          ),
                        );
                      }}
                    />
                  </>
                )}
                <ExecutionField
                  label={"Reason: " + (ready ? t?.title : "Selected work")}
                  value={r.reason}
                  onChange={(v) => update(r.taskId, "reason", v)}
                  disabled={locked}
                  multiline
                />
              </Box>
            );
          })}
          <Action
            title={
              preview.attempt
                ? "Retry same schedule preview"
                : "Preview schedule"
            }
            disabled={
              !ready ||
              preview.busy ||
              !selected.length ||
              rows.some((r) => selected.includes(r.taskId) && !r.reason.trim())
            }
            primary
            onPress={() =>
              void run(async () => {
                const shifting = method === "calendar_day_shift";
                const delta = Number(offset);
                if (shifting && (!Number.isInteger(delta) || Math.abs(delta) > 366))
                  throw Error("Invalid offset");
                const changes = rows
                  .filter((r) => selected.includes(r.taskId))
                  .map((r) => {
                    const task = tasks.find((t) => t.id === r.taskId);
                    const canEditStart = canEditTaskDefinition(w.work?.me.id, task);
                    const startDate = canEditStart ? r.startDate : (task?.startDate ?? "");
                    if (!shifting) return { ...r, startDate };
                    if (r.deadlineMode === "timed" || !r.dueDate)
                      throw Error("Review timed and missing dates manually");
                    const shift = (date: string) => {
                      if (!date) return "";
                      const d = new Date(date + "T12:00:00Z");
                      d.setUTCDate(d.getUTCDate() + delta);
                      return d.toISOString().slice(0, 10);
                    };
                    return {
                      ...r,
                      startDate: canEditStart ? shift(startDate) : startDate,
                      dueDate: shift(r.dueDate),
                      dueAt: "",
                      dueTimezone: "",
                    };
                  });
                const ids = [
                  ...new Set(
                    tasks
                      .filter((t) => selected.includes(t.id))
                      .map((t) => t.projectId)
                      .filter(Boolean),
                  ),
                ];
                const projects =
                  inspectedContext?.projects ??
                  (await Promise.all(
                    ids.map(async (id) => {
                      const p =
                        project?.id === id
                          ? project
                          : (
                              await client.request<ProjectDetail>(
                                `/companies/${w.company}/projects/${id}`,
                              )
                            ).project;
                      if (!p) throw Error("Inspect the current project first.");
                      return { id: p.id, version: p.version };
                    }),
                  ));
                const result = await preview.execute<{
                  proposal: ScheduleProposalView;
                }>("/task-schedule/preview", {
                  method,
                  ...(method === "calendar_day_shift"
                    ? { dayOffset: Number(offset) }
                    : {}),
                  changes,
                  context: inspectedContext ?? { projects, milestones: [] },
                });
                setProposalId(result.proposal.id);
              })
            }
          />
        </>
      )}
      {!!proposalId && (
        <>
          <ExecutionStatus query={q} />
          {q.data && (
            <>
              <Text style={copyStyle.text}>
                Expires: {q.data.proposal.expiresAt}
              </Text>
              <Text style={copyStyle.text}>{q.data.proposal.notice}</Text>
              {q.data.proposal.rows.map((r) => (
                <Box key={r.taskId}>
                  <Text style={copyStyle.text}>{r.title}</Text>
                  <Text style={copyStyle.text}>
                    Original: {commitmentLabel(r.original)}
                  </Text>
                  <Text style={copyStyle.text}>
                    Before preview: {commitmentLabel(r.before)}
                  </Text>
                  <Text style={copyStyle.text}>
                    Current: {commitmentLabel(r.current)}
                  </Text>
                  <Text style={copyStyle.text}>
                    Proposed: {commitmentLabel(r.after)}
                  </Text>
                  <Text style={copyStyle.text}>Reason: {r.reason}</Text>
                </Box>
              ))}
              {q.data.proposal.advisories.map((a) => (
                <Text key={a}>{a}</Text>
              ))}
              {q.data.proposal.expired && (
                <Text style={copyStyle.text}>
                  This preview expired. Inspect and make a fresh preview.
                </Text>
              )}
              <Action
                title="Edit and create a fresh preview"
                disabled={!ready || apply.busy || !!apply.attempt}
                onPress={() => setProposalId("")}
              />
              <Action
                title={
                  apply.attempt
                    ? "Retry same schedule confirmation"
                    : "Confirm reviewed schedule"
                }
                disabled={
                  !ready ||
                  apply.busy ||
                  (q.data.proposal.expired && !apply.attempt)
                }
                primary
                onPress={() =>
                  void run(async () => {
                    await apply.execute(
                      "/task-schedule/apply",
                      {
                        proposalId: q.data!.proposal.id,
                        expectedProposalVersion: q.data!.proposal.version,
                      },
                      "POST",
                      () => {
                        sent();
                        retireSchedule({
                          rows,
                          selected,
                          proposal: proposalId,
                          method,
                          offset,
                        });
                      },
                    );
                    setChanged(false);
                    setProposalId("");

                    onDone?.();
                  })
                }
              />
            </>
          )}
        </>
      )}
      {!!error && <Text accessibilityRole="alert">{error}</Text>}
      <ExecutionAttempt action={preview} />
      <ExecutionAttempt action={apply} />
      <Action
        title="Cancel schedule review"
        disabled={!ready || preview.busy || apply.busy}
        onPress={onDone ?? (() => setProposalId(""))}
      />
    </Box>
  );
}
function ScheduleDeadline({
  row,
  onChange,
  disabled,
}: {
  row: ScheduleChange;
  onChange: (v: Partial<ScheduleChange>) => void;
  disabled: boolean;
}) {
  const [time, setTime] = useState(() =>
    row.deadlineMode === "timed"
      ? deadlineLocalTime(row.dueAt, row.dueTimezone || "Asia/Kolkata")
      : "",
  );
  const [instant, setInstant] = useState(row.dueAt);
  const w = useWorkspace();
  const zone = row.dueTimezone || w.work?.company.timezone || "Asia/Kolkata";
  function publish(date: string, time: string, instant: string, zone: string) {
    setTime(time);
    setInstant(instant);
    try {
      onChange(workDeadline(date, time, zone, instant));
    } catch {
      onChange({
        dueDate: date,
        deadlineMode: time ? "timed" : "all_day",
        dueTimezone: time ? zone : "",
        dueAt: "",
      });
    }
  }
  return (
    <Box style={copyStyle.stack}>
      <NativeDeadline
        timezone={zone}
        onTimezone={(zone) => publish(row.dueDate, time, "", zone)}
        date={row.dueDate}
        time={time}
        instant={instant}
        onChange={(v) => publish(v.date, v.time, v.instant, zone)}
        disabled={disabled}
      />
    </Box>
  );
}

export function NativeTemplates({
  task,
  onDone,
}: {
  task?: WorkTask;
  onDone?: () => void;
}) {
  const w = useWorkspace();
  const kind = task ? "checklist" : "task";
  const q = useExecutionRead<{ templates: TaskTemplateView[] }>(
    `/task-templates?kind=${kind}`,
  );
  const projects = useExecutionRead<{ projects: ExecutionProject[] }>(
    "/projects",
    !task,
  );
  const [selected, setSelected] = useRamInput(
    "$template:" + kind,
    "selected",
    "",
  );
  const source = useExecutionRead<{ template: TaskTemplateView }>(
    `/task-templates/${selected}`,
    !!selected,
  );
  const [project, setProject] = useRamInput("$template:" + kind, "project", "");
  const p = useExecutionRead<ProjectDetail>(`/projects/${project}`, !!project);
  const [anchor, setAnchor] = useRamInput("$template:" + kind, "anchor", () =>
    companyDate(new Date(), w.work?.company.timezone ?? "Asia/Kolkata"),
  );
  const [preview, setPreview] = useState<TemplatePreview>();
  const [fields, setFields] = useState<Record<string, unknown>>({});
  const [firstAnchor] = useState(() =>
    companyDate(new Date(), w.work?.company.timezone ?? "Asia/Kolkata"),
  );
  const sent = useUnsavedForm(
    anchor !== firstAnchor ||
      (!!preview && JSON.stringify(fields) !== JSON.stringify(preview.fields)),
  );
  const [error, setError] = useState("");
  const capture = useExecutionGuard(selected + ":" + project);
  const action = useExecutionMutation("template-apply:" + (task?.id ?? "new"));
  const [managing, setManaging] = useRamInput(
    "$template:" + kind,
    "managing",
    false,
  );
  const reviewedFields =
    (action.attempt?.payload.fields as Record<string, unknown>) ?? fields;
  const locked = action.busy || !!action.attempt;
  const scrubTemplate = useEffectEvent(() => {
    action.abandon();
    setPreview(undefined);
    setFields({});
    setManaging(false);
    clearConversationDrafts(
      w.company,
      w.session?.user.id ?? "",
      "$template-manage:" + (selected || kind),
    );
    clearConversationDrafts(
      w.company,
      w.session?.user.id ?? "",
      "$template:" + kind,
    );
    setError(notAvailableText);
    // The lists still name what was refused
    q.retry();
    if (p.denied) projects.retry();
  });
  useEffect(() => {
    if (source.denied || p.denied)
      void Promise.resolve().then(() => scrubTemplate());
  }, [source.denied, p.denied]);
  return (
    <Box style={copyStyle.stack}>
      <Text style={ui.title}>
        {task ? "Reusable checklist" : "Task templates"}
      </Text>
      <ExecutionStatus query={q} />
      {q.data?.templates.map((t) => (
        <Action
          key={t.id}
          title={t.name}
          selected={selected === t.id}
          disabled={locked}
          onPress={() => {
            setSelected(t.id);
            setPreview(undefined);
            setError("");
          }}
        />
      ))}
      {source.data && (
        <>
          <Text style={copyStyle.text}>{source.data.template.description}</Text>
          <Text style={copyStyle.text}>
            {source.data.template.defaults.checklist.join("\n")}
          </Text>
          {!task && (
            <>
              <Action
                title="Independent task"
                disabled={locked}
                selected={!project}
                onPress={() => setProject("")}
              />
              {projects.data?.projects.map((p) => (
                <Action
                  key={p.id}
                  title={"Project: " + p.name}
                  disabled={locked}
                  selected={project === p.id}
                  onPress={() => {
                    setProject(p.id);
                    setPreview(undefined);
                  }}
                />
              ))}
              <ExecutionField
                label="Explicit template anchor date"
                value={anchor}
                onChange={(v) => {
                  setAnchor(v);
                  setPreview(undefined);
                }}
                disabled={locked}
              />
              <Action
                title="Preview template"
                disabled={locked || (!!project && !p.ready)}
                onPress={() => {
                  const isCurrent = capture();
                  void client
                    .request<TemplatePreview>(
                      `/companies/${w.company}/task-templates/${selected}/preview`,
                      "POST",
                      {
                        expectedTemplateVersion: source.data!.template.version,
                        fields: {},
                        anchorDate: anchor,
                        projectId: project,
                        expectedProjectVersion: p.data?.project.version ?? 0,
                      },
                    )
                    .then((v) => {
                      if (!isCurrent()) return;
                      setPreview(v);
                      setFields(v.fields);
                      setError("");
                    })
                    .catch((e) => {
                      if (!isCurrent()) return;
                      setError(
                        "Unable to preview current template. Retry when connected.",
                      );
                      if (isRefused(e)) {
                        source.retry();
                        p.retry();
                      }
                    });
                }}
              />
            </>
          )}
          {task && task.status === "done" && (
            <Text style={copyStyle.text}>
              Accepted work must be reopened through its existing review
              workflow before changing structure.
            </Text>
          )}
          {source.data && (preview || task || action.attempt) && (
            <>
              <Text style={copyStyle.text}>
                Review concrete values before confirming.
              </Text>
              {preview?.unresolved.map((v) => (
                <Text key={v}>Required choice: {v}</Text>
              ))}
              {!task && (
                <>
                  <ExecutionField
                    label="Reviewed task title"
                    value={String(reviewedFields.title ?? "")}
                    disabled={locked}
                    onChange={(v) => setFields((f) => ({ ...f, title: v }))}
                  />
                  <PersonPicker
                    label="Reviewed owner"
                    people={w.work?.people ?? []}
                    value={String(reviewedFields.ownerId ?? "")}
                    onChange={(v) => setFields((f) => ({ ...f, ownerId: v }))}
                    disabled={locked}
                  />
                  <PersonPicker
                    label="Independent reviewer"
                    people={(w.work?.people ?? []).filter(
                      (p) => p.role !== "viewer",
                    )}
                    value={String(reviewedFields.reviewerId ?? "")}
                    excludeIds={[String(reviewedFields.ownerId ?? "")]}
                    allowNone
                    onChange={(v) =>
                      setFields((f) => ({ ...f, reviewerId: v }))
                    }
                    disabled={locked}
                  />
                  <ExecutionField
                    label="Reviewed all-day due date"
                    value={String(reviewedFields.dueDate ?? "")}
                    onChange={(v) =>
                      setFields((f) => ({
                        ...f,
                        dueDate: v,
                        deadlineMode: "all_day",
                        dueAt: "",
                        dueTimezone: "",
                      }))
                    }
                    disabled={locked}
                  />
                  <Text style={copyStyle.text}>
                    {reviewedFields.requiresApproval
                      ? "Independent review is required."
                      : "No independent approval required by these defaults."}
                  </Text>
                </>
              )}
              <Action
                title={
                  action.attempt
                    ? "Retry same template application"
                    : task
                      ? "Append fresh unchecked items"
                      : "Create reviewed task"
                }
                primary
                disabled={
                  action.busy ||
                  !source.ready ||
                  (task
                    ? task.status === "done"
                    : !reviewedFields.title ||
                      !reviewedFields.ownerId ||
                      (!!reviewedFields.requiresApproval &&
                        !reviewedFields.reviewerId))
                }
                onPress={() =>
                  void action
                    .execute(
                      task
                        ? `/tasks/${task.id}/checklists/apply`
                        : `/task-templates/${selected}/apply`,
                      task
                        ? {
                            templateId: selected,
                            version: task.version,
                            expectedTemplateVersion:
                              source.data!.template.version,
                          }
                        : {
                            anchorDate: anchor,
                            projectId: project,
                            expectedProjectVersion:
                              preview?.projectVersion ??
                              action.attempt?.payload.expectedProjectVersion,
                            expectedTemplateVersion:
                              preview?.templateVersion ??
                              action.attempt?.payload.expectedTemplateVersion,
                            fields,
                          },
                    )
                    .then(() => {
                      sent();
                      onDone?.();
                    })
                    .catch(() => {})
                }
              />
            </>
          )}
        </>
      )}
      {!!error && <Text accessibilityRole="alert">{error}</Text>}
      <ExecutionAttempt action={action} />
      <Action
        title={"Manage " + kind + " templates"}
        onPress={() => setManaging(true)}
      />
      {managing && (!selected || source.ready) && (
        <Sheet
          keyboard
          title="Template management"
          onClose={() => setManaging(false)}
        >
          <NativeTemplateForm
            kind={kind}
            template={source.data?.template}
            onDone={() => {
              setManaging(false);
              q.retry();
              source.retry();
            }}
          />
        </Sheet>
      )}
    </Box>
  );
}
function NativeTemplateForm({
  kind,
  template,
  onDone,
}: {
  kind: "task" | "checklist";
  template?: TaskTemplateView;
  onDone: () => void;
}) {
  const w = useWorkspace();
  const form = "$template-manage:" + (template?.id ?? kind);
  const { basis: version, freeze: freezeBasis } = useExecutionBasis(
    form,
    template?.version ?? 0,
  );
  const retire = useAuthoredRetirement(form);
  const action = useExecutionMutation(
    "template-form:" + (template?.id ?? kind),
  );
  const [name, setName] = useRamInput(form, "name", template?.name ?? "");
  const [description, setDescription] = useRamInput(
    form,
    "description",
    template?.description ?? "",
  );
  const [owner, setOwner] = useRamInput(
    form,
    "owner",
    template?.scopeOwnerId ?? w.session!.user.id,
  );
  const [department, setDepartment] = useRamInput(
    form,
    "department",
    template?.scopeDepartmentId ?? "",
  );
  const [lines, setLines] = useRamInput(
    form,
    "lines",
    template?.defaults.checklist.join("\n") ?? "",
  );
  const [title, setTitle] = useRamInput(
    form,
    "title",
    template?.defaults.title ?? "",
  );
  const [taskDescription, setTaskDescription] = useRamInput(
    form,
    "taskDescription",
    template?.defaults.description ?? "",
  );
  const [priority, setPriority] = useRamInput(
    form,
    "priority",
    template?.defaults.priority || "medium",
  );
  const [estimate, setEstimate] = useRamInput(
    form,
    "estimate",
    String(template?.defaults.estimatedHours ?? 0),
  );
  const [tags, setTags] = useRamInput(
    form,
    "tags",
    (template?.defaults.tags ?? []).join(", "),
  );
  const [status, setStatus] = useRamInput(
    form,
    "status",
    template?.defaults.status ?? "todo",
  );
  const [policy, setPolicy] = useRamInput(
    form,
    "policy",
    template?.defaults.ownerPolicy ?? "actor",
  );
  const [fixed, setFixed] = useRamInput(
    form,
    "fixed",
    template?.defaults.fixedOwnerId ?? "",
  );
  const [reviewer, setReviewer] = useRamInput(
    form,
    "reviewer",
    template?.defaults.reviewerId ?? "",
  );
  const [required, setRequired] = useRamInput(
    form,
    "required",
    template?.defaults.requiresApproval ?? false,
  );
  const [days, setDays] = useRamInput(
    form,
    "days",
    template?.defaults.relativeDueDays === undefined
      ? ""
      : String(template.defaults.relativeDueDays),
  );
  const defaults = template?.defaults;
  const sent = useUnsavedForm(
    JSON.stringify([
      name, description, owner, department, lines, title, taskDescription, priority,
      estimate, tags, status, policy, fixed, reviewer, required, days,
    ]) !==
      JSON.stringify([
        template?.name ?? "", template?.description ?? "",
        template?.scopeOwnerId ?? w.session!.user.id, template?.scopeDepartmentId ?? "",
        defaults?.checklist.join("\n") ?? "", defaults?.title ?? "",
        defaults?.description ?? "", defaults?.priority || "medium",
        String(defaults?.estimatedHours ?? 0), (defaults?.tags ?? []).join(", "),
        defaults?.status ?? "todo", defaults?.ownerPolicy ?? "actor",
        defaults?.fixedOwnerId ?? "", defaults?.reviewerId ?? "",
        defaults?.requiresApproval ?? false,
        defaults?.relativeDueDays === undefined ? "" : String(defaults.relativeDueDays),
      ]),
  );

  const done = () => {
    sent();
    onDone();
  };
  const locked = action.busy || !!action.attempt;
  const payload = (archived = false) => ({
    name,
    description,
    scopeOwnerId: owner,
    scopeDepartmentId: department,
    ...(template ? { version, archived } : { kind }),
    defaults:
      kind === "checklist"
        ? {
            checklist: lines
              .split("\n")
              .map((s) => s.trim())
              .filter(Boolean),
          }
        : {
            title,
            description: taskDescription,
            priority,
            estimatedHours: Number(estimate),
            tags: tags
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
            ownerPolicy: policy,
            fixedOwnerId: fixed,
            reviewerId: reviewer,
            requiresApproval: required,
            ...(days.trim() ? { relativeDueDays: Number(days) } : {}),
            checklist: lines
              .split("\n")
              .map((s) => s.trim())
              .filter(Boolean),
            status,
          },
  });
  return (
    <Box style={copyStyle.stack}>
      <Text style={copyStyle.text}>
        {template
          ? "Edit captured template version " + version
          : "New template"}
      </Text>
      <ExecutionField
        label="Template name"
        value={name}
        onChange={(v) => {
          freezeBasis();
          setName(v);
        }}
        disabled={locked}
      />
      <ExecutionField
        label="Template description"
        value={description}
        onChange={(v) => {
          freezeBasis();
          setDescription(v);
        }}
        disabled={locked}
      />
      <PersonPicker
        label="Template scope owner"
        people={w.work?.people ?? []}
        value={owner}
        onChange={(v) => {
          freezeBasis();
          setOwner(v);
        }}
        disabled={locked}
      />
      <Action
        title="No department scope"
        disabled={locked}
        onPress={() => {
          freezeBasis();
          setDepartment("");
        }}
      />
      {w.work?.departments.map((d) => (
        <Action
          key={d.id}
          title={"Scope department: " + d.name}
          selected={department === d.id}
          disabled={locked}
          onPress={() => {
            freezeBasis();
            setDepartment(d.id);
          }}
        />
      ))}
      <ExecutionField
        label="Checklist labels, one per line"
        value={lines}
        onChange={(v) => {
          freezeBasis();
          setLines(v);
        }}
        disabled={locked}
        multiline
      />
      {kind === "task" && (
        <>
          <ExecutionField
            label="Default task title"
            value={title}
            onChange={(v) => {
              freezeBasis();
              setTitle(v);
            }}
            disabled={locked}
          />
          <ExecutionField
            label="Default task description"
            value={taskDescription}
            onChange={(v) => {
              freezeBasis();
              setTaskDescription(v);
            }}
            disabled={locked}
            multiline
          />
          {["critical", "high", "medium", "low"].map((p) => (
            <Action
              key={p}
              title={"Default priority: " + p}
              selected={priority === p}
              disabled={locked}
              onPress={() => {
                freezeBasis();
                setPriority(p);
              }}
            />
          ))}
          <ExecutionField
            label="Default estimated hours"
            value={estimate}
            onChange={(v) => {
              freezeBasis();
              setEstimate(v);
            }}
            disabled={locked}
          />
          <ExecutionField
            label="Default tags, comma separated"
            value={tags}
            onChange={(v) => {
              freezeBasis();
              setTags(v);
            }}
            disabled={locked}
          />
          {(["todo", "backlog"] as const).map((v) => (
            <Action
              key={v}
              title={"Initial status: " + v}
              selected={status === v}
              disabled={locked}
              onPress={() => {
                freezeBasis();
                setStatus(v);
              }}
            />
          ))}
          {(
            ["actor", "fixed", "project_owner", "project_default"] as const
          ).map((p) => (
            <Action
              key={p}
              title={"Owner policy: " + p}
              selected={p === policy}
              disabled={locked}
              onPress={() => {
                freezeBasis();
                setPolicy(p);
              }}
            />
          ))}
          {policy === "fixed" && (
            <PersonPicker
              label="Fixed task owner"
              people={w.work?.people ?? []}
              value={fixed}
              onChange={(v) => {
                freezeBasis();
                setFixed(v);
              }}
              disabled={locked}
            />
          )}
          <PersonPicker
            label="Default independent reviewer"
            people={w.work?.people ?? []}
            value={reviewer}
            excludeIds={[fixed]}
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
          <ExecutionField
            label="Relative due days"
            value={days}
            onChange={(v) => {
              freezeBasis();
              setDays(v);
            }}
            disabled={locked}
          />
        </>
      )}
      <Action
        title={action.attempt ? "Retry same template save" : "Save template"}
        primary
        disabled={action.busy || !name.trim()}
        onPress={() =>
          void action
            .execute(
              template ? `/task-templates/${template.id}` : "/task-templates",
              payload(),
              template ? "PATCH" : "POST",
              () =>
                retire({
                  name,
                  description,
                  owner,
                  department,
                  lines,
                  title,
                  taskDescription,
                  priority,
                  estimate,
                  tags,
                  status,
                  policy,
                  fixed,
                  reviewer,
                  required,
                  days,
                  expectedBasis: version,
                }),
            )
            .then(done)
            .catch(() => {})
        }
      />
      {template && (
        <Action
          title="Archive template"
          disabled={locked}
          onPress={() =>
            void action
              .execute(`/task-templates/${template.id}`, payload(true), "PATCH")
              .then(done)
              .catch(() => {})
          }
        />
      )}
      <ExecutionAttempt action={action} />
    </Box>
  );
}
export function NativeProjectChoice({
  departmentId,
  value,
  onSelect,
  disabled,
}: {
  value: string;
  departmentId: string;
  onSelect: (p: ExecutionProject | null) => void;
  disabled: boolean;
}) {
  const w = useWorkspace();
  const q = useExecutionRead<{ projects: ExecutionProject[] }>("/projects");
  const [error, setError] = useState("");
  const capture = useExecutionGuard(JSON.stringify(["project-choice", departmentId, value, disabled]));
  const selection = useRef(0);
  return (
    <Box style={copyStyle.stack}>
      <Text style={copyStyle.text}>Selected project</Text>
      <ExecutionStatus query={q} />
      <Action
        title="No project"
        selected={!value}
        disabled={disabled}
        onPress={() => {
          selection.current++;
          setError("");
          onSelect(null);
        }}
      />
      {q.data?.projects?.filter((p) => p.departmentId === departmentId).map((p) => (
        <Action
          key={p.id}
          title={"Project: " + p.name}
          selected={p.id === value}
          disabled={disabled}
          onPress={() => {
            const generation = client.generation;
            const current = ++selection.current;
            const isCurrent = capture();
            void client
              .request<ProjectDetail>(
                `/companies/${w.company}/projects/${p.id}`,
              )
              .then((r) => {
                if (current === selection.current && generation === client.generation && isCurrent()) {
                  if (r.project.departmentId !== departmentId) {
                    setError("This project has moved. Refresh and select one in the expense department.");
                    return;
                  }
                  onSelect(r.project);
                  setError("");
                }
              })
              .catch((e) => {
                if (current !== selection.current || !isCurrent()) return;
                if (isRefused(e)) {
                  setError(notAvailableText);
                  q.retry();
                } else setError("Inspect current project access before choosing.");
              });
          }}
        />
      ))}
      {!!error && <Text accessibilityRole="alert">{error}</Text>}
    </Box>
  );
}
