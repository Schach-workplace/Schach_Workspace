// No drawing: follows NewTask
import { router, usePreventRemove } from "expo-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, View, type TextInputInstance } from "react-native";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { icons } from "../../ui/icons";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { space } from "../../ui/theme";
import { companyDate, DeadlineChoiceError, workDeadline } from "../../workDates";
import { keptForms } from "../shell/keepForm";
import { phoneOffline } from "../shell/connection";
import { PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkData, WorkTask } from "../shell/workspaceTypes";
import { EditTaskForm, editGroupOf } from "./EditTaskForm";
import {
  deadlineChanged,
  editChange,
  editedFields,
  editForm,
  editLanded,
  editLocks,
  editProblems,
  editStart,
  rebaseEdit,
  type EditField,
  type EditProblem,
  type EditTaskValues,
} from "./editTaskModel";
import { accessLost, failedMessage, lookFirstMessage } from "./taskErrors";
import type { TaskGroupId } from "./taskFormGroups";
import { TaskNotReady } from "./TaskNotReady";
import { isClosed, taskRights } from "./taskRights";
import { useFormPlaces } from "./useFormPlaces";
import { useTaskDetail, type TaskDetail } from "./useTaskDetail";

const PAGE = "/task/edit";
const TITLE = "Edit task";

export type EditTaskScreenProps = { id: string };

export function EditTaskScreen({ id }: EditTaskScreenProps) {
  const w = useWorkspace();
  const detail = useTaskDetail(w, id, { keepShown: true });
  const { task, failure } = detail;
  const lost = accessLost(failure);
  const form = editForm(w.company, id);
  useEffect(() => {
    if (lost) keptForms.drop(form);
  }, [lost, form]);

  if (!task || !w.work) return <TaskNotReady page={PAGE} id={id} title={TITLE} detail={detail} />;
  if (!taskRights(w.work, task).edit) return <CannotEdit task={task} work={w.work} detail={detail} />;
  return <EditTaskPage key={form} form={form} task={task} work={w.work} detail={detail} />;
}

type PartProps = { task: WorkTask; work: WorkData; detail: TaskDetail };

/** A finished task, or no right to change it. */
function CannotEdit({ task, work, detail }: PartProps) {
  const say = useMessage();
  const [asking, setAsking] = useState(false);
  const closed = isClosed(task.status);
  const { reopen } = taskRights(work, task);

  function openAgain() {
    void detail.act(
      task,
      { status: "in_progress" },
      {
        landed: (fresh) => fresh.status === "in_progress",
        committed: () => {
          setAsking(false);
          say({ kind: "done", title: "Task is open again", detail: "You can change it now." });
        },
        changed: () => setAsking(false),
        failed: (error, committed) => {
          setAsking(false);
          if (!committed) say(failedMessage(error, "Not opened again"));
        },
      },
    );
  }

  return (
    <PageFrame page={PAGE} id={task.id} title={TITLE} subtitle={task.code}>
      {closed ? (
        <ScreenState
          icon={icons.done}
          title={task.status === "done" ? "This task is finished" : "This task is cancelled"}
          detail={reopen ? "Open it again to change it." : "It cannot be changed any more."}
          action={reopen ? { label: "Open again", onPress: () => setAsking(true) } : undefined}
        />
      ) : (
        <ScreenState
          icon={icons.lock}
          title="You cannot change this task"
          detail="Ask the owner or your manager when something is wrong."
        />
      )}
      <ConfirmSheet
        open={asking}
        title="Open this task again?"
        detail="It goes back to In progress."
        confirmLabel="Open again"
        confirmIcon={icons.undo}
        busy={detail.busy}
        onConfirm={openAgain}
        onClose={() => setAsking(false)}
      />
    </PageFrame>
  );
}

interface Kept {
  base: WorkTask;
  values: EditTaskValues;
}
interface Draft extends Kept {
  theirs: readonly EditField[];
  instant: string;
}

const MISSING: Partial<Record<EditField, string>> = {
  title: "Title is missing",
  dueDate: "Deadline is missing",
  deadlineReason: "Reason is missing",
  reviewerId: "Reviewer is missing",
};
const isEmpty = (values: EditTaskValues, { field }: EditProblem) => !String(values[field]).trim();

function EditTaskPage({ form, task, work, detail }: PartProps & { form: string }) {
  const { company } = useWorkspace();
  const { strip } = useConnection();
  const say = useMessage();
  const zone = work.company.timezone || "Asia/Kolkata";
  const [now] = useState(() => new Date());
  const today = companyDate(now, zone);
  const [draft, setDraft] = useState<Draft>(() => ({
    ...(keptForms.read<Kept>(form) ?? { base: task, values: editStart(task, zone) }),
    theirs: [],
    instant: "",
  }));
  const [open, setOpen] = useState<readonly TaskGroupId[]>([]);
  const [tried, setTried] = useState(false);
  const [saved, setSaved] = useState(false);
  const [leaving, setLeaving] = useState<{ repeat: () => void } | null>(null);
  const { scroll, content, onPlace, goTo } = useFormPlaces<EditField>();
  const title = useRef<TextInputInstance>(null);
  const locks = editLocks(work, task);

  // Somebody else saved the task. What was typed here moves onto the new one
  if (!saved && !detail.busy && task.version !== draft.base.version) {
    const next = rebaseEdit(draft.values, { before: draft.base, now: task, locks, zone });
    setDraft({
      ...draft,
      base: task,
      values: next.values,
      theirs: [...new Set([...draft.theirs, ...next.theirs])],
    });
    setOpen([...new Set([...open, ...next.theirs.flatMap((field) => editGroupOf(field) ?? [])])]);
  }

  const { base, values, theirs, instant } = draft;
  const changed = editedFields(values, base, zone);
  const picked = { zone, selectedInstant: instant || undefined };
  // Something that this person cannot change is not theirs to put right
  const problems = changed.length
    ? editProblems(values, base, { ...picked, today }).filter(({ field }) => !locks[field])
    : [];
  const errors: Partial<Record<EditField, string>> = {};
  for (const problem of problems)
    if (tried || !isEmpty(values, problem)) errors[problem.field] ??= problem.text;

  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // The arrow, the Android back key and the swipe of the iPhone
  const freePage = usePreventRemove(changed.length > 0 && !saved, ({ repeat }) => {
    if (keptForms.has(form)) setLeaving({ repeat });
    else repeat();
  });

  function change(more: Partial<EditTaskValues>) {
    const next = { ...values, ...more };
    const newTime = "dueDate" in more || "dueTime" in more || "dueTimezone" in more;
    setDraft((old) => ({ ...old, values: { ...old.values, ...more }, instant: newTime ? "" : old.instant }));
    if (editedFields(next, base, zone).length) keptForms.keep<Kept>(form, { base, values: next });
    else keptForms.drop(form);
  }

  function showFirst() {
    const [first] = problems;
    setTried(true);
    const group = editGroupOf(first.field);
    if (group) setOpen((old) => (old.includes(group) ? old : [...old, group]));
    if (first.field === "title") title.current?.focus();
    goTo(first.field);
    say({ kind: "missing", title: noteOf(problems, values), detail: first.text });
  }

  // Try again on the red card sends what stands in the form then
  const latest = useRef(() => {});
  async function save() {
    if (!changed.length) {
      say({ kind: "info", title: "Nothing changed", detail: "Change something first, or go back." });
      return;
    }
    if (problems.length) {
      showFirst();
      return;
    }
    if (phoneOffline(strip)) {
      say({ kind: "failed", title: "No internet", detail: "Your text stays here. Try again when you are online." });
      return;
    }
    const wanted = editChange(values, base, locks, picked);
    await detail.act(base, wanted, {
      landed: (fresh) => editLanded(wanted, fresh),
      committed: () => {
        keptForms.drop(form);
        setSaved(true);
        say({ kind: "done", title: "Changes saved", detail: "Everyone can see them now." });
        if (!alive.current) return;
        freePage();
        if (router.canGoBack()) router.back();
        else router.dismissTo({ pathname: "/task/[id]", params: { id: base.id, company } });
      },
      changed: () =>
        say({
          kind: "info",
          title: "Someone changed this task",
          detail: "Your changes are still here. Look, then save again.",
        }),
      failed: (error, committed) => {
        if (!committed) say(failedMessage(error, "Changes not saved", () => latest.current()));
      },
      away: () => {
        say(lookFirstMessage);
        router.push({ pathname: PAGE, params: { id: base.id, company } });
      },
    });
  }
  useLayoutEffect(() => {
    latest.current = () => void save();
  });

  return (
    <PageFrame
      page={PAGE}
      id={task.id}
      title={TITLE}
      subtitle={task.code}
      scroll={false}
      strip={
        <ActionStrip note={detail.busy ? "Saving your changes" : stripNote(problems, values, changed.length)} noteIcon={icons.record}>
          <Button
            kind="primary"
            label="Save changes"
            icon={icons.check}
            busy={detail.busy}
            busyLabel="Saving…"
            testID="task-save"
            onPress={() => void save()}
          />
        </ActionStrip>
      }
    >
      <ScrollView
        ref={scroll}
        style={styles.fill}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        testID="edit-task"
      >
        <View ref={content} collapsable={false} style={styles.all}>
          {theirs.length ? (
            <Notice
              text="Somebody else changed this task. It is marked where. Your own changes are still here."
              action={{ label: "OK", onPress: () => setDraft((old) => ({ ...old, theirs: [] })) }}
            />
          ) : null}
          <View pointerEvents={detail.busy ? "none" : "auto"}>
            <EditTaskForm
              base={base}
              values={values}
              work={work}
              nameOf={(id) => [...work.people, ...detail.people].find((person) => person.id === id)?.name}
              zone={zone}
              today={today}
              locks={locks}
              errors={errors}
              theirs={theirs}
              instants={deadlineChanged(values, base, zone) ? twoInstants(values) : []}
              instant={instant}
              open={open}
              onToggle={(group) =>
                setOpen((old) => (old.includes(group) ? old.filter((one) => one !== group) : [...old, group]))
              }
              onChange={change}
              onInstant={(next) => setDraft((old) => ({ ...old, instant: next }))}
              onPlace={onPlace}
              titleRef={title}
            />
          </View>
        </View>
      </ScrollView>
      <ConfirmSheet
        open={!!leaving}
        title="Leave this form?"
        detail="What you changed is not saved yet. It will be lost."
        confirmLabel="Leave"
        cancelLabel="Keep writing"
        onConfirm={() => {
          keptForms.drop(form);
          setLeaving(null);
          leaving?.repeat();
        }}
        onClose={() => setLeaving(null)}
      />
    </PageFrame>
  );
}

/** The two moments of a time that happens twice, when the clock goes back. */
function twoInstants({ dueDate, dueTime, dueTimezone }: EditTaskValues): readonly string[] {
  if (!dueDate || !dueTime) return [];
  try {
    workDeadline(dueDate, dueTime, dueTimezone);
    return [];
  } catch (error) {
    return error instanceof DeadlineChoiceError ? error.candidates : [];
  }
}

function noteOf([first]: readonly EditProblem[], values: EditTaskValues): string {
  return (isEmpty(values, first) && MISSING[first.field]) || "Check the red text";
}

function stripNote(problems: readonly EditProblem[], values: EditTaskValues, count: number): string {
  if (problems.length) return noteOf(problems, values);
  if (!count) return "Nothing changed";
  return count === 1 ? "1 change" : `${count} changes`;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1 },
  all: { paddingTop: space.lg, paddingHorizontal: space.lg, paddingBottom: space.xxl, gap: space.xl },
});
