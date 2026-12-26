// M4-T01: New task. Every way to a new task opens this page.
import { router, usePreventRemove } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type HostInstance,
  type ScrollViewInstance,
  type TextInputInstance,
} from "react-native";
import { businessKey } from "../../businessAttempts";
import { client } from "../../client";
import { templateDraft, problemNote, type TaskField } from "../../taskCreateModel";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { TextButton } from "../../ui/TextButton";
import { size, space } from "../../ui/theme";
import { useReduceMotion } from "../../ui/useMotion";
import { phoneOffline } from "../shell/connection";
import { PageFrame } from "../shell/PageFrame";
import { keptForms } from "../shell/keepForm";
import { tabHref } from "../shell/tabs";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkData } from "../shell/workspaceTypes";
import { groupOf, type TaskGroupId } from "./taskFormGroups";
import type { TaskErrors } from "./NewTaskRows";
import { TaskForm } from "./TaskForm";
import { mayCreateTask } from "./taskPeople";
import { TemplateSheet } from "./TemplateSheet";
import { TASK_FORM, useCreateTask } from "./useCreateTask";
import { readTemplate } from "./useTaskTemplates";

const PAGE = { page: "/task/new", title: "New task", offlineTitle: "A new task needs internet" };
const UNKNOWN = "We do not know if the task was created";

export type NewTaskScreenProps = {
  project?: string; // the form opens with this project and what it sets
};

export function NewTaskScreen({ project }: NewTaskScreenProps) {
  const w = useWorkspace();
  const [prefilled, setPrefilled] = useState(false);
  // Without internet the data can go away for a moment: that is no other role, so the form stays
  const live = w.work?.company.id === w.company ? w.work : null;
  const [known, setKnown] = useState<WorkData | null>(live);
  if (live && live !== known) setKnown(live);
  const work = live ?? (known?.company.id === w.company ? known : null);

  if (!work)
    return (
      <PageFrame {...PAGE}>
        <Loading label="Loading the form" />
      </PageFrame>
    );
  if (!mayCreateTask(work))
    return (
      <PageFrame {...PAGE}>
        <ScreenState
          icon={icons.lock}
          title="You cannot create tasks"
          detail="With your role you can look at tasks. Ask a leader when something must be done."
        />
      </PageFrame>
    );
  return (
    <NewTaskPage
      // New rights are a new form. What was typed is kept, unless the access ended
      key={[w.company, w.session?.user.id, w.policyEpoch, work.readBasis, work.me.role].join(":")}
      work={work}
      project={project}
      prefilled={prefilled}
      onPrefilled={() => setPrefilled(true)}
    />
  );
}

type NewTaskPageProps = NewTaskScreenProps & { work: WorkData; prefilled: boolean; onPrefilled: () => void };

function NewTaskPage({ work, project, prefilled, onPrefilled }: NewTaskPageProps) {
  const { company, refresh } = useWorkspace();
  const { strip } = useConnection();
  const say = useMessage();
  const reduceMotion = useReduceMotion();
  const form = useCreateTask({
    work,
    project,
    prefilled,
    onPrefilled,
    onProjectFailed: (tryAgain) =>
      say({
        kind: "failed",
        title: "The project did not load",
        detail: "The task has no project yet.",
        action: { label: "Try again", onPress: tryAgain },
      }),
  });
  const { draft, problems, lost, busy } = form;

  const [tried, setTried] = useState(false); // Create was pressed: now also show what is missing
  const [open, setOpen] = useState<readonly TaskGroupId[]>([]);
  const [templates, setTemplates] = useState(false);
  const [startingAgain, setStartingAgain] = useState(false);
  const [leaving, setLeaving] = useState<{ repeat: () => void } | null>(null);

  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const errors: TaskErrors = {};
  for (const { field, error, missing } of problems)
    if (!form.locked && (tried || !missing)) errors[field] ??= error;

  // The arrow, the Android back key and the swipe of the iPhone. A lost answer keeps its form, so nothing asks
  const freePage = usePreventRemove(form.changed && !form.locked, ({ repeat }) => {
    if (keptForms.has(TASK_FORM)) setLeaving({ repeat });
    else repeat();
  });

  const title = useRef<TextInputInstance>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  const content = useRef<HostInstance>(null);
  const places = useRef(new Map<TaskField, HostInstance>());
  // The message "… is missing" lies over the top of the page, so the field stops below it
  const room = space.lg * 2 + size.messageCard * useWindowDimensions().fontScale;
  const [target, setTarget] = useState<{ field: TaskField } | null>(null);
  useEffect(() => {
    const place = target && places.current.get(target.field);
    if (!place) return;
    if (target.field === "title") title.current?.focus();
    // Both on the window: their distance is the place on the page, however far it is scrolled
    content.current?.measureInWindow((_x, top) => {
      place.measureInWindow((_left, y) => {
        scroll.current?.scrollTo({ y: Math.max(0, y - top - room), animated: !reduceMotion });
      });
    });
  }, [target, reduceMotion, room]);

  function showFirst() {
    const [first] = problems;
    setTried(true);
    const group = groupOf(first.field);
    if (group) setOpen((old) => (old.includes(group) ? old : [...old, group]));
    setTarget({ field: first.field });
    const missing = problems.filter((one) => one.missing).length;
    say({
      kind: "missing",
      title: missing > 1 ? `${missing} things are missing` : problemNote(problems),
      detail: first.error,
    });
  }

  async function submit(again = false) {
    if (!again && problems.length) {
      showFirst();
      return;
    }
    if (phoneOffline(strip)) {
      say({ kind: "failed", title: "No internet", detail: "Your text stays here. Try again when you are online." });
      return;
    }
    const answer = await form.create({ again });
    if (!answer) return;
    if (answer.kind === "refused") say(answer.message);
    else if (answer.kind === "lost")
      say({
        kind: "failed",
        title: UNKNOWN,
        detail: answer.detail ?? "Try again is safe. It never makes a second task.",
        action: { label: "Try again", onPress: () => void submit(true) },
      });
    else {
      say({ kind: "done", title: "Task created", detail: "The owner can see it now." });
      if (alive.current) {
        freePage();
        if (router.canGoBack()) router.back();
        else router.dismissTo({ pathname: tabHref("work"), params: { company } });
      }
      const generation = client.generation;
      try {
        await refresh("tasks");
      } catch {
        if (client.generation === generation)
          say({ kind: "info", title: "Task created", detail: "Pull the list down to see it." });
      }
    }
  }

  async function fillFrom(id: string) {
    if (!id) {
      form.discard();
      setTried(false);
      return;
    }
    const generation = client.generation;
    const { template, preview } = await readTemplate(company, id, { today: form.today, projectId: draft.projectId });
    if (client.generation !== generation) return;
    form.fill((old) => templateDraft(old, work, template, preview, businessKey));
    // What the server could not decide is shown at once, not after the first try
    if (preview.unresolved.length) {
      setTried(true);
      setOpen((old) => (preview.unresolved.includes("reviewerId") && !old.includes("people") ? [...old, "people"] : old));
    }
  }

  const waiting = busy || !!form.loadingProject;
  return (
    <PageFrame
      {...PAGE}
      scroll={false}
      strip={
        <ActionStrip
          note={
            busy
              ? "Creating the task"
              : lost
                ? "No answer yet"
                : form.loadingProject
                  ? "Loading the project"
                  : problemNote(problems)
          }
          noteIcon={icons.record}
        >
          {lost ? (
            <Button label="Try again" kind="primary" icon={icons.retry} testID="task-try-again" onPress={() => void submit(true)} />
          ) : (
            <Button
              label="Create task"
              kind="primary"
              icon={icons.check}
              busy={waiting}
              busyLabel={busy ? "Creating…" : "Loading…"}
              testID="task-create"
              onPress={() => void submit()}
            />
          )}
        </ActionStrip>
      }
    >
      <ScrollView
        ref={scroll}
        style={styles.fill}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        testID="new-task"
      >
        <View ref={content} collapsable={false} style={styles.all}>
          {lost ? (
            <View style={styles.lost}>
              <Notice
                kind="red"
                icon={icons.lock}
                text={`${UNKNOWN}. The form is locked. Try again is safe: it never makes a second task.`}
              />
              <TextButton label="Start a new task instead" onPress={() => setStartingAgain(true)} />
            </View>
          ) : null}
          <View pointerEvents={form.locked ? "none" : "auto"}>
            <TaskForm
              form={form}
              work={work}
              errors={errors}
              open={open}
              onToggle={(group) =>
                setOpen((old) => (old.includes(group) ? old.filter((one) => one !== group) : [...old, group]))
              }
              onTemplate={() => setTemplates(true)}
              onPlace={(field, view) => {
                if (view) places.current.set(field, view);
                else places.current.delete(field);
              }}
              titleRef={title}
            />
          </View>
        </View>
      </ScrollView>

      <TemplateSheet
        open={templates}
        used={draft.template?.id ?? ""}
        hasText={
          !!(
            draft.title.trim() ||
            draft.description.trim() ||
            draft.checklist.length ||
            draft.criterion.trim() ||
            draft.tags ||
            draft.estimatedHours
          )
        }
        onUse={fillFrom}
        onClose={() => setTemplates(false)}
        onManage={() => router.push({ pathname: "/task/templates", params: { company } })}
      />
      <ConfirmSheet
        open={!!leaving}
        title="Leave this form?"
        detail="What you typed is not sent yet. It will be lost."
        confirmLabel="Leave"
        cancelLabel="Keep writing"
        onConfirm={() => {
          form.discard();
          setLeaving(null);
          leaving?.repeat();
        }}
        onClose={() => setLeaving(null)}
      />
      <ConfirmSheet
        open={startingAgain}
        title="Start a new task?"
        detail="The task you sent may already be there. Look in Tasks first, so that it does not stand there twice."
        confirmLabel="Start a new task"
        onConfirm={() => {
          setStartingAgain(false);
          form.startAgain();
        }}
        onClose={() => setStartingAgain(false)}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1 },
  all: { paddingTop: space.lg, paddingHorizontal: space.lg, paddingBottom: space.xxl, gap: space.xl },
  lost: { gap: space.snug, alignItems: "flex-start" },
});
