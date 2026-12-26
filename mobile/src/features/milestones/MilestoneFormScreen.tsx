// No drawing: follows NewTask
// M11-T21.4: a new milestone of a project, or a change of one. Address: /milestone/new?project=... and
// /milestone/<id>?edit=1.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { ProjectDetail } from "../../execution";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { FactGrid } from "../../ui/FactGrid";
import { Field, FieldFrame } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { PersonPicker } from "../../ui/PersonPicker";
import { ScreenState } from "../../ui/ScreenState";
import { SelectField } from "../../ui/SelectField";
import { TextButton } from "../../ui/TextButton";
import { color, space, text } from "../../ui/theme";
import { useProject } from "../projects/useProject";
import { phoneOffline } from "../shell/connection";
import { PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkData } from "../shell/workspaceTypes";
import { TaskChoiceSheet } from "../tasks/TaskChoiceSheet";
import { statusWordOf } from "../tasks/taskDetailWords";
import { allowedReviewers, asChoices } from "../tasks/taskPeople";
import { DeadlineFields } from "./DeadlineFields";
import type { DatedMilestone } from "./milestoneWords";
import { useLeaveQuestion } from "./useLeaveQuestion";
import { useMilestone } from "./useMilestone";
import { MILESTONE_MOST, useMilestoneForm, type MilestonePlace } from "./useMilestoneForm";

const PAGE = "/milestone/[id]";
const OFFLINE = "This form needs internet";

export type MilestoneFormScreenProps = {
  project?: string; // a new milestone of this project
  milestone?: string; // change this one
};

export function MilestoneFormScreen({ project = "", milestone }: MilestoneFormScreenProps) {
  return milestone ? <EditMilestone id={milestone} /> : <NewMilestone project={project} />;
}

function NewMilestone({ project }: { project: string }) {
  const { read, detail } = useProject(project);
  return (
    <FormGate
      title="New milestone"
      denied={!!read.denied}
      error={read.error}
      reload={read.retry}
      project={detail}
      allowed={!!detail?.canEdit}
    />
  );
}

function EditMilestone({ id }: { id: string }) {
  const { milestone, detail, denied, error, reload } = useMilestone(id);
  return (
    <FormGate
      title="Edit milestone"
      denied={denied}
      error={error}
      reload={reload}
      project={detail}
      milestone={milestone}
      allowed={!!milestone?.canEdit}
      waits={!milestone}
    />
  );
}

type Known = { company: string; work: WorkData; project: ProjectDetail; milestone?: DatedMilestone; allowed: boolean };
type FormGateProps = {
  title: string;
  denied: boolean;
  error?: string;
  reload: () => void;
  project?: ProjectDetail;
  milestone?: DatedMilestone;
  allowed: boolean;
  waits?: boolean;
};

/**
 * While the access is checked again, the last answer stays: then the fields stay on the page, with their text and the
 * keyboard. A refusal takes everything away.
 */
function FormGate({ title, denied, error, reload, project, milestone, allowed, waits = false }: FormGateProps) {
  const { company, work } = useWorkspace();
  const [known, setKnown] = useState<Known | null>(null);
  if (denied && known) setKnown(null);
  else if (
    work &&
    project &&
    !waits &&
    !denied &&
    (known?.company !== company ||
      known.work !== work ||
      known.project !== project ||
      known.milestone !== milestone ||
      known.allowed !== allowed)
  )
    setKnown({ company, work, project, milestone, allowed });

  if (known?.company === company && !denied && known.allowed)
    return <MilestoneFormPage key={company} title={title} fresh={!!work && !!project && !waits} {...known} />;
  return (
    <PageFrame page={PAGE} title={title} offlineTitle={OFFLINE}>
      {denied || (known?.company === company && !known.allowed) ? (
        <ScreenState
          icon={icons.lock}
          title={title === "New milestone" ? "You cannot make a milestone here" : "You cannot change this milestone"}
          detail="Ask the owner of the project when something must change."
        />
      ) : error ? (
        <ScreenState
          icon={icons.failed}
          title="We could not load the form"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: reload }}
        />
      ) : (
        <Loading label="Loading the form" />
      )}
    </PageFrame>
  );
}

function MilestoneFormPage({
  title,
  fresh,
  company,
  work,
  project,
  milestone,
}: Known & { title: string; fresh: boolean }) {
  const { strip: connection } = useConnection();
  const say = useMessage();
  const form = useMilestoneForm({ project, milestone, work });
  const { fields, problems, locked, unknown } = form;
  const { freePage, question } = useLeaveQuestion(form.typed && !unknown, form.discard);
  const [tried, setTried] = useState(false); // Save was pressed: now also show what is missing
  const [choosing, setChoosing] = useState(false);
  const [throwing, setThrowing] = useState(false);
  const [failure, setFailure] = useState("");

  const errorAt = (place: MilestonePlace) =>
    tried && !locked ? problems.find((one) => one.place === place)?.text : undefined;
  const nameOf = (id: string) => work.people.find((person) => person.id === id)?.name ?? "Not in the company any more";

  // Tasks of this project. A cancelled one can never be finished
  const inProject = work.tasks.filter(
    (task) => task.projectId === project.project.id && (task.status !== "cancelled" || fields.taskIds.includes(task.id)),
  );
  const choices = [
    ...inProject.map((task) => ({
      id: task.id,
      label: task.title,
      detail: statusWordOf(task.status),
      words: task.code,
    })),
    ...fields.taskIds
      .filter((id) => !inProject.some((task) => task.id === id))
      .map((id) => ({ id, label: "A task you cannot open" })),
  ];
  const chosen = fields.taskIds.map((id) => choices.find((one) => one.id === id)?.label ?? "");

  const owners = allowedReviewers(work, "");
  const reviewers = allowedReviewers(work, fields.ownerId);

  function leave(id: string) {
    freePage();
    if (milestone && router.canGoBack()) router.back();
    else router.replace({ pathname: "/milestone/[id]", params: { company, id } });
  }

  async function save() {
    if (form.busy) return;
    if (!unknown && problems.length) {
      setTried(true);
      say({
        kind: "missing",
        title: problems.length > 1 ? `${problems.length} things are missing` : problems[0].note,
        detail: problems[0].text,
      });
      return;
    }
    if (form.changed) {
      say({ kind: "missing", title: "Somebody changed this milestone", detail: "Look at the red box above first." });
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
    const refused = await form.save((id) => {
      say({ kind: "done", title: milestone ? "Milestone saved" : "Milestone created" });
      leave(id);
    });
    if (refused) setFailure(refused);
  }

  return (
    <PageFrame
      page={PAGE}
      id={milestone?.id}
      title={title}
      subtitle={project.project.name}
      offlineTitle={OFFLINE}
      strip={
        <ActionStrip
          aboveTabs
          note={
            form.busy
              ? "Saving the milestone"
              : unknown
                ? "No answer yet"
                : problems.length > 1
                  ? `${problems.length} things are missing`
                  : (problems[0]?.note ?? "Ready to save")
          }
          noteIcon={icons.record}
        >
          {unknown ? <Button label="Discard" icon={icons.close} onPress={() => setThrowing(true)} /> : null}
          <Button
            kind="primary"
            label={unknown ? "Send again" : "Save"}
            icon={unknown ? icons.retry : icons.check}
            busy={form.busy}
            busyLabel="Saving…"
            testID="milestone-save"
            onPress={() => void save()}
          />
        </ActionStrip>
      }
    >
      <View testID="milestone-form" style={styles.form}>
        {unknown ? (
          <Notice
            kind="red"
            icon={icons.lock}
            text="We do not know if the milestone was saved. The form is locked. Send again is safe: it is never saved twice."
          />
        ) : null}
        {failure && !unknown && !form.changed ?<Notice kind="red" text={failure} /> : null}
        {form.changed ? (
          <View style={styles.changed}>
            <Notice
              kind="red"
              text="Somebody else changed this milestone while you wrote. Your text is kept."
              action={{ label: "Go on with my text", onPress: form.goOn }}
            />
            <TextButton label="Show the new version instead" onPress={form.discard} />
          </View>
        ) : null}

        <View pointerEvents={locked ? "none" : "auto"} style={styles.fields}>
          <Field
            label="Title"
            required
            placeholder="What is reached then?"
            maxLength={MILESTONE_MOST.title}
            value={fields.title}
            onChangeText={(next) => form.set({ title: next })}
            editable={!locked}
            error={errorAt("title")}
            testID="milestone-title"
          />
          <Field
            label="Description"
            multiline
            maxLength={MILESTONE_MOST.description}
            value={fields.description}
            onChangeText={(description) => form.set({ description })}
            editable={!locked}
            testID="milestone-description"
          />

          <View style={styles.lines}>
            <Text accessibilityRole="header" style={styles.heading}>
              What must be true
            </Text>
            <Text style={styles.help}>The reviewer checks every line. Write one thing in each.</Text>
            {fields.lines.map(({ id, text: words }, index) => (
              <View key={id} style={styles.oneLine}>
                <Field
                  label={`Line ${index + 1}`}
                  required={index === 0}
                  multiline
                  maxLength={MILESTONE_MOST.line}
                  value={words}
                  onChangeText={(next) => form.setLine(id, next)}
                  editable={!locked}
                  error={index === 0 ? errorAt("lines") : undefined}
                />
                {fields.lines.length > 1 ? (
                  <TextButton
                    small
                    label="Remove"
                    spokenLabel={`Remove line ${index + 1}`}
                    icon={icons.remove}
                    style={styles.remove}
                    onPress={() => form.removeLine(id)}
                  />
                ) : null}
              </View>
            ))}
            {fields.lines.length < MILESTONE_MOST.lines ? (
              <Button label="Add line" icon={icons.add} testID="milestone-add-line" onPress={form.addLine} />
            ) : null}
          </View>

          {choices.length ? (
            <SelectField
              label="Tasks"
              required
              icon={icons.tasks}
              value={
                chosen.length > 2 ? `${chosen[0]} and ${chosen.length - 1} more` : chosen.join(", ") || undefined
              }
              placeholder="Choose the tasks"
              help="All of them must be done before the review."
              error={errorAt("tasks")}
              onPress={() => setChoosing(true)}
            />
          ) : (
            <FieldFrame label="Tasks" required error={errorAt("tasks")}>
              <Notice
                text="This project has no tasks yet. Make a task first."
                action={{
                  label: "New task",
                  onPress: () =>
                    router.push({ pathname: "/task/new", params: { company, project: project.project.id } }),
                }}
              />
            </FieldFrame>
          )}

          {form.people ? (
            <>
              <PersonPicker
                label="Owner"
                required
                people={asChoices(work, owners)}
                value={fields.ownerId ? [fields.ownerId] : []}
                error={errorAt("owner")}
                // Nobody checks the own work
                onChange={([ownerId = ""]) =>
                  form.set({ ownerId, ...(fields.reviewerId === ownerId ? { reviewerId: "" } : {}) })
                }
              />
              <PersonPicker
                label="Reviewer"
                required
                icon={icons.reviewer}
                placeholder="Who checks it?"
                people={asChoices(work, reviewers)}
                value={fields.reviewerId ? [fields.reviewerId] : []}
                note="The owner cannot check the own work."
                error={errorAt("reviewer")}
                onChange={([reviewerId = ""]) => form.set({ reviewerId })}
              />
            </>
          ) : (
            <View style={styles.people}>
              <FactGrid
                facts={[
                  { icon: icons.person, label: "Owner", value: nameOf(fields.ownerId) },
                  { icon: icons.reviewer, label: "Reviewer", value: nameOf(fields.reviewerId) },
                ]}
              />
              <Text style={styles.help}>Only somebody who can change the project can choose other people.</Text>
            </View>
          )}

          <DeadlineFields
            label="End date"
            required
            value={fields.deadline}
            read={form.read}
            onChange={form.setDeadline}
            companyZone={work.company.timezone || "Asia/Kolkata"}
            tried={tried && !locked}
          />
          {form.dateMoved ? (
            <Field
              label="Why does the date change?"
              required
              multiline
              maxLength={MILESTONE_MOST.reason}
              value={fields.dateReason}
              onChangeText={(dateReason) => form.set({ dateReason })}
              editable={!locked}
              error={errorAt("dateReason")}
              testID="milestone-date-reason"
            />
          ) : null}
        </View>
      </View>

      <TaskChoiceSheet
        open={choosing}
        title="Tasks of this milestone"
        search="Find a task"
        multiple
        choices={choices}
        value={fields.taskIds}
        onChange={(taskIds) => form.set({ taskIds })}
        onClose={() => setChoosing(false)}
      />
      {question}
      <ConfirmSheet
        open={throwing}
        title="Discard this form?"
        detail="The milestone may be saved already. Look at the project before you write it again."
        confirmLabel="Discard"
        confirmIcon={icons.close}
        danger
        onConfirm={() => {
          setThrowing(false);
          form.discard();
          setTried(false);
        }}
        onClose={() => setThrowing(false)}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  form: { padding: space.lg, paddingBottom: space.xxl, gap: space.lg },
  fields: { gap: space.xl },
  changed: { gap: space.snug, alignItems: "flex-start" },
  lines: { gap: space.md },
  heading: { ...text.section, color: color.ink },
  help: { ...text.note, color: color.sub },
  oneLine: { gap: space.xs },
  remove: { alignSelf: "flex-start" },
  people: { gap: space.snug },
});
