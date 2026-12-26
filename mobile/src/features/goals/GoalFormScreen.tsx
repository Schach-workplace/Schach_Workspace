// No drawing: follows NewTask
// M6-T04.3: a new goal, or a change of one. Address: /goals/form and /goals/form?id=...
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { GoalDetail } from "../../../../shared/goals/types";
import { useExecutionRead } from "../../execution";
import { FeedbackContext } from "../../feedback";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { DateChoice } from "../../ui/DateChoice";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { PersonPicker } from "../../ui/PersonPicker";
import { RadioRow } from "../../ui/RadioRow";
import { ScreenState } from "../../ui/ScreenState";
import { SelectField } from "../../ui/SelectField";
import { TextButton } from "../../ui/TextButton";
import { color, space, text } from "../../ui/theme";
import { TimeField } from "../../ui/TimeField";
import { companyDate } from "../../workDates";
import { useLeaveQuestion } from "../milestones/useLeaveQuestion";
import { phoneOffline } from "../shell/connection";
import { isOffline, PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkData } from "../shell/workspaceTypes";
import { TaskChoiceSheet } from "../tasks/TaskChoiceSheet";
import { statusWordOf } from "../tasks/taskDetailWords";
import { allowedDepartments, allowedOwners, asChoices, needsDepartment } from "../tasks/taskPeople";
import { mayMakeGoal } from "./GoalsScreen";
import { GOAL_MOST, useGoalForm, type EditableGoal, type GoalPlace } from "./useGoalForm";

const PAGE = "/goals/form";
const OFFLINE = "This form needs internet";
const CONFLICT = "Someone changed this goal. Load it again. What you wrote stays here.";

export type GoalFormScreenProps = { id?: string };

/** The old banner would say each error once more. Here every error stands on the page. */
export function GoalFormScreen({ id }: GoalFormScreenProps) {
  return <FeedbackContext.Provider value={null}>{id ? <EditGoal id={id} /> : <NewGoal />}</FeedbackContext.Provider>;
}

function NewGoal() {
  const { work } = useWorkspace();
  return <FormGate title="New goal" allowed={mayMakeGoal(work?.me.role)} />;
}

function EditGoal({ id }: { id: string }) {
  const read = useExecutionRead<GoalDetail>(`/goals/${id}`);
  return (
    <FormGate
      title="Edit goal"
      id={id}
      detail={read.data}
      waits={!read.data}
      denied={!!read.denied}
      error={read.error}
      reload={read.retry}
      allowed={!!read.data?.canEdit}
    />
  );
}

type Known = { work: WorkData; goal?: EditableGoal; allowed: boolean };
type FormGateProps = {
  title: string;
  id?: string;
  detail?: GoalDetail;
  allowed: boolean;
  waits?: boolean;
  denied?: boolean;
  error?: string;
  reload?: () => void;
};

/** While the access is checked again, the last answer stays, with the typed words. A refusal takes everything away. */
function FormGate({ title, id, detail, allowed, waits = false, denied = false, error, reload }: FormGateProps) {
  const { work, company } = useWorkspace();
  const { strip } = useConnection();
  const [known, setKnown] = useState<Known | null>(null);
  const goal = detail?.goal;
  if (denied && known) setKnown(null);
  else if (work && !waits && !denied && (known?.work !== work || known.goal !== goal || known.allowed !== allowed))
    setKnown({ work, goal, allowed });

  if (known?.allowed && !denied)
    return <GoalFormPage title={title} fresh={!!work && !waits} reload={reload} work={known.work} goal={known.goal} />;
  return (
    <PageFrame page={PAGE} id={id} title={title} offlineTitle={OFFLINE}>
      {denied || known ? (
        <ScreenState
          icon={icons.lock}
          title={id ? "You cannot change this goal" : "You cannot make a goal"}
          detail={id ? "Ask a leader when something must change." : "Ask your manager when a goal is missing."}
          action={{ label: "See all goals", onPress: () => router.dismissTo({ pathname: "/goals", params: { company } }) }}
        />
      ) : error && reload ? (
        <ScreenState
          icon={isOffline(strip) ? icons.offline : icons.failed}
          title="The goal did not load"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: reload }}
        />
      ) : (
        <Loading label="Loading the form" />
      )}
    </PageFrame>
  );
}

type GoalFormPageProps = { title: string; fresh: boolean; reload?: () => void; work: WorkData; goal?: EditableGoal };

function GoalFormPage({ title, fresh, reload, work, goal }: GoalFormPageProps) {
  const { company } = useWorkspace();
  const { strip: connection } = useConnection();
  const say = useMessage();
  const zone = work.company.timezone || "Asia/Kolkata";
  const form = useGoalForm({ goal, work, zone });
  const { fields, problems, locked, unknown } = form;
  const { freePage, question } = useLeaveQuestion(form.typed && !unknown, form.discard);
  const [tried, setTried] = useState(false); // Save was pressed: now also show what is missing
  const [sheet, setSheet] = useState<"department" | "tasks" | "discard" | null>(null);
  const [failure, setFailure] = useState<{ text: string; place?: GoalPlace } | null>(null);

  const errorAt = (place: GoalPlace) =>
    failure?.place === place
      ? failure.text
      : tried && !locked
        ? problems.find((one) => one.place === place)?.text
        : undefined;
  const set: typeof form.set = (patch) => {
    if (failure) setFailure(null);
    form.set(patch);
  };

  const owners = allowedOwners(work, goal?.ownerId);
  const departments = allowedDepartments(work, goal?.departmentId);
  const department = fields.departmentId
    ? (work.departments.find((one) => one.id === fields.departmentId)?.name ?? "A department")
    : needsDepartment(work)
      ? undefined
      : "Company";
  const tasks = [
    ...work.tasks
      .filter((task) => task.status !== "cancelled" || fields.taskIds.includes(task.id))
      .map((task) => ({ id: task.id, label: task.title, detail: statusWordOf(task.status), words: task.code })),
    ...fields.taskIds
      .filter((id) => !work.tasks.some((task) => task.id === id))
      .map((id) => ({ id, label: "A task you cannot open" })),
  ];
  const chosen = fields.taskIds.map((id) => tasks.find((one) => one.id === id)?.label ?? "");

  async function save() {
    if (form.busy) return;
    if (!unknown && problems.length) {
      setTried(true);
      setFailure(null);
      say({
        kind: "missing",
        title: problems.length > 1 ? `${problems.length} things are missing` : problems[0].note,
        detail: problems[0].text,
      });
      return;
    }
    if (form.changed) {
      say({ kind: "missing", title: "Someone changed this goal", detail: "Look at the red box above first." });
      return;
    }
    if (phoneOffline(connection)) {
      say({ kind: "failed", title: "No internet", detail: "What you wrote stays here. Try again when you are online." });
      return;
    }
    if (!fresh) {
      say({ kind: "info", title: "We are checking your access", detail: "What you wrote stays here. Try again in a moment." });
      return;
    }
    setFailure(null);
    const answer = await form.save();
    if (!answer) return;
    if (answer.kind === "conflict") {
      setFailure({ text: CONFLICT });
      reload?.();
    } else if (answer.kind === "refused") setFailure({ text: answer.text, place: answer.place });
    else if (answer.kind === "saved") {
      say({ kind: "done", title: goal ? "Goal saved" : "Goal created" });
      freePage();
      if (goal && router.canGoBack()) router.back();
      else if (answer.id) router.replace({ pathname: "/goals/[id]", params: { company, id: answer.id } });
      else router.replace({ pathname: "/goals", params: { company } });
    }
  }

  return (
    <PageFrame
      page={PAGE}
      id={goal?.id}
      title={title}
      subtitle={goal?.name}
      offlineTitle={OFFLINE}
      strip={
        <ActionStrip
          note={
            form.busy ? "Saving the goal" : unknown ? "No answer yet" : (problems[0]?.note ?? "Ready to save")
          }
          noteIcon={icons.record}
        >
          {unknown ? <Button label="Discard" icon={icons.close} onPress={() => setSheet("discard")} /> : null}
          <Button
            kind="primary"
            label={unknown ? "Send again" : "Save goal"}
            icon={unknown ? icons.retry : icons.check}
            busy={form.busy}
            busyLabel="Saving…"
            testID="goal-save"
            onPress={() => void save()}
          />
        </ActionStrip>
      }
    >
      <View testID="goal-form" style={styles.form}>
        {unknown ? (
          <Notice
            kind="red"
            icon={icons.lock}
            text="We do not know if the goal was saved. The form is locked. Send again is safe: it is never saved twice."
          />
        ) : null}
        {form.changed ? (
          <View style={styles.changed}>
            <Notice
              kind="red"
              text={CONFLICT}
              action={{
                label: "Load it again",
                onPress: () => {
                  form.loadAgain();
                  setFailure(null);
                },
              }}
            />
            <TextButton
              label="Throw my text away"
              onPress={() => {
                form.discard();
                setFailure(null);
              }}
            />
          </View>
        ) : failure && !failure.place && !unknown ? (
          <Notice kind="red" text={failure.text} />
        ) : null}

        <View pointerEvents={locked ? "none" : "auto"} style={styles.fields}>
          <Field
            label="What do you want to reach?"
            required
            maxLength={GOAL_MOST.name}
            value={fields.name}
            onChangeText={(name) => set({ name })}
            editable={!locked}
            error={errorAt("name")}
            testID="goal-name"
          />
          <Field
            label="More about it"
            multiline
            maxLength={GOAL_MOST.description}
            value={fields.description}
            onChangeText={(description) => set({ description })}
            editable={!locked}
            error={errorAt("description")}
            testID="goal-description"
          />
          <PersonPicker
            label="Owner"
            required
            people={asChoices(work, owners)}
            value={fields.ownerId ? [fields.ownerId] : []}
            error={errorAt("owner")}
            onChange={([ownerId = ""]) => set({ ownerId })}
          />
          <SelectField
            label="For"
            required
            icon={fields.departmentId ? icons.factory : icons.place}
            value={department}
            placeholder="Choose the department"
            error={errorAt("department")}
            onPress={() => setSheet("department")}
          />
          <Field
            label="Unit"
            required
            help="For example % or partners"
            maxLength={GOAL_MOST.unit}
            value={fields.unit}
            onChangeText={(unit) => set({ unit })}
            editable={!locked}
            error={errorAt("unit")}
            testID="goal-unit"
          />
          <Field
            label="Short name of what is measured"
            help="For example: Rework now"
            maxLength={GOAL_MOST.measureName}
            value={fields.measureName}
            onChangeText={(measureName) => set({ measureName })}
            editable={!locked}
            error={errorAt("measureName")}
            testID="goal-measure-name"
          />
          <Field
            label="Started at"
            required
            keyboardType="decimal-pad"
            value={fields.baseline}
            onChangeText={(baseline) => set({ baseline })}
            editable={!locked}
            error={errorAt("baseline")}
            testID="goal-baseline"
          />
          <Field
            label="Target"
            required
            keyboardType="decimal-pad"
            help={form.direction}
            value={fields.target}
            onChangeText={(target) => set({ target })}
            editable={!locked}
            error={errorAt("target")}
            testID="goal-target"
          />
          <DateChoice
            label="Due"
            required
            sheetTitle="Pick the due day"
            timeZone={zone}
            value={fields.dueDate}
            error={errorAt("due")}
            onChange={(dueDate) => set({ dueDate })}
          />
          <SelectField
            label="Tasks that move this number"
            icon={icons.tasks}
            value={chosen.length > 2 ? `${chosen[0]} and ${chosen.length - 1} more` : chosen.join(", ") || undefined}
            placeholder="Choose tasks"
            error={errorAt("tasks")}
            onPress={() => setSheet("tasks")}
          />

          {form.needsResult ? (
            <View style={styles.fields}>
              {form.unitMoved ? <Text style={styles.help}>A new unit needs a new result in that unit.</Text> : null}
              <Field
                label="Value now"
                required
                keyboardType="decimal-pad"
                value={fields.value}
                onChangeText={(value) => set({ value })}
                editable={!locked}
                error={errorAt("value")}
                testID="goal-value"
              />
              <DateChoice
                label="Measured on"
                required
                days="back"
                sheetTitle="Pick the day of the result"
                timeZone={zone}
                max={companyDate(new Date(), zone)}
                value={fields.date}
                onChange={(date) => set({ date, instant: "" })}
              />
              <View>
                <TimeField
                  label="Time"
                  required
                  step={5}
                  value={fields.time}
                  // A time in the future or one that comes twice is told at once
                  error={failure?.place === "when" ? failure.text : problems.find((one) => one.place === "when")?.text}
                  onChange={(time) => set({ time, instant: "" })}
                />
                {form.choices?.map((at, index) => (
                  <RadioRow
                    key={at}
                    label={index === 0 ? "The first time" : "The second time"}
                    detail="The clock goes back on this day."
                    selected={fields.instant === at}
                    onPress={() => set({ instant: at })}
                  />
                ))}
              </View>
              <Field
                label="Where does this number come from?"
                required
                multiline
                maxLength={GOAL_MOST.reason}
                value={fields.measurementReason}
                onChangeText={(measurementReason) => set({ measurementReason })}
                editable={!locked}
                error={errorAt("source")}
                testID="goal-source"
              />
            </View>
          ) : null}
          {goal ? (
            <Field
              label="Why do you change it?"
              required
              multiline
              maxLength={GOAL_MOST.reason}
              value={fields.reason}
              onChangeText={(reason) => set({ reason })}
              editable={!locked}
              error={errorAt("reason")}
              testID="goal-reason"
            />
          ) : null}
        </View>
      </View>

      <TaskChoiceSheet
        open={sheet === "department"}
        title="For whom is this goal?"
        search="Find a department"
        choices={departments.map(({ id, name }) => ({ id, label: name }))}
        none={needsDepartment(work) ? undefined : "Company"}
        value={fields.departmentId ? [fields.departmentId] : []}
        onChange={([departmentId = ""]) => set({ departmentId })}
        onClose={() => setSheet(null)}
      />
      <TaskChoiceSheet
        open={sheet === "tasks"}
        title="Tasks that move this number"
        search="Find a task"
        multiple
        choices={tasks}
        value={fields.taskIds}
        onChange={(taskIds) => set({ taskIds })}
        onClose={() => setSheet(null)}
      />
      {question}
      <ConfirmSheet
        open={sheet === "discard"}
        title="Discard this form?"
        detail="The goal may be saved already. Look at the goals before you write it again."
        confirmLabel="Discard"
        confirmIcon={icons.close}
        danger
        onConfirm={() => {
          setSheet(null);
          form.discard();
          setTried(false);
          setFailure(null);
          reload?.();
        }}
        onClose={() => setSheet(null)}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  form: { padding: space.lg, paddingBottom: space.xxl, gap: space.lg },
  fields: { gap: space.xl },
  changed: { gap: space.snug, alignItems: "flex-start" },
  help: { ...text.note, color: color.sub },
});
