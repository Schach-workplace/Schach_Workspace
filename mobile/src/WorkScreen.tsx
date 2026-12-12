import { workFocusReasons } from "./workFocus";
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
import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, RefreshControl, Text, TextInput, View } from "react-native";
import { Page, useWorkspace, type WorkTask } from "./Workspace";
import { Action, Sheet, ui } from "./ConnectUI";
import { client } from "./client";
import {
  ScreenHeading,
  FilterBar,
  RecordCard,
  EmptyState,
  mobileUI,
} from "./MobileUI";
import {
  companyDate,
  DeadlineChoiceError,
  shiftDate,
  workDeadline,
} from "./workDates";
import { copy as copyStyle } from "./copy";
export default function WorkScreen() {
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
    />
  );
}
function WorkView({ w }: { w: ReturnType<typeof useWorkspace> }) {
  const business = useBusinessAttempt<Record<string, unknown>>("task-create");
  const [templates, setTemplates] = useState(false);
  const [csv, setCsv] = useState(false);
  const [tools, setTools] = useState(false);
  const [ownedError, setOwnedError] = useRamInput("$work", "ownedError", "");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [creating, setCreating, retireCreating, matchesCreating] = useRamInput(
    "$work",
    "creating",
    false,
  );
  const [title, setTitle, retireTitle, matchesTitle] = useRamInput(
    "$work",
    "title",
    "",
  );
  const [dueDate, setDate, retireDate, matchesDate] = useRamInput(
    "$work",
    "dueDate",
    "",
  );
  const [time, setTime, retireTime, matchesTime] = useRamInput(
    "$work",
    "time",
    "",
  );
  const [instant, setInstant, retireInstant, matchesInstant] = useRamInput(
    "$work",
    "instant",
    "",
  );
  const [reviewer, setReviewer, retireReviewer, matchesReviewer] = useRamInput(
    "$work",
    "reviewer",
    "",
  );
  const [owner, setOwner, retireOwner, matchesOwner] = useRamInput(
    "$work",
    "owner",
    w.session?.user.id ?? "",
  );
  const [projectId, setProjectId, retireProject, matchesProject] = useRamInput(
    "$work",
    "project",
    "",
  );
  const [required, setRequired, retireRequired, matchesRequired] = useRamInput(
    "$work",
    "required",
    false,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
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
  const rows = (w.work?.tasks || []).filter(
    (t) =>
      (filter === "all" ||
        (filter === "focus"
          ? workFocusReasons(t, w.session?.user.id ?? "", zone).length > 0
          : filter === "open"
            ? !["done", "cancelled"].includes(t.status)
            : t.status === "in_review")) &&
      (!query || t.title.toLowerCase().includes(query.toLowerCase())),
  );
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
      await w.refresh("tasks");
    });
  }
  function dateLabel(t: WorkTask) {
    return t.deadlineMode === "timed" && t.dueAt
      ? new Intl.DateTimeFormat("en-IN", {
          timeZone: t.dueTimezone || zone,
          dateStyle: "medium",
          timeStyle: "short",
        }).format(new Date(t.dueAt)) +
          " · " +
          (t.dueTimezone || zone)
      : t.dueDate || "No deadline";
  }
  return (
    <Page scroll={false}>
      <FlatList
        data={rows}
        keyExtractor={(t) => t.id}
        contentContainerStyle={mobileUI.listContent}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} />
        }
        ListHeaderComponent={
          <View style={copyStyle.stack}>
            <ScreenHeading
              title="Work"
              description={
                "Your commitments and authorized team work · " + zone
              }
              action={
                editable ? (
                  <Action title="New task" primary onPress={openCreate} />
                ) : undefined
              }
            />
            <TextInput
              placeholderTextColor="#6b7588"
              accessibilityLabel="Search work"
              placeholder="Search work"
              value={query}
              onChangeText={setQuery}
              style={ui.input}
            />
            <FilterBar
              label="Task status"
              value={filter}
              options={[
                { value: "all", label: "All" },
                { value: "focus", label: "Focus" },
                { value: "open", label: "Open" },
                { value: "review", label: "Awaiting review" },
              ]}
              onChange={setFilter}
            />
            {filter === "focus" && (
              <Text style={ui.subtitle}>
                Your open work, blocked or review items, and deadlines due or
                passed in company time. These are recorded facts, not employee
                ratings.
              </Text>
            )}
            <View style={ui.row}>
              <Text style={ui.subtitle}>
                {rows.length} matching authorized tasks
              </Text>
              <Action title="Work tools" onPress={() => setTools(true)} />
            </View>
          </View>
        }
        ListEmptyComponent={
          <EmptyState
            title="No work matches these filters."
            description="Try another status or change your search."
          />
        }
        renderItem={({ item: t }) => (
          <RecordCard
            title={t.title}
            label={"Open: " + t.title}
            status={t.status}
            detail={[
              dateLabel(t),
              ...(filter === "focus"
                ? workFocusReasons(t, w.session?.user.id ?? "", zone)
                : []),
            ].join(" · ")}
            onPress={() => {
              setError("");
              router.push({
                pathname: "/task/[id]",
                params: { id: t.id, company: w.company },
              });
            }}
          />
        )}
      />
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
        >
          <Text style={copyStyle.text}>
            One owner, a clear deadline and an independent reviewer when
            required.
          </Text>
          {!!business.attempt && (
            <Text accessibilityRole="alert">
              The previous request may already have created work. Retry its
              frozen details, or deliberately abandon it before authoring
              another task.
            </Text>
          )}
          {!!business.attempt && (
            <Action
              title="Abandon retry; prior work may exist"
              onPress={() => clearAttemptScope(business.scope)}
            />
          )}
          <Action
            title="Choose task template"
            disabled={busy || !!business.attempt}
            onPress={() => setTemplates(true)}
          />
          <NativeProjectChoice
            value={projectId}
            disabled={busy || !!business.attempt}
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
            disabled={busy || !!business.attempt}
          />
          <Text style={copyStyle.text}>Task title</Text>
          <TextInput
            placeholderTextColor="#6b7588"
            accessibilityLabel="Task title"
            placeholder="What needs to be delivered?"
            editable={!business.attempt}
            maxLength={240}
            value={title}
            onChangeText={setTitle}
            style={ui.input}
          />
          <DeadlinePicker
            date={dueDate}
            time={time}
            timezone={zone}
            disabled={busy || !!business.attempt}
            onChange={(v) => {
              setDate(v.date);
              setTime(v.time);
              setInstant("");
            }}
          />
          <View style={[ui.row, { flexWrap: "wrap" }]}>
            {[
              [0, "Today"],
              [1, "Tomorrow"],
              [7, "In a week"],
            ].map(([days, label]) => (
              <Action
                key={label}
                title={String(label)}
                onPress={() => {
                  setDate(
                    shiftDate(companyDate(new Date(), zone), Number(days)),
                  );
                  setInstant("");
                }}
              />
            ))}
          </View>
          {!!deadline.error && (
            <Text accessibilityRole="alert">{deadline.error}</Text>
          )}
          {deadline.choices.map((at) => (
            <Action
              key={at}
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
            disabled={busy || !!business.attempt}
          />
          <Action
            title={
              required
                ? "Independent approval required"
                : "Require independent approval"
            }
            selected={required}
            disabled={busy || !!business.attempt}
            onPress={() => setRequired((v) => !v)}
          />
          {!!error && <Text accessibilityRole="alert">{error}</Text>}
          <Action
            title={
              busy
                ? "Submitting…"
                : business.attempt
                  ? "Retry same submission"
                  : "Create task"
            }
            primary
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
