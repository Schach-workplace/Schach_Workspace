import { workFocusReasons } from "./workFocus";
import { compareTasks, emptyTaskFilters, filterTaskList, taskSortOptions, type TaskListFilters, type TaskSort } from "../../shared/taskFilters";
import { NativeTemplates } from "./ExecutionControls";
import { useExecutionGuard, type ProjectDetail } from "./execution";
import {
  useBusinessAttempt,
  beginAttempt,
  businessKey,
  markAttemptCommitted,
  retireAttempt,
  clearAttemptScope,
} from "./businessAttempts";
import { router } from "expo-router";
import TaskCreateFields from "./TaskCreateFields";
import { newTaskDraft, projectAssignment, taskCreateDeadline, taskCreateHint, taskCreatePayload, type TaskCreateDraft } from "./taskCreateModel";
import { canEditTask } from "./taskCollaboration";
import TaskCsv from "./TaskCsv";
import PersonPicker from "./PersonPicker";
import { useRamInput } from "./ramInput";
import { useUnsavedForm } from "./features/shell/unsavedForm";
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { FlatList, Platform, RefreshControl, StyleSheet } from "react-native";
import { Pressable, Text, TextInput, Box } from "./GluestackUI";
import { Page, useWorkspace, type WorkTask } from "./Workspace";
import { Action, Sheet, ui } from "./ConnectUI";
import { useFeedback } from "./feedback";
import { client } from "./client";
import {
  ScreenHeading,
  FilterBar,
  RecordCard,
  EmptyState,
  StatusNotice,
  mobileUI,
} from "./MobileUI";
import {
  companyDate,
  taskDueLabel,
} from "./workDates";
import { taskPriorityLabel, taskStatus } from "./taskPresentation";
import { copy as copyStyle } from "./copy";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";
import { confirmAction } from "./confirmAction";
type TaskComposerRequest = { company: string; project?: string; onHandled: () => void };
const lanes = ["backlog", "todo", "in_progress", "blocked", "in_review", "done", "cancelled"];

export default function WorkScreen({ personal = false, form = "$work", taskComposerRequest, headerSupplement }: {
  personal?: boolean;
  form?: string;
  taskComposerRequest?: TaskComposerRequest;
  headerSupplement?: ReactNode;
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
      headerSupplement={headerSupplement}
    />
  );
}
function WorkView({ w, personal, form, taskComposerRequest, headerSupplement }: {
  w: ReturnType<typeof useWorkspace>;
  personal: boolean;
  form: string;
  taskComposerRequest?: TaskComposerRequest;
  headerSupplement?: ReactNode;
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
  const [sort, setSort] = useState<TaskSort>("deadline");
  const [board, setBoard] = useState(false);
  const [lane, setLane] = useState("todo");
  const [moveTarget, setMoveTarget] = useState<WorkTask | null>(null);
  const [moving, setMoving] = useState(false);
  const pendingMove = useRef(false);
  const [creating, setCreating, retireCreating, matchesCreating] = useRamInput(
    form,
    "creating",
    false,
  );
  const [draft, setDraft, retireDraft, matchesDraft] = useRamInput<TaskCreateDraft | null>(form, "task-creation", null);
  // A draft that was only opened is not typed. Without the workspace that is not known, so it counts.
  const draftTyped = useMemo(
    () => !!draft && (!w.work || JSON.stringify(draft) !== JSON.stringify(newTaskDraft(w.work))),
    [draft, w.work],
  );
  const draftSent = useUnsavedForm(draftTyped);
  const updateDraft = (change: Partial<TaskCreateDraft>) => {
    if (draft) setDraft((current) => ({ ...(current ?? draft), ...change }));
  };
  const [openDropdown, setOpenDropdown] = useState("");
  const [projectLoading, setProjectLoading] = useState(false);
  const captureProject = useExecutionGuard(form);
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
    if (editable && taskComposerRequest?.company === w.company) {
      const project = taskComposerRequest.project;
      if (project) void openForProject(project);
      else openCreate();
    }
    taskComposerRequest?.onHandled();
  });
  const requested = !!taskComposerRequest;
  const accessReady = w.foreground && !!w.work;
  useEffect(() => {
    if (requested && accessReady) openRequestedForm();
  }, [requested, accessReady]);
  const actorId = w.session?.user.id ?? "";
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!w.foreground) return;
    let active = true;
    void Promise.resolve().then(() => { if (active) setNow(new Date()); });
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => { active = false; clearInterval(timer); };
  }, [w.foreground]);
  const filterCount = Object.values(listFilters).filter(Boolean).length;
  const people = useMemo(() => new Map(w.work?.people.map(p => [p.id, p.name])), [w.work?.people]);
  const { tasks, views, rows } = useMemo(() => {
    const allTasks = w.work?.tasks ?? [];
    const isMyTask = (task: WorkTask) => task.ownerId === actorId || task.reviewerId === actorId;
    const tasks = personal ? allTasks.filter(isMyTask) : allTasks;
    const matches = filterTaskList(tasks, { ...listFilters, search: query }, companyDate(now, zone), now.getTime())
      .sort((a, b) => compareTasks(sort, a, b));
    const open = matches.filter(task => task.status !== "done" && task.status !== "cancelled");
    const review = matches.filter(task => task.status === "in_review");
    const views = [
      { value: "all", label: personal ? "All" : "All tasks", count: matches.length },
      { value: "open", label: "Open", count: open.length },
      { value: "review", label: "Awaiting review", count: review.length },
    ];
    const rows = filter === "all" ? matches : filter === "open" ? open : filter === "review" ? review
      : filter === "focus" ? open.filter(t => workFocusReasons(t, actorId, zone, now).length > 0)
      : matches.filter(isMyTask);
    return { tasks, views, rows };
  }, [w.work?.tasks, actorId, personal, listFilters, query, now, zone, sort, filter]);
  const displayed = board ? rows.filter((task) => task.status === lane) : rows;
  const canMove = (task: WorkTask) => w.foreground && !!w.work && canEditTask(w.work, task);
  function openTask(task: WorkTask) {
    router.push({ pathname: "/task/[id]", params: { id: task.id, company: w.company } });
  }
  async function moveTask(task: WorkTask, status: string) {
    if (pendingMove.current || !canMove(task) || task.status === status) return;
    if (status === "blocked" || (status === "done" && task.requiresApproval) || status === "in_review") {
      setMoveTarget(null);
      feedback(status === "blocked"
        ? "Add the blocker reason in task details."
        : "Use the review controls in task details.", "warning");
      openTask(task);
      return;
    }
    const current = captureProject();
    pendingMove.current = true;
    setMoving(true);
    try {
      if (task.status === "done") {
        const approved = await confirmAction({
          title: "Reopen accepted work?",
          description: `Move this task to ${taskStatus(status).label}.`,
          confirmLabel: "Reopen task",
        });
        if (!approved) return;
      }
      if (!current()) return;
      await client.request(`/companies/${encodeURIComponent(w.company)}/tasks/${encodeURIComponent(task.id)}`,
        "PATCH", { status, version: task.version });
      if (!current()) return;
      setMoveTarget(null);
      feedback("Task moved.");
      await w.refresh("tasks");
    } catch (error) {
      if (current()) feedback((error as Error).message, "error");
    } finally {
      pendingMove.current = false;
      if (alive.current) setMoving(false);
    }
  }
  const updateListFilter = (key: keyof TaskListFilters, value: string) =>
    setListFilters((current) => ({ ...current, [key]: value }));
  const deadline = useMemo(() => draft ? taskCreateDeadline(draft, zone) : null, [draft, zone]);
  const createHint = draft ? taskCreateHint(draft, deadline?.value ?? null) : "";
  const finalOwner = draft && w.work?.people.find((person) => person.id === draft.ownerId && person.active);
  const canSubmit = !busy && !projectLoading && !openDropdown && (!!business.attempt || !createHint);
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
    if (!draft && w.work) setDraft(newTaskDraft(w.work));
    setOpenDropdown("");
    setError("");
    setCreating(true);
  }
  async function openForProject(id: string) {
    if (!w.work) return;
    if (frozen || projectLoading) {
      w.setError("Finish or recover the current task submission before changing projects.");
      return;
    }
    const base = draft ?? newTaskDraft(w.work);
    if (base.projectId === id) {
      openCreate();
      return;
    }
    const fields = await projectDraftFields(id, base);
    if (!fields) return;
    setDraft((current) => ({ ...(current ?? base), ...fields }));
    setOpenDropdown("");
    setCreating(true);
  }
  async function selectProject(id: string) {
    if (!w.work || !draft || frozen || projectLoading || id === draft.projectId) return;
    setError("");
    if (!id) {
      updateDraft(projectAssignment(draft, w.work));
      return;
    }
    const fields = await projectDraftFields(id, draft);
    if (fields) updateDraft(fields);
  }
  async function projectDraftFields(id: string, base: TaskCreateDraft): Promise<Partial<TaskCreateDraft> | undefined> {
    const work = w.work;
    if (!work) return;
    const isCurrent = captureProject();
    const generation = client.generation;
    setProjectLoading(true);
    try {
      const { project } = await client.request<ProjectDetail>(
        `/companies/${w.company}/projects/${encodeURIComponent(id)}`,
      );
      if (!isCurrent() || client.generation !== generation) return;
      return projectAssignment(base, work, project);
    } catch {
      if (isCurrent() && client.generation === generation) {
        const message = "Could not load the selected project. Choose it again.";
        if (creating) setError(message);
        else w.setError(message);
      }
    } finally {
      if (alive.current) setProjectLoading(false);
    }
  }
  function create() {
    if (!canSubmit || !w.work || !draft || !deadline) return;
    const generation = client.generation;
    void run(async () => {
      const input = taskCreatePayload(draft, deadline.value);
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
      if (matchesDraft() && matchesCreating()) {
        draftSent();
        retireDraft();
        retireCreating();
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
        data={displayed}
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
          <Box style={workStyles.formGroup}>
            <ScreenHeading
              title={personal ? "My work" : "All tasks"}
              action={
                <Box style={workStyles.filters}>
                  <Action title="Projects" variant="tertiary" onPress={() => router.push({
                    pathname: "/(tabs)/project-list", params: { company: w.company },
                  })} />
                  {editable && <Action title="New task" primary onPress={openCreate} />}
                </Box>
              }
            />
            {headerSupplement}
            <Box style={{ gap: space.xs }}>
              <Text accessible={false} style={mobileUI.filterLabel}>Search tasks</Text>
              <TextInput
                placeholderTextColor={colors.secondary}
                accessibilityLabel="Search tasks"
                placeholder="Title, code or tag"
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
              {filter === "focus" && <Action title="Focus" selected onPress={() => setFilter("all")} />}
              <Action title={filterCount ? `Filters (${filterCount})` : "Filters"} onPress={() => setFilterSheet(true)} />
              <Action title="Work tools" expanded={tools} variant="tertiary" onPress={() => setTools(true)} />
            </Box>
            {filter === "focus" && (
              <Text style={ui.subtitle}>
                Your open tasks and work that is blocked, awaiting review, due today or overdue.
              </Text>
            )}
            {board && (
              <FilterBar label="Board lanes" value={lane} onChange={setLane} options={lanes.map((value) => ({
                value,
                label: `${taskStatus(value).label} · ${rows.filter((task) => task.status === value).length}`,
              }))} />
            )}
            <Text style={mobileUI.filterLabel} accessibilityLiveRegion="polite">
              {displayed.length} {displayed.length === 1 ? "task" : "tasks"}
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
          const reasons = workFocusReasons(t, actorId, zone, now);
          const due = reasons.find((reason) => reason === "Overdue" || reason === "Deadline passed" || reason === "Due today");
          const priority = t.priority === "critical" || t.priority === "high" ? `${taskPriorityLabel(t.priority)} priority` : undefined;
          const details = [
            deadline === "No deadline" ? deadline : `${due ? `${due} · ` : "Due "}${deadline}`,
            priority,
            t.ownerId === actorId ? "You" : people.get(t.ownerId),
            ...(filter === "focus"
              ? reasons.filter((reason) => reason !== due && reason !== status.label)
              : []),
          ].filter(Boolean);
          return (
            <Box>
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
                openTask(t);
              }}
            />
            {board && canMove(t) && (
              <Action title="Move task" accessibilityLabel={`Move ${t.title}`} onPress={() => setMoveTarget(t)} />
            )}
            </Box>
          );
        }}
      />
      {moveTarget && canMove(moveTarget) && !!w.work?.tasks.some((task) => task.id === moveTarget.id) && (
        <Sheet title="Move task" busy={moving} onClose={() => setMoveTarget(null)}>
          <Text style={copyStyle.text}>{moveTarget.title}</Text>
          <FilterBar label="New status" value={moveTarget.status} disabled={moving}
            options={lanes.map((value) => ({ value, label: taskStatus(value).label }))}
            onChange={(status) => void moveTask(moveTarget, status)} />
        </Sheet>
      )}
      {filterSheet && (
        <Sheet title="Filter tasks" onClose={() => setFilterSheet(false)}>
          <FilterBar label="Sort tasks" value={sort} options={taskSortOptions} onChange={(value) => {
            const choice = taskSortOptions.find((entry) => entry.value === value);
            if (choice) setSort(choice.value);
          }} />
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
          <Text style={mobileUI.filterLabel}>Task view</Text>
          <Box style={workStyles.filters}>
            <Action title="List" selected={!board} onPress={() => { setBoard(false); setTools(false); }} />
            <Action title="Board" selected={board} onPress={() => { setBoard(true); setTools(false); }} />
            <Action title="Focus" selected={filter === "focus"} onPress={() => {
              setFilter("focus");
              setBoard(false);
              setTools(false);
            }} />
          </Box>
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
      {creating && editable && draft && deadline && (
        <Sheet
          title="New task"
          onClose={() => {
            setOpenDropdown("");
            if (!pending.current) setCreating(false);
          }}
          onBack={() => {
            if (openDropdown) setOpenDropdown("");
            else if (!pending.current) setCreating(false);
          }}
          keyboard
          busy={busy || projectLoading}
          footer={
            <Box style={workStyles.formGroup}>
              {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
              {projectLoading && <Text style={mobileUI.secondary}>Loading project defaults…</Text>}
              {!business.attempt && !projectLoading && !createHint && finalOwner && (
                <Text style={mobileUI.secondary}>
                  Assign to {finalOwner.name}{finalOwner.employeeId ? ` · ${finalOwner.employeeId}` : ""}
                </Text>
              )}
              {!business.attempt && !projectLoading && !!createHint && (
                <Text style={mobileUI.secondary}>{createHint}</Text>
              )}
              <Action
                title={busy ? "Creating task…" : business.attempt ? "Retry same submission" : "Create task"}
                primary
                busy={busy}
                disabled={!canSubmit}
                onPress={create}
              />
            </Box>
          }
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
          <TaskCreateFields
            draft={draft}
            work={w.work!}
            deadline={deadline}
            disabled={frozen || projectLoading}
            onChange={updateDraft}
            openDropdown={openDropdown}
            onDropdownChange={setOpenDropdown}
            onTemplateCreated={() => setCreating(false)}
            onProject={(id) => void selectProject(id)}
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
      <Text style={[workStyles.viewLabel, selected && workStyles.selectedCount]}>
        {label === "Awaiting review" ? "Review" : label === "All tasks" ? "All" : label} {count}
      </Text>
    </Pressable>
  );
}

const workStyles = StyleSheet.create({
  formGroup: { gap: space.sm },
  views: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  viewCard: {
    minWidth: metrics.touch,
    flexGrow: 1,
    maxWidth: "100%",
    minHeight: metrics.touch,
    alignItems: "center",
    justifyContent: "center",
    padding: space.sm,
    backgroundColor: colors.surface,
    borderRadius: metrics.radius,
    borderWidth: 1,
    borderColor: colors.controlBorder,
  },
  selectedView: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  selectedCount: { color: colors.accent },
  focusedView: { outlineWidth: 2, outlineStyle: "solid", outlineColor: colors.focus, outlineOffset: 1 },
  viewLabel: { color: colors.text, fontSize: typeScale.meta, lineHeight: leading.meta, fontWeight: "700" },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
