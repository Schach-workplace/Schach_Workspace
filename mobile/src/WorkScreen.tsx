import { workFocusReasons } from "./workFocus";
import { emptyTaskFilters, filterTaskList, type TaskListFilters } from "../../shared/taskFilters";
import { NativeTemplates, NativeProjectChoice } from "./ExecutionControls";
import {
  useBusinessAttempt,
  beginAttempt,
  businessKey,
  markAttemptCommitted,
  retireAttempt,
  clearAttemptScope,
} from "./businessAttempts";
import { router } from "expo-router";
import DeadlinePicker from "./DeadlinePicker";
import TaskCsv from "./TaskCsv";
import PersonPicker from "./PersonPicker";
import { useRamInput } from "./ramInput";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { FlatList, Platform, RefreshControl, StyleSheet } from "react-native";
import { Pressable, Text, TextInput, Box } from "./GluestackUI";
import { Page, useWorkspace } from "./Workspace";
import { Action, Sheet, ui } from "./ConnectUI";
import { useFeedback } from "./feedback";
import { client } from "./client";
import {
  ScreenHeading,
  FilterBar,
  RecordCard,
  EmptyState,
  SectionHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
import {
  companyDate,
  DeadlineChoiceError,
  shiftDate,
  taskDueLabel,
  workDeadline,
} from "./workDates";
import { taskPriorityLabel, taskStatus } from "./taskPresentation";
import { copy as copyStyle } from "./copy";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";
type TaskComposerRequest = { company: string; onHandled: () => void };

export default function WorkScreen({ personal = false, form = "$work", taskComposerRequest }: {
  personal?: boolean;
  form?: string;
  taskComposerRequest?: TaskComposerRequest;
} = {}) {
  const w = useWorkspace();
  // Missing work can mean an outage/background clear, not a confirmed role change.
  const role = w.work?.me.role;
  const [lastRole, setLastRole] = useState(role);
  const [basis, setBasis] = useState(w.work?.readBasis);
  if (w.work?.readBasis && basis !== w.work.readBasis)
    setBasis(w.work.readBasis);
  if (role && role !== lastRole) setLastRole(role);
  return (
    <WorkView
      key={`${w.company}:${w.session?.user.id}:${w.policyEpoch}:${basis}:${lastRole}`}
      w={w}
      personal={personal}
      form={form}
      taskComposerRequest={taskComposerRequest}
    />
  );
}
function WorkView({ w, personal, form, taskComposerRequest }: {
  w: ReturnType<typeof useWorkspace>;
  personal: boolean;
  form: string;
  taskComposerRequest?: TaskComposerRequest;
}) {
  const feedback = useFeedback();
  const business = useBusinessAttempt<Record<string, unknown>>("task-create");
  const [templates, setTemplates] = useState(false);
  const [csv, setCsv] = useState(false);
  const [tools, setTools] = useState(false);
  const [ownedError, setOwnedError] = useRamInput(form, "ownedError", "");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [filterSheet, setFilterSheet] = useState(false);
  const [listFilters, setListFilters] = useState<TaskListFilters>(emptyTaskFilters);
  const [creating, setCreating, retireCreating, matchesCreating] = useRamInput(
    form,
    "creating",
    false,
  );
  const [title, setTitle, retireTitle, matchesTitle] = useRamInput(
    form,
    "title",
    "",
  );
  const [dueDate, setDate, retireDate, matchesDate] = useRamInput(
    form,
    "dueDate",
    "",
  );
  const [time, setTime, retireTime, matchesTime] = useRamInput(
    form,
    "time",
    "",
  );
  const [instant, setInstant, retireInstant, matchesInstant] = useRamInput(
    form,
    "instant",
    "",
  );
  const [reviewer, setReviewer, retireReviewer, matchesReviewer] = useRamInput(
    form,
    "reviewer",
    "",
  );
  const [owner, setOwner, retireOwner, matchesOwner] = useRamInput(
    form,
    "owner",
    w.session?.user.id ?? "",
  );
  const [projectId, setProjectId, retireProject, matchesProject] = useRamInput(
    form,
    "project",
    "",
  );
  const [required, setRequired, retireRequired, matchesRequired] = useRamInput(
    form,
    "required",
    false,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const frozen = busy || !!business.attempt;
  const pending = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const zone = w.work?.company.timezone || "Asia/Kolkata";
  const editable = !!w.work && w.work.me.role !== "viewer";
  const openRequestedForm = useEffectEvent(() => {
    if (editable && taskComposerRequest?.company === w.company) openCreate();
    taskComposerRequest?.onHandled();
  });
  const requested = !!taskComposerRequest;
  const accessReady = w.foreground && !!w.work;
  useEffect(() => {
    if (requested && accessReady) openRequestedForm();
  }, [requested, accessReady]);
  const actorId = w.session?.user.id ?? "";
  const allTasks = w.work?.tasks ?? [];
  const isMyTask = (task: (typeof allTasks)[number]) =>
    task.ownerId === actorId || task.reviewerId === actorId;
  const tasks = personal ? allTasks.filter(isMyTask) : allTasks;
  const filterCount = Object.values(listFilters).filter(Boolean).length;
  const matches = filterTaskList(tasks, { ...listFilters, search: query }, companyDate(new Date(), zone));
  const openTasks = matches.filter((task) => !["done", "cancelled"].includes(task.status));
  const awaitingReview = matches.filter((task) => task.status === "in_review");
  const views = [
    { value: "all", label: personal ? "All" : "All tasks", count: matches.length },
    { value: "open", label: "Open", count: openTasks.length },
    { value: "review", label: "Awaiting review", count: awaitingReview.length },
  ];
  const rows = filter === "all" ? matches : filter === "open" ? openTasks : filter === "review" ? awaitingReview : matches.filter(
    (t) =>
      filter === "focus" ? workFocusReasons(t, actorId, zone).length > 0 : isMyTask(t),
  );
  const updateListFilter = (key: keyof TaskListFilters, value: string) =>
    setListFilters((current) => ({ ...current, [key]: value }));
  const deadline = useMemo(() => {
    try {
      return {
        value: workDeadline(dueDate, time, zone, instant),
        error: "",
        choices: [] as string[],
      };
    } catch (e) {
      return {
        value: null,
        error: (e as Error).message,
        choices: e instanceof DeadlineChoiceError ? e.candidates : [],
      };
    }
  }, [dueDate, time, zone, instant]);
  async function pullToRefresh() {
    setRefreshing(true);
    try {
      await w.refresh("tasks");
    } catch (e) {
      w.setError((e as Error).message);
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }
  async function run(action: () => Promise<void>) {
    if (pending.current || !editable) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch {
      if (alive.current) {
        const message =
          "The result is unknown. Retry this same submission when connected.";
        setError(message);
        setOwnedError(message);
        w.setError(message);
        feedback(message, "warning");
      }
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function openCreate() {
    if (!dueDate) setDate(companyDate(new Date(), zone));
    setError("");
    setCreating(true);
  }
  function create() {
    if (!title.trim() || !deadline.value || !w.work) return;
    const generation = client.generation;
    void run(async () => {
      const input = {
        title: title.trim(),
        description: "",
        ownerId: owner,
        projectId,
        departmentId: w.work!.me.departmentId,
        reviewerId: reviewer,
        requiresApproval: required || !!reviewer,
        ...deadline.value,
        recurrence: "none",
        priority: "medium",
        status: "todo",
        startDate: "",
        estimatedHours: 0,
        tags: [],
        checklist: [],
        dependencies: [],
        collaborators: [],
      };
      const attempt =
        business.attempt ?? beginAttempt(business.scope, input, businessKey());
      if (attempt.state === "committed") {
        retireAttempt(business.scope, attempt.retryKey);
        await w.refresh("tasks");
        return;
      }
      const result = await client.request<{ id: string }>(
        `/companies/${w.company}/tasks`,
        "POST",
        { ...attempt.payload, retryKey: attempt.retryKey },
      );
      if (client.generation !== generation) return;
      markAttemptCommitted(business.scope, attempt.retryKey, {
        ids: [result.id],
      });
      retireAttempt(business.scope, attempt.retryKey);
      if (ownedError)
        w.setError((current) => (current === ownedError ? "" : current));
      setOwnedError("");
      if (
        matchesTitle() &&
        matchesDate() &&
        matchesTime() &&
        matchesInstant() &&
        matchesReviewer() &&
        matchesCreating() &&
        matchesOwner() &&
        matchesProject() &&
        matchesRequired()
      ) {
        retireTitle();
        retireDate();
        retireTime();
        retireInstant();
        retireReviewer();
        retireCreating();
        retireOwner();
        retireProject();
        retireRequired();
      }
      try {
        await w.refresh("tasks");
        feedback("Task created.");
      } catch {
        feedback("Task created. Refresh to see it in the list.", "warning");
      }
    });
  }
  return (
    <Page scroll={false}>
      <FlatList
        testID="workspace-task-list"
        data={rows}
        keyExtractor={(t) => t.id}
        contentContainerStyle={mobileUI.listContent}
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} />
        }
        ListHeaderComponent={
          <Box style={copyStyle.stack}>
            <ScreenHeading
              title={personal ? "My work" : "All tasks"}
              action={
                editable ? (
                  <Action title="New task" primary onPress={openCreate} />
                ) : undefined
              }
            />
            <Box style={{ gap: space.xs }}>
              <Text accessible={false} style={mobileUI.filterLabel}>Search tasks</Text>
              <TextInput
                placeholderTextColor={colors.secondary}
                accessibilityLabel="Search tasks"
                placeholder="Search by title, code or tag"
                returnKeyType="search"
                autoCorrect={false}
                value={query}
                onChangeText={setQuery}
                style={[ui.input, { marginVertical: 0 }]}
              />
            </Box>
            <Box style={workStyles.views}>
              {views.map((view) => (
                <TaskViewCard
                  key={view.value}
                  label={view.label}
                  count={view.count}
                  selected={filter === view.value}
                  onPress={() => setFilter(view.value)}
                />
              ))}
            </Box>
            <Box style={workStyles.filters}>
              {!personal && <Action title="My work" selected={filter === "mine"} onPress={() => setFilter("mine")} />}
              <Action title="Focus" selected={filter === "focus"} onPress={() => setFilter("focus")} />
              <Action title={filterCount ? `Filters (${filterCount})` : "Filters"} onPress={() => setFilterSheet(true)} />
              <Action title="Work tools" onPress={() => setTools(true)} />
            </Box>
            {filter === "focus" && (
              <Text style={ui.subtitle}>
                Your open tasks and work that is blocked, awaiting review, due today or overdue.
              </Text>
            )}
            <Text style={mobileUI.filterLabel} accessibilityLiveRegion="polite">
              {rows.length} {rows.length === 1 ? "task" : "tasks"}
            </Text>
          </Box>
        }
        ListEmptyComponent={
          !w.work ? (
            w.error ? (
              <EmptyState
                title="Work is temporarily unavailable"
                description="Refresh to check your current tasks."
                action={
                  <Action
                    title="Refresh work"
                    busy={refreshing}
                    onPress={() => void pullToRefresh()}
                  />
                }
              />
            ) : (
              <Text style={ui.subtitle} accessibilityRole="progressbar">
                Checking current work access…
              </Text>
            )
          ) : tasks.length === 0 ? (
            <EmptyState
              title="No tasks yet"
              description={
                editable
                  ? "Create a task to make a new commitment."
                  : "Tasks you can access will appear here."
              }
            />
          ) : (
            <EmptyState
              title="No work matches these filters."
              description="Try another status or change your search."
            />
          )
        }
        renderItem={({ item: t }) => {
          const status = taskStatus(t.status);
          const deadline = taskDueLabel(t, zone);
          const reasons = workFocusReasons(t, actorId, zone);
          const due = reasons.find((reason) => reason === "Overdue" || reason === "Deadline passed" || reason === "Due today");
          const priority = t.priority === "critical" || t.priority === "high" ? `${taskPriorityLabel(t.priority)} priority` : undefined;
          const details = [
            deadline === "No deadline" ? deadline : `${due ? `${due} · ` : "Due "}${deadline}`,
            priority,
            ...(filter === "focus"
              ? reasons.filter((reason) => reason !== due && reason !== status.label)
              : []),
          ].filter(Boolean);
          return (
            <RecordCard
              title={t.title}
              label={[`Open: ${t.title}`, status.label, t.code, ...details].filter(Boolean).join(". ")}
              accessibilityHint="Opens task details"
              status={status.label}
              statusTone={status.tone}
              reference={t.code}
              detail={details.join(" · ")}
              onPress={() => {
                setError("");
                router.push({
                  pathname: "/task/[id]",
                  params: { id: t.id, company: w.company },
                });
              }}
            />
          );
        }}
      />
      {filterSheet && (
        <Sheet title="Filter tasks" onClose={() => setFilterSheet(false)}>
          <FilterBar label="Department" value={listFilters.departmentId} options={[{ value: "", label: "All departments" }, ...(w.work?.departments ?? []).map((item) => ({ value: item.id, label: item.name }))]} onChange={(value) => updateListFilter("departmentId", value)} />
          <FilterBar label="Project" value={listFilters.projectId} options={[{ value: "", label: "All projects" }, ...(w.work?.projects ?? []).map((item) => ({ value: item.id, label: item.name }))]} onChange={(value) => updateListFilter("projectId", value)} />
          <PersonPicker label="Accountable owner" people={w.work?.people ?? []} value={listFilters.ownerId} onChange={(value) => updateListFilter("ownerId", value)} />
          {!!listFilters.ownerId && <Action title="All owners" onPress={() => updateListFilter("ownerId", "")} />}
          <FilterBar label="Status" value={listFilters.status} options={[{ value: "", label: "All statuses" }, ...["backlog", "todo", "in_progress", "blocked", "in_review", "done", "cancelled"].map((value) => ({ value, label: taskStatus(value).label }))]} onChange={(value) => updateListFilter("status", value)} />
          <FilterBar label="Priority" value={listFilters.priority} options={[{ value: "", label: "All priorities" }, ...["Critical", "High", "Medium", "Low"].map((label) => ({ value: label.toLowerCase(), label }))]} onChange={(value) => updateListFilter("priority", value)} />
          <FilterBar label="Deadline" value={listFilters.due} options={[{ value: "", label: "Any deadline" }, { value: "overdue", label: "Overdue" }, { value: "today", label: "Due today" }, { value: "soon", label: "Due in 7 days" }, { value: "none", label: "No deadline" }]} onChange={(value) => updateListFilter("due", value)} />
          <Action title="Clear filters" disabled={!filterCount} onPress={() => setListFilters(emptyTaskFilters)} />
          <Action title="Show tasks" primary onPress={() => setFilterSheet(false)} />
        </Sheet>
      )}
      {tools && (
        <Sheet title="Work tools" onClose={() => setTools(false)}>
          <Action
            title="Planning"
            onPress={() => {
              setTools(false);
              router.push({
                pathname: "/planning",
                params: { company: w.company },
              });
            }}
          />
          <Action
            title="Measured outcomes"
            onPress={() => {
              setTools(false);
              router.push({
                pathname: "/goals",
                params: { company: w.company },
              });
            }}
          />
          <Action
            title="Deadline agenda"
            onPress={() => {
              setTools(false);
              router.push({
                pathname: "/calendar",
                params: { company: w.company },
              });
            }}
          />
          {!!w.work && (
            <Action
              title="Tasks CSV"
              onPress={() => {
                setTools(false);
                setCsv(true);
              }}
            />
          )}
        </Sheet>
      )}
      {csv && !!w.work && (
        <TaskCsv tasks={rows} onClose={() => setCsv(false)} />
      )}
      {templates && editable && (
        <Sheet
          keyboard
          title="Task templates"
          onClose={() => setTemplates(false)}
        >
          <NativeTemplates
            onDone={() => {
              setTemplates(false);
              setCreating(false);
            }}
          />
        </Sheet>
      )}
      {creating && editable && (
        <Sheet
          title="New commitment"
          onClose={() => {
            if (!pending.current) setCreating(false);
          }}
          keyboard
          busy={busy}
        >
          {!!business.attempt && (
            <StatusNotice tone="error">
              The previous request may already have created work. Retry its
              frozen details, or deliberately abandon it before authoring
              another task.
            </StatusNotice>
          )}
          {!!business.attempt && (
            <Action
              title="Abandon retry; prior work may exist"
              disabled={busy}
              onPress={() => clearAttemptScope(business.scope)}
            />
          )}
          <SectionHeading title="Task details" />
          <Text style={copyStyle.text}>Task title</Text>
          <TextInput
            placeholderTextColor={colors.secondary}
            accessibilityLabel="Task title"
            placeholder="What needs to be delivered?"
            editable={!frozen}
            maxLength={240}
            value={title}
            onChangeText={setTitle}
            style={ui.input}
          />
          <Action
            title="Choose task template"
            disabled={frozen}
            onPress={() => setTemplates(true)}
          />
          <NativeProjectChoice
            value={projectId}
            disabled={frozen}
            onSelect={(p) => {
              setProjectId(p?.id ?? "");
              setOwner(
                p?.taskOwnerPolicy === "fixed"
                  ? p.defaultTaskOwnerId
                  : p?.taskOwnerPolicy === "project_owner"
                    ? p.ownerId
                    : w.session!.user.id,
              );
              setReviewer(p?.defaultReviewerId ?? "");
              setRequired(p?.defaultRequiresApproval ?? false);
            }}
          />
          <PersonPicker
            label="Accountable owner"
            people={w.work?.people ?? []}
            value={owner}
            onChange={setOwner}
            disabled={frozen}
          />
          <SectionHeading title="Schedule" />
          <DeadlinePicker
            date={dueDate}
            time={time}
            timezone={zone}
            disabled={frozen}
            onChange={(v) => {
              setDate(v.date);
              setTime(v.time);
              setInstant("");
            }}
          />
          <Box style={[ui.row, { flexWrap: "wrap" }]}>
            {[
              [0, "Today"],
              [1, "Tomorrow"],
              [7, "In a week"],
            ].map(([days, label]) => (
              <Action
                key={label}
                title={String(label)}
                disabled={frozen}
                onPress={() => {
                  setDate(
                    shiftDate(companyDate(new Date(), zone), Number(days)),
                  );
                  setInstant("");
                }}
              />
            ))}
          </Box>
          {!!deadline.error && (
            <StatusNotice tone="error">{deadline.error}</StatusNotice>
          )}
          {deadline.choices.map((at) => (
            <Action
              key={at}
              disabled={frozen}
              title={
                "Use " +
                new Intl.DateTimeFormat("en", {
                  timeZone: zone,
                  hour: "2-digit",
                  minute: "2-digit",
                  timeZoneName: "shortOffset",
                }).format(new Date(at))
              }
              onPress={() => setInstant(at)}
            />
          ))}
          <Surface>
            <SectionHeading title="Review" />
            <PersonPicker
              departmentNames={Object.fromEntries(
                (w.work?.departments ?? []).map((d) => [d.id, d.name]),
              )}
              label="Reviewer"
              people={w.work?.people ?? []}
              value={reviewer}
              excludeIds={[owner]}
              allowNone
              onChange={setReviewer}
              disabled={frozen}
            />
            <Action
              title={
                required
                  ? "Independent approval required"
                  : "Require independent approval"
              }
              selected={required}
              disabled={frozen}
              onPress={() => setRequired((v) => !v)}
            />
          </Surface>
          {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
          <Action
            title={
              busy
                ? "Submitting…"
                : business.attempt
                  ? "Retry same submission"
                  : "Create task"
            }
            primary
            busy={busy}
            disabled={
              busy ||
              !title.trim() ||
              !deadline.value ||
              !owner ||
              (required && !reviewer)
            }
            onPress={create}
          />
        </Sheet>
      )}
    </Page>
  );
}

function TaskViewCard({ label, count, selected, onPress }: {
  label: string;
  count: number;
  selected: boolean;
  onPress: () => void;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityValue={{ text: `${count} ${count === 1 ? "task" : "tasks"}` }}
      accessibilityState={{ selected }}
      aria-pressed={Platform.OS === "web" ? selected : undefined}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        workStyles.viewCard,
        selected && workStyles.selectedView,
        pressed && mobileUI.pressed,
        focused && workStyles.focusedView,
      ]}
    >
      <Text style={[workStyles.viewCount, selected && workStyles.selectedCount]}>{count}</Text>
      <Text style={workStyles.viewLabel}>{label}</Text>
    </Pressable>
  );
}

const workStyles = StyleSheet.create({
  views: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  viewCard: {
    flexBasis: 84,
    flexGrow: 1,
    maxWidth: "100%",
    minHeight: metrics.touch,
    gap: space.xs,
    padding: space.md,
    backgroundColor: colors.surface,
    borderRadius: metrics.panelRadius,
    borderWidth: 1,
    borderColor: colors.controlBorder,
  },
  selectedView: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  selectedCount: { color: colors.accent },
  focusedView: { outlineWidth: 2, outlineStyle: "solid", outlineColor: colors.focus, outlineOffset: 1 },
  viewCount: { fontSize: typeScale.heading, fontWeight: "700", color: colors.text, fontVariant: ["tabular-nums"] },
  viewLabel: { color: colors.text, fontSize: typeScale.meta, lineHeight: leading.meta, fontWeight: "700" },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
