// No drawing: follows NewTask
import { router, usePreventRemove } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import type { TaskTemplateView } from "../../../../shared/business/types";
import { client } from "../../client";
import { useExecutionMutation } from "../../execution";
import { FeedbackContext } from "../../feedback";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { TextButton } from "../../ui/TextButton";
import { space } from "../../ui/theme";
import { keptForms } from "../shell/keepForm";
import { phoneOffline } from "../shell/connection";
import { PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkData } from "../shell/workspaceTypes";
import { accessLost, answerLost, failedMessage, isConflict, statusOf } from "./taskErrors";
import { mayCreateTask, mayManageTemplate, needsDepartment } from "./taskPeople";
import { TemplateForm, templateGroupOf, type TemplateGroupId } from "./TemplateForm";
import {
  rebaseTemplate,
  templateBody,
  templateChanged,
  templateProblems,
  templateStart,
  type TemplateField,
  type TemplateKind,
  type TemplateValues,
} from "./templateModel";
import { useFormPlaces } from "./useFormPlaces";
import { readOneTemplate } from "./useTaskTemplates";

const PAGE = "/task/templates";
const titleOf = (id: string, kind: TemplateKind) =>
  kind === "task" ? (id ? "Change template" : "New template") : id ? "Change checklist" : "New checklist";

/** The list and the form are one address, so the frame cannot find the way back by itself. */
function goBack(company: string, kind: TemplateKind) {
  if (router.canGoBack()) router.back();
  else router.dismissTo({ pathname: PAGE, params: { company, kind } });
}

export type TemplateFormScreenProps = {
  id: string; // "" for a new one
  kind: TemplateKind; // of a new one
};

/** This page tells the result itself, so the old banner stays quiet. */
export function TemplateFormScreen({ id, kind }: TemplateFormScreenProps) {
  return (
    <FeedbackContext.Provider value={null}>
      <TemplateLoader key={id || kind} id={id} kind={kind} />
    </FeedbackContext.Provider>
  );
}

function TemplateLoader({ id, kind }: TemplateFormScreenProps) {
  const { company, work } = useWorkspace();
  const [template, setTemplate] = useState<TaskTemplateView | null>(null);
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);
  const form = `task/template:${company}:${id || `new-${kind}`}`;

  const read = useCallback(async () => {
    const generation = client.generation;
    try {
      const next = await readOneTemplate(company, id);
      if (client.generation !== generation) return;
      setTemplate(next);
      setFailure(null);
    } catch (error) {
      if (client.generation !== generation) return;
      if (accessLost(error)) {
        keptForms.drop(form);
        setTemplate(null);
      }
      setFailure({ error });
    }
  }, [company, id, form]);
  useEffect(() => {
    // Asynchronous: the answer comes later
    if (id) void Promise.resolve().then(read);
  }, [id, read]);

  const title = titleOf(id, template?.kind ?? kind);
  const back = () => goBack(company, kind);
  if (!work || !mayCreateTask(work))
    return (
      <PageFrame page={PAGE} title={title} onBack={back}>
        <ScreenState icon={icons.lock} title="You cannot change templates" detail="With your role you can look at tasks." />
      </PageFrame>
    );
  if (id && !template)
    return (
      <PageFrame page={PAGE} title={title} onBack={back}>
        {!failure ? (
          <Loading label="Loading the template" />
        ) : accessLost(failure.error) ? (
          <ScreenState
            icon={icons.lock}
            title="You cannot open this template"
            detail="It is not there any more, or it is not for you."
          />
        ) : (
          <ScreenState
            icon={icons.missing}
            title="The template did not load"
            detail="Check your connection."
            action={{
              label: "Try again",
              icon: icons.retry,
              onPress: () => {
                setFailure(null);
                void read();
              },
            }}
          />
        )}
      </PageFrame>
    );
  if (template && !mayManageTemplate(work, template.scopeOwnerId, template.scopeDepartmentId)) {
    const person = work.people.find((one) => one.id === template.scopeOwnerId)?.name;
    return (
      <PageFrame page={PAGE} title={template.name} onBack={back}>
        <ScreenState
          icon={icons.lock}
          title="You cannot change this template"
          detail={`You can use it for a new task. ${person ? `Ask ${person} when something is wrong.` : ""}`.trim()}
        />
      </PageFrame>
    );
  }
  return (
    <TemplatePage
      key={form}
      form={form}
      template={template}
      kind={template?.kind ?? kind}
      work={work}
      title={title}
      onRead={read}
    />
  );
}

interface Kept {
  base: TaskTemplateView | null;
  values: TemplateValues;
}
type TemplatePageProps = {
  form: string;
  template: TaskTemplateView | null; // as the server has it now
  kind: TemplateKind;
  work: WorkData;
  title: string;
  onRead: () => Promise<void>;
};

function TemplatePage({ form, template, kind, work, title, onRead }: TemplatePageProps) {
  const { company } = useWorkspace();
  const { strip } = useConnection();
  const say = useMessage();
  const id = template?.id ?? "";
  const path = id ? `/task-templates/${encodeURIComponent(id)}` : "/task-templates";
  const saving = useExecutionMutation(`template-form:${id || kind}`);
  const archiving = useExecutionMutation(`template-archive:${id || kind}`);
  const startOf = (from: TaskTemplateView | null) =>
    templateStart(from, { personId: work.me.id, departmentId: needsDepartment(work) ? work.me.departmentId : "" });

  const [draft, setDraft] = useState<Kept>(
    () => keptForms.read<Kept>(form) ?? { base: template, values: startOf(template) },
  );
  const [open, setOpen] = useState<readonly TemplateGroupId[]>(kind === "checklist" ? ["work"] : []);
  const [tried, setTried] = useState(false);
  const [saved, setSaved] = useState(false);
  const [asking, setAsking] = useState<"archive" | "again" | null>(null);
  const [archiveError, setArchiveError] = useState("");
  const [leaving, setLeaving] = useState<{ repeat: () => void } | null>(null);
  const { scroll, content, onPlace, goTo } = useFormPlaces<TemplateField>();

  const busy = saving.busy || archiving.busy;
  const lost = !!saving.attempt && !saving.busy; // sent, but no answer came
  // Somebody else saved it. What was typed here moves onto the new one
  if (template && draft.base && !saved && !busy && !lost && template.version > draft.base.version)
    setDraft({ base: template, values: rebaseTemplate(draft.values, startOf(draft.base), startOf(template)) });

  const { base, values } = draft;
  const changed = templateChanged(values, startOf(base));
  const problems = changed || !base ? templateProblems(values, kind) : [];
  const errors: Partial<Record<TemplateField, string>> = {};
  for (const { field, text, missing } of problems) if (tried || !missing) errors[field] ??= text;

  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // The arrow, the Android back key and the swipe of the iPhone
  const freePage = usePreventRemove((changed || lost) && !saved, ({ repeat }) => {
    if (keptForms.has(form)) setLeaving({ repeat });
    else repeat();
  });

  function change(more: Partial<TemplateValues>) {
    const next = { ...values, ...more };
    setDraft((old) => ({ ...old, values: { ...old.values, ...more } }));
    if (templateChanged(next, startOf(base))) keptForms.keep<Kept>(form, { base, values: next });
    else keptForms.drop(form);
  }
  function leave() {
    keptForms.drop(form);
    setSaved(true);
    if (!alive.current) return;
    freePage();
    goBack(company, kind);
  }
  const offline = () => {
    if (!phoneOffline(strip)) return false;
    say({ kind: "failed", title: "No internet", detail: "Your text stays here. Try again when you are online." });
    return true;
  };
  const changedByOther = async () => {
    say({
      kind: "info",
      title: "Someone changed this template",
      detail: "Your changes are still here. Look, then save again.",
    });
    await onRead();
  };

  // Try again on the red card sends what stands in the form then
  const latest = useRef(() => {});
  async function save() {
    if (!lost && !changed && base) {
      say({ kind: "info", title: "Nothing changed", detail: "Change something first, or go back." });
      return;
    }
    if (!lost && problems.length) {
      const [first] = problems;
      setTried(true);
      const group = templateGroupOf(first.field);
      if (group) setOpen((old) => (old.includes(group) ? old : [...old, group]));
      goTo(first.field);
      say({ kind: "missing", title: first.missing ?? "Check the red text", detail: first.text });
      return;
    }
    if (offline()) return;
    let committed = false;
    const body = templateBody(values, kind);
    try {
      await saving.execute(
        path,
        base ? { ...body, version: base.version, archived: base.archived } : { ...body, kind },
        base ? "PATCH" : "POST",
        () => {
          committed = true;
          say({
            kind: "done",
            title: kind === "task" ? "Template saved" : "Checklist saved",
            detail: "You can use it for a new task.",
          });
          leave();
        },
      );
    } catch (error) {
      if (committed) return;
      if (isConflict(error)) {
        await changedByOther();
        return;
      }
      // A clear no: nothing was saved, so the text can be put right and sent as a new try
      if (statusOf(error) !== null && !answerLost(error)) saving.abandon();
      say(failedMessage(error, "Template not saved", () => latest.current()));
    }
  }
  useLayoutEffect(() => {
    latest.current = () => void save();
  });

  /** Only the archive mark changes. What was typed is not sent. */
  async function archive(archived: boolean) {
    if (!template || offline()) return;
    setArchiveError("");
    let committed = false;
    const { name, description, scopeOwnerId, scopeDepartmentId, defaults, version } = template;
    try {
      await archiving.execute(
        path,
        { name, description, scopeOwnerId, scopeDepartmentId, defaults, version, archived },
        "PATCH",
        () => {
          committed = true;
          setAsking(null);
          say(
            archived
              ? { kind: "done", title: "Archived", detail: "Nobody can choose it for a new task now." }
              : { kind: "done", title: "In use again", detail: "It can be chosen for a new task." },
          );
          leave();
        },
      );
    } catch (error) {
      if (committed) return;
      if (isConflict(error)) {
        setAsking(null);
        await changedByOther();
        return;
      }
      if (statusOf(error) !== null && !answerLost(error)) archiving.abandon();
      const message = failedMessage(error, archived ? "Not archived" : "Not in use yet");
      if (archived) setArchiveError(message.detail ?? message.title);
      else say(message);
    }
  }

  const word = kind === "task" ? "template" : "checklist";
  const note = busy
    ? "Saving"
    : lost
      ? "No answer yet"
      : problems.length
        ? (problems[0].missing ?? "Check the red text")
        : base && !changed
          ? "Nothing changed"
          : "Ready to save";

  return (
    <PageFrame
      page={PAGE}
      title={title}
      onBack={() => goBack(company, kind)}
      scroll={false}
      strip={
        <ActionStrip aboveTabs note={note} noteIcon={icons.record}>
          <Button
            kind="primary"
            label={lost ? "Try again" : `Save ${word}`}
            icon={lost ? icons.retry : icons.check}
            busy={saving.busy}
            busyLabel="Saving…"
            testID="template-save"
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
        testID="template-form"
      >
        <View ref={content} collapsable={false} style={styles.all}>
          {lost ? (
            <View style={styles.lost}>
              <Notice
                kind="red"
                icon={icons.lock}
                text="We do not know if it was saved. Try again is safe: it never saves it twice."
              />
              <TextButton label="Change the text first" onPress={() => setAsking("again")} />
            </View>
          ) : null}
          {base?.archived ? (
            <Notice
              text={`This ${word} is archived. Nobody can choose it for a new task.`}
              action={{ label: "Use again", onPress: () => void archive(false) }}
            />
          ) : null}
          <View pointerEvents={busy || lost ? "none" : "auto"}>
            <TemplateForm
              kind={kind}
              values={values}
              work={work}
              errors={errors}
              open={open}
              onToggle={(group) =>
                setOpen((old) => (old.includes(group) ? old.filter((one) => one !== group) : [...old, group]))
              }
              onChange={change}
              onPlace={onPlace}
            />
          </View>
          {base && !base.archived && !lost ? (
            <Button
              label={`Archive this ${word}`}
              icon={icons.remove}
              testID="template-archive"
              onPress={() => {
                setArchiveError("");
                setAsking("archive");
              }}
            />
          ) : null}
        </View>
      </ScrollView>

      <ConfirmSheet
        open={asking === "archive"}
        title={`Archive this ${word}?`}
        detail={`Nobody can choose it for a new task then. You can use it again later.${changed ? " What you typed now is not saved." : ""}`}
        confirmLabel="Archive"
        confirmIcon={icons.remove}
        danger
        busy={archiving.busy}
        busyLabel="Archiving…"
        error={archiveError || undefined}
        onConfirm={() => void archive(true)}
        onClose={() => setAsking(null)}
      />
      <ConfirmSheet
        open={asking === "again"}
        title="Change the text first?"
        detail={
          base
            ? "What you sent may already be saved. You see it when you save again."
            : "What you sent may already be saved. Look in the list first, so that it does not stand there twice."
        }
        confirmLabel="Change the text"
        onConfirm={() => {
          setAsking(null);
          saving.abandon();
          if (base) void onRead();
        }}
        onClose={() => setAsking(null)}
      />
      <ConfirmSheet
        open={!!leaving}
        title="Leave this form?"
        detail="What you typed is not saved yet. It will be lost."
        confirmLabel="Leave"
        cancelLabel="Keep writing"
        onConfirm={() => {
          keptForms.drop(form);
          saving.abandon();
          setLeaving(null);
          leaving?.repeat();
        }}
        onClose={() => setLeaving(null)}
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
