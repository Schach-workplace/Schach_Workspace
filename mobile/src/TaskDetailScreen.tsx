import { Surface, SectionHeading, mobileUI } from "./MobileUI";
import IntelligenceLauncher from "./IntelligenceLauncher";
import { NativeImpact, NativeSchedule, NativeTemplates } from "./ExecutionControls";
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
import { Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { Page, useWorkspace, type WorkTask } from "./Workspace";
import { Action, Sheet, ui } from "./ConnectUI";
import NativeMedia from "./Media";
import TaskCollaboration from "./TaskCollaborationPanel";
import { client } from "./client";
import { useRamInput } from "./ramInput";
import { copy as copyStyle } from "./copy";
export default function TaskDetailScreen({ id }: { id: string }) {
  const w = useWorkspace();
  const [task, setTask] = useState<WorkTask | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyOwner, setBusyOwner] = useState<object | null>(null);
  const [execution, setExecution] = useState<
    "templates" | "impact" | "schedule" | ""
  >("");
  const [reason, setReason] = useRamInput("$task:" + id, "reason", "");
  const pending = useRef<object | null>(null);
  const completionOwner = useRef<object | null>(null);
  const alive = useRef(true);
  const requestRevision = useRef(0);
  const editable = !!w.work && w.work.me.role !== "viewer";
  const zone = w.work?.company.timezone ?? "Asia/Kolkata";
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

  async function load() {
    if (!w.foreground || !w.work) return;
    const revision = ++requestRevision.current;
    setLoading(true);
    try {
      const v = await readNativeDetail<{ task: WorkTask }>(
        (path) => client.request(path),
        `/companies/${w.company}/tasks/${id}`,
        "task",
      );
      if (alive.current && revision === requestRevision.current) {
        setTask(v.task);
        setError("");
      }
    } catch (e) {
      if (alive.current && revision === requestRevision.current) {
        setTask(null);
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
    const timer = setInterval(() => void reload(), 15000);
    return () => {
      alive.current = false;
      invalidate();
      clearInterval(timer);
    };
  }, [id, w.company, w.foreground, w.work?.readBasis, w.recordEpoch]);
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
  function actOnTask(current: WorkTask, status: string, review = false) {
    if (pending.current || !editable) return;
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
    void (async () => {
      const fresh = await readNativeDetail<{ task: WorkTask }>(
        (path) => client.request(path),
        `/companies/${w.company}/tasks/${id}`,
        "task",
      );
      if (!currentAttempt()) return;
      if (fresh.task.version !== current.version) {
        setTask(fresh.task);
        await w.refresh("tasks");
        throw Error(
          "Task changed or access changed. Review current details before trying again.",
        );
      }
      if (review)
        await client.request(
          `/companies/${w.company}/tasks/${id}/review`,
          "POST",
          { version: current.version, decision: "approve", comment: reason },
        );
      else
        await client.request(`/companies/${w.company}/tasks/${id}`, "PATCH", {
          version: current.version,
          status,
        });
      if (!currentAttempt()) return;
      await w.refresh("tasks");
      if (currentAttempt()) await load();
    })()
      .catch((e) => {
        if (currentAttempt()) setError(e.message);
      })
      .finally(() => {
        if (pending.current === attempt) {
          pending.current = null;
          if (currentAttempt()) setBusy(false);
        }
      });
  }
  return (
    <Page safeBottom>
      <IntelligenceLauncher
        choices={
          task && !loading
            ? [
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
              ]
            : []
        }
      />
      <Action
        title="Planning"
        onPress={() =>
          router.push({ pathname: "/planning", params: { company: w.company } })
        }
      />
      <Action
        title="Measured outcomes"
        onPress={() =>
          router.push({ pathname: "/goals", params: { company: w.company } })
        }
      />
      <Action title="‹ Back" disabled={busy} onPress={() => router.back()} />
      {!!error && <Text accessibilityRole="alert">{error}</Text>}
      {loading || !task ? (
        <Text style={copyStyle.text}>
          {loading ? "Checking current task access…" : "Task unavailable."}
        </Text>
      ) : (
        <View style={copyStyle.stack}>
          <Surface>
            <Text style={mobileUI.eyebrow}>Current task</Text>
            <Text accessibilityRole="header" style={ui.title}>
              {task.title}
            </Text>
            <Text style={copyStyle.text}>
              {task.status.replaceAll("_", " ")} · {dateLabel(task)}
            </Text>
            <Text style={ui.body}>{task.description}</Text>
          </Surface>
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
          <SectionHeading
            title="Commitment and evidence"
            description="Current status and original promises remain separate."
          />
          <Text style={ui.subtitle}>
            Original commitment:{" "}
            {task.originalDueAt ||
              task.originalDueDate ||
              "No original deadline"}
          </Text>
          {task.attachments.map((a) => (
            <Action
              key={a.id}
              title={"Inspect evidence: " + a.fileName}
              onPress={() =>
                void NativeMedia.downloadPath(
                  `/companies/${w.company}/attachments/${a.id}`,
                  a.id,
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
              label={"Task evidence: " + task.title}
              onUploaded={async () => {
                await w.refresh("tasks");
                await load();
              }}
            />
          )}
          {editable && (
            <>
              <TextInput
                placeholderTextColor="#6b7588"
                accessibilityLabel="Review reason"
                placeholder="Review or change reason"
                value={reason}
                onChangeText={setReason}
                style={ui.input}
              />
              {!["done", "cancelled"].includes(task.status) && (
                <>
                  <Action
                    title="Mark in progress"
                    disabled={busy}
                    onPress={() => actOnTask(task, "in_progress")}
                  />
                  <Action
                    title="Submit for review / complete"
                    primary
                    disabled={busy}
                    onPress={() =>
                      actOnTask(
                        task,
                        task.requiresApproval ? "in_review" : "done",
                      )
                    }
                  />
                </>
              )}
              {task.reviewerId === w.session?.user.id &&
                task.ownerId !== w.session?.user.id &&
                task.status === "in_review" && (
                  <Action
                    title="Accept submitted evidence"
                    disabled={busy}
                    onPress={() => actOnTask(task, "", true)}
                  />
                )}
            </>
          )}
          <TaskCollaboration
            task={task}
            onChanged={async () => {
              await w.refresh("tasks");
              await load();
            }}
          />
          {!!error && <Text accessibilityRole="alert">{error}</Text>}
        </View>
      )}
    </Page>
  );
}
