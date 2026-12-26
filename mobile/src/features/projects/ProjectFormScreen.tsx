// No drawing: follows NewTask
// M11-T20.4, M11-T22.3: a new project, or a change of one. Address: /project-form and /project-form?id=...
import { router } from "expo-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { FeedbackContext } from "../../feedback";
import { projectStatusOptions } from "../../projectPresentation";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { DateChoice } from "../../ui/DateChoice";
import { Field, FieldFrame } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { OnOff } from "../../ui/OnOff";
import { PersonPicker } from "../../ui/PersonPicker";
import { RadioRow } from "../../ui/RadioRow";
import { ScreenState } from "../../ui/ScreenState";
import { SelectField } from "../../ui/SelectField";
import { TextButton } from "../../ui/TextButton";
import { color, space, text } from "../../ui/theme";
import { useLeaveQuestion } from "../milestones/useLeaveQuestion";
import { NeedsInternet } from "../shell/NeedsInternet";
import { phoneOffline } from "../shell/connection";
import { isOffline, PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkData } from "../shell/workspaceTypes";
import { TaskChoiceSheet } from "../tasks/TaskChoiceSheet";
import { allowedDepartments, allowedOwners, allowedReviewers, asChoices } from "../tasks/taskPeople";
import { projectProblems, type ProjectPlace } from "./projectProblems";
import { useProject, type DatedDetail, type DatedProject } from "./useProject";
import {
  ownWorkerOf,
  PROJECT_MOST,
  useProjectForm,
  useProjectSettings,
  type ProjectFields,
  type ProjectNotSaved,
} from "./useProjectForm";
import { mayCreateProject } from "./useProjects";

const PAGE = "/project-form";
const OFFLINE = "This form needs internet";

export type ProjectFormScreenProps = { id?: string }; // id: change this project

/** The old banner would say each error once more. Here every error stands on the page. */
export function ProjectFormScreen({ id }: ProjectFormScreenProps) {
  return (
    <FeedbackContext.Provider value={null}>{id ? <EditProject id={id} /> : <NewProject />}</FeedbackContext.Provider>
  );
}

/** While the access is checked again, the last answer stays: then the typed words and the keyboard stay too. */
function NewProject() {
  const { company, work } = useWorkspace();
  const live = work?.company.id === company ? work : null;
  const [known, setKnown] = useState<WorkData | null>(live);
  if (live && live !== known) setKnown(live);
  const shown = live ?? (known?.company.id === company ? known : null);
  if (shown && mayCreateProject(shown.me.role)) return <NewForm work={shown} fresh={!!live} />;
  return (
    <PageFrame page={PAGE} title="New project" offlineTitle={OFFLINE}>
      {shown ? (
        <ScreenState
          icon={icons.lock}
          title="You cannot make a project"
          detail="Ask your manager when a project is missing."
        />
      ) : (
        <Loading label="Loading the form" />
      )}
    </PageFrame>
  );
}

function EditProject({ id }: { id: string }) {
  const { company, work } = useWorkspace();
  const { strip } = useConnection();
  const { read, detail } = useProject(id);
  const live = work?.company.id === company ? work : null;
  const denied = !!read.denied;
  const [known, setKnown] = useState<{ work: WorkData; detail: DatedDetail } | null>(null);
  const [round, setRound] = useState(0); // a new key builds the form new, with the newest values
  // A refusal takes everything away, also the typed words
  if (denied && known) setKnown(null);
  else if (live && detail && !denied && (known?.work !== live || known.detail !== detail)) setKnown({ work: live, detail });

  if (known?.detail.canEdit && !denied)
    return (
      <EditForm
        key={round}
        work={known.work}
        project={known.detail.project}
        fresh={!!live && !!detail}
        reload={read.retry}
        onReload={() => setRound(round + 1)}
      />
    );
  const tryAgain = { label: "Try again", icon: icons.retry, onPress: read.retry };
  return (
    <PageFrame page={PAGE} id={id} title="Edit project" offlineTitle={OFFLINE}>
      {denied ? (
        // Never say whether the project exists
        <ScreenState
          icon={icons.notAllowed}
          title="This project is not available to you"
          detail="Check the link, or ask the person who sent it."
          action={tryAgain}
        />
      ) : known ? (
        <ScreenState
          icon={icons.lock}
          title="You cannot change this project"
          detail="Ask the owner of the project when something must change."
        />
      ) : !read.error ? (
        <Loading label="Loading the form" />
      ) : isOffline(strip) && !strip?.server ? (
        <NeedsInternet title={OFFLINE} onRetry={read.retry} />
      ) : (
        <ScreenState
          icon={icons.failed}
          title="We could not load the form"
          detail="Check your internet, then try again."
          action={tryAgain}
        />
      )}
    </PageFrame>
  );
}

/** What the page needs from useProjectForm or useProjectSettings. */
type FormLogic = {
  fields: ProjectFields;
  set: (patch: Partial<ProjectFields>) => void;
  typed: boolean;
  locked: boolean;
  busy: boolean;
  /** Sent, but no answer came. Only the same data can go out again. */
  unknown: boolean;
  submit: (onCommitted: (id?: string) => void) => Promise<ProjectNotSaved>;
  /** Throws the typed values away. */
  discard: () => void;
  /** Gives up what was sent. The typed values stay. */
  unlock: () => void;
};
/** Only for a project that is there. */
type EditLogic = {
  project: DatedProject;
  /** Somebody else changed it while this person was typing. */
  changed: boolean;
  /** The newest version has all of it already. */
  alreadySaved: boolean;
  loadNewest: () => void;
  reload: () => void;
};

function NewForm({ work, fresh }: { work: WorkData; fresh: boolean }) {
  const { draft, set, typed, locked, submit, discard, action } = useProjectForm(work);
  return (
    <ProjectFormPage
      work={work}
      fresh={fresh}
      form={{
        fields: draft, set, typed, locked, submit, discard,
        busy: action.busy,
        unknown: !!action.attempt && !action.busy,
        unlock: action.abandon,
      }}
    />
  );
}

type EditFormProps = {
  work: WorkData;
  project: DatedProject;
  fresh: boolean;
  reload: () => void;
  onReload: () => void;
};

function EditForm({ work, project, fresh, reload, onReload }: EditFormProps) {
  const { fields, set, typed, locked, submit, discard, action, conflict, alreadySaved, loadNewest } =
    useProjectSettings(project, { onReload });
  // Nothing is typed here, so the newest version can come by itself
  const stale = conflict && !typed;
  const takeNewest = useEffectEvent(() => loadNewest());
  useEffect(() => {
    if (stale) takeNewest();
  }, [stale]);
  return (
    <ProjectFormPage
      work={work}
      fresh={fresh}
      // A change goes out with the version the person saw, so a lost answer locks nothing
      form={{ fields, set, typed, locked, submit, discard, busy: action.busy, unknown: false, unlock: action.abandon }}
      edit={{ project, changed: conflict && typed, alreadySaved: conflict && typed && alreadySaved, loadNewest, reload }}
    />
  );
}

const TASK_OWNERS = [
  { value: "actor", label: "The person who makes the task" },
  { value: "project_owner", label: "The project owner" },
  { value: "fixed", label: "One fixed person" },
] as const;

type ProjectFormPageProps = { work: WorkData; fresh: boolean; form: FormLogic; edit?: EditLogic };

function ProjectFormPage({ work, fresh, form, edit }: ProjectFormPageProps) {
  const { company } = useWorkspace();
  const { strip: connection } = useConnection();
  const say = useMessage();
  const { fields, locked, busy } = form;
  const project = edit?.project;
  const { freePage, question } = useLeaveQuestion(form.typed && !locked, form.discard);
  const [tried, setTried] = useState(false); // the button was pressed: now also show what is missing
  const [lost, setLost] = useState(false); // a change was sent and no answer came
  const [sheet, setSheet] = useState<"department" | "status" | "discard" | null>(null);
  const [failure, setFailure] = useState("");
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const alreadySaved = !!edit?.alreadySaved;
  const changed = !!edit?.changed && !alreadySaved;
  const unknown = form.unknown || (lost && !edit?.changed && !busy);
  const problems = projectProblems(fields, work);
  const errorAt = (place: ProjectPlace) =>
    locked ? undefined : problems.find((one) => one.place === place && (tried || !one.missing))?.text;

  const worker = ownWorkerOf(fields); // nobody reviews the own work
  const set = (patch: Partial<ProjectFields>) => {
    if (failure) setFailure("");
    const next = { ...fields, ...patch };
    const reviewsOwnWork = !!next.defaultReviewerId && next.defaultReviewerId === ownWorkerOf(next);
    form.set(reviewsOwnWork ? { ...patch, defaultReviewerId: "" } : patch);
  };

  const zone = work.company.timezone || "Asia/Kolkata";
  const ownDepartment = work.me.role === "head";
  const departments = allowedDepartments(work, project?.departmentId);
  const department = fields.departmentId
    ? (work.departments.find(({ id }) => id === fields.departmentId)?.name ?? "A department")
    : ownDepartment
      ? undefined
      : "No department";
  // Who is in the team already can stay in it
  const inTeam = [...fields.memberIds, ...(project?.memberIds ?? [])];
  const scope = new Set(allowedOwners(work).map(({ id }) => id));
  const team = work.people.filter(({ id }) => scope.has(id) || inTeam.includes(id));

  function finish(id: string | undefined) {
    say({ kind: "done", title: project ? "Project saved" : "Project created" });
    // Somebody who left the page in the meantime stays where they are
    if (!alive.current) return;
    freePage();
    if (project && router.canGoBack()) router.back();
    else if (id) router.replace({ pathname: "/project/[id]", params: { company, id } });
    else router.dismissTo({ pathname: "/(tabs)/project-list", params: { company } });
  }

  async function save() {
    if (busy) return;
    if (alreadySaved) {
      form.discard();
      finish(project?.id);
      return;
    }
    if (!locked && problems.length) {
      setTried(true);
      const missing = problems.filter((one) => one.missing).length;
      say({
        kind: "missing",
        title: missing > 1 ? `${missing} things are missing` : problems[0].note,
        detail: problems[0].text,
      });
      return;
    }
    if (changed) {
      say({ kind: "missing", title: "Somebody changed this project", detail: "Look at the red box above first." });
      return;
    }
    if (phoneOffline(connection)) {
      say({ kind: "failed", title: "No internet", detail: "Your text stays here. Try again when you are online." });
      return;
    }
    if (!fresh) {
      say({ kind: "info", title: "We are checking your access", detail: "Your text stays here. Try again in a moment." });
      return;
    }
    setFailure("");
    const answer = await form.submit((id) => finish(id || project?.id));
    setLost(!!edit && answer?.kind === "lost");
    if (!answer) return;
    if (answer.kind === "refused") {
      // The server said no, so nothing was saved: every field can be changed again
      form.unlock();
      setFailure(answer.text);
    } else if (answer.kind === "conflict")
      setFailure("Somebody else changed this project. Your text is kept. The newest version is loading.");
    // The newest version says what the server has, or that this person may not see it any more
    edit?.reload();
  }

  const note = busy
    ? project
      ? "Saving the project"
      : "Creating the project"
    : alreadySaved
      ? "Saved already"
      : unknown
        ? "No answer yet"
        : changed
          ? "Somebody changed it"
          : (problems[0]?.note ?? (project ? "Ready to save" : "Ready to create"));

  return (
    <PageFrame
      page={PAGE}
      id={project?.id}
      title={project ? "Edit project" : "New project"}
      subtitle={project?.name.trim()}
      offlineTitle={OFFLINE}
      strip={
        <ActionStrip note={note} noteIcon={icons.record}>
          {unknown ? <Button label="Discard" icon={icons.close} onPress={() => setSheet("discard")} /> : null}
          <Button
            kind="primary"
            label={alreadySaved ? "Done" : unknown ? "Send again" : project ? "Save" : "Create project"}
            icon={unknown ? icons.retry : icons.check}
            busy={busy}
            busyLabel={project ? "Saving…" : "Creating…"}
            testID="project-save"
            onPress={() => void save()}
          />
        </ActionStrip>
      }
    >
      <View testID="project-form" style={styles.form}>
        {alreadySaved ? <Notice kind="green" text="The project has your changes already. You can close the form." /> : null}
        {unknown ? (
          <Notice
            kind="red"
            icon={project ? undefined : icons.lock}
            text={
              project
                ? "We do not know if the project was saved. Your text is kept. Send again is safe: it never saves over somebody else."
                : "We do not know if the project was created. The form is locked. Send again is safe: it never makes a second project."
            }
          />
        ) : null}
        {changed ? (
          <Notice
            kind="red"
            text="Somebody else changed this project. What you typed stays here until you load the newest version. Then make your change again."
            action={{ label: "Load the newest version", onPress: () => edit?.loadNewest() }}
          />
        ) : failure && !unknown && !alreadySaved ? (
          <Notice kind="red" text={failure} />
        ) : null}

        <View pointerEvents={locked ? "none" : "auto"} style={styles.fields}>
          <Field
            label="Project name"
            required
            maxLength={PROJECT_MOST.name}
            value={fields.name}
            onChangeText={(name) => set({ name })}
            editable={!locked}
            error={errorAt("name")}
            testID="project-name"
          />
          <Field
            label="Description"
            multiline
            maxLength={PROJECT_MOST.description}
            value={fields.description}
            onChangeText={(description) => set({ description })}
            editable={!locked}
            testID="project-description"
          />
          <SelectField
            label="Department"
            required={ownDepartment}
            icon={icons.place}
            value={department}
            placeholder="Choose the department"
            error={errorAt("department")}
            onPress={() => setSheet("department")}
          />
          <PersonPicker
            label="Owner"
            required
            people={asChoices(work, allowedOwners(work, fields.ownerId))}
            value={fields.ownerId ? [fields.ownerId] : []}
            error={errorAt("owner")}
            onChange={([ownerId = ""]) => set({ ownerId })}
          />
          <PersonPicker
            label="Team"
            multiple
            intro="They can see the project. The owner stays responsible."
            people={asChoices(work, team)}
            value={fields.memberIds}
            error={errorAt("team")}
            onChange={(memberIds) => set({ memberIds })}
          />
          {fields.startDate !== undefined ? (
            <DateField
              label="Start date"
              value={fields.startDate}
              zone={zone}
              onChange={(startDate) => set({ startDate })}
            />
          ) : null}
          <DateField
            label="End date"
            value={fields.dueDate}
            zone={zone}
            error={errorAt("dates")}
            onChange={(dueDate) => set({ dueDate })}
          />
          {project ? (
            <SelectField
              label="Status"
              icon={icons.projects}
              value={projectStatusOptions.find(({ value }) => value === fields.status)?.label}
              onPress={() => setSheet("status")}
            />
          ) : null}

          <Text accessibilityRole="header" style={styles.heading}>
            New tasks in this project
          </Text>
          <FieldFrame label="Who owns a new task?">
            <Card flush>
              <View accessibilityRole="radiogroup" accessibilityLabel="Who owns a new task?">
                {TASK_OWNERS.map(({ value, label }) => (
                  <RadioRow
                    key={value}
                    label={label}
                    selected={fields.taskOwnerPolicy === value}
                    onPress={() => set({ taskOwnerPolicy: value })}
                  />
                ))}
              </View>
            </Card>
          </FieldFrame>
          {fields.taskOwnerPolicy === "fixed" ? (
            <PersonPicker
              label="Task owner"
              required
              people={asChoices(work, allowedOwners(work, fields.defaultTaskOwnerId))}
              value={fields.defaultTaskOwnerId ? [fields.defaultTaskOwnerId] : []}
              error={errorAt("taskOwner")}
              onChange={([defaultTaskOwnerId = ""]) => set({ defaultTaskOwnerId })}
            />
          ) : null}
          <Card flush>
            <OnOff
              inCard
              label="A reviewer must accept the work"
              icon={icons.review}
              value={fields.defaultRequiresApproval}
              onChange={(defaultRequiresApproval) => set({ defaultRequiresApproval })}
            />
          </Card>
          <PersonPicker
            label="Reviewer"
            required={fields.defaultRequiresApproval}
            icon={icons.reviewer}
            none={fields.defaultRequiresApproval ? undefined : "No reviewer"}
            placeholder="Who checks the work?"
            note="The owner cannot check the own work."
            people={asChoices(work, allowedReviewers(work, worker))}
            value={fields.defaultReviewerId ? [fields.defaultReviewerId] : []}
            error={errorAt("reviewer")}
            onChange={([defaultReviewerId = ""]) => set({ defaultReviewerId })}
          />
        </View>
      </View>

      <TaskChoiceSheet
        open={sheet === "department"}
        title="Department"
        search="Find a department"
        choices={departments.map(({ id, name }) => ({ id, label: name }))}
        none={ownDepartment ? undefined : "No department"}
        value={fields.departmentId ? [fields.departmentId] : []}
        onChange={([departmentId = ""]) => set({ departmentId })}
        onClose={() => setSheet(null)}
      />
      <TaskChoiceSheet
        open={sheet === "status"}
        title="Status"
        choices={projectStatusOptions.map(({ value, label }) => ({ id: value, label }))}
        value={[fields.status]}
        onChange={([status]) => set({ status })}
        onClose={() => setSheet(null)}
      />
      {question}
      <ConfirmSheet
        open={sheet === "discard"}
        title={project ? "Discard your changes?" : "Discard what you sent?"}
        detail={
          project
            ? "They may be saved already. The form then shows the project as it is now."
            : "The project may be there already. Look in Projects first, so that it does not stand there twice. Your text stays here."
        }
        confirmLabel="Discard"
        confirmIcon={icons.close}
        danger
        onConfirm={() => {
          setSheet(null);
          setLost(false);
          if (!edit) form.unlock();
          else {
            edit.loadNewest();
            edit.reload();
          }
        }}
        onClose={() => setSheet(null)}
      />
    </PageFrame>
  );
}

type DateFieldProps = { label: string; value: string; zone: string; error?: string; onChange: (day: string) => void };

/** A day that can also be taken away again. */
function DateField({ label, value, zone, error, onChange }: DateFieldProps) {
  const words = label.toLowerCase();
  return (
    <View style={styles.date}>
      <DateChoice
        label={label}
        sheetTitle={`Pick the ${words}`}
        timeZone={zone}
        value={value}
        error={error}
        onChange={onChange}
      />
      {value ? (
        <TextButton
          small
          label={`Remove the ${words}`}
          icon={icons.remove}
          style={styles.remove}
          onPress={() => onChange("")}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  form: { padding: space.lg, paddingBottom: space.xxl, gap: space.lg },
  fields: { gap: space.xl },
  heading: { ...text.section, color: color.ink },
  date: { gap: space.xs },
  remove: { alignSelf: "flex-start" },
});
