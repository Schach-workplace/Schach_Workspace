// No drawing: follows NewTask (fields) and People (rows)
// M11-T10.3: one department. Leaders change it here, everybody else reads it. The people of it stand below.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import type { WorkDepartment } from "../../shell/workspaceTypes";
import { Avatar } from "../../../ui/Avatar";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { FactRow } from "../../../ui/FactRow";
import { Field } from "../../../ui/Field";
import { FoldCard } from "../../../ui/FoldCard";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { PersonPicker } from "../../../ui/PersonPicker";
import { SectionTitle } from "../../../ui/SectionTitle";
import { SelectField } from "../../../ui/SelectField";
import { Sheet } from "../../../ui/Sheet";
import { TextButton } from "../../../ui/TextButton";
import { avatar, border, color as colors, radius, size, space } from "../../../ui/theme";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";
import { headWords } from "./departmentWords";
import {
  DESCRIPTION_MOST,
  NAME_MOST,
  useDepartmentForm,
  type DepartmentList,
  type DepartmentProblem,
} from "./useDepartments";

export type DepartmentSheetProps = {
  department?: WorkDepartment; // nothing: a new one
  list: DepartmentList;
  onClose: () => void;
};

const FIRST_PEOPLE = 20;

const PROBLEM: Record<Exclude<DepartmentProblem["kind"], "refused">, string> = {
  changed: "Somebody changed this department meanwhile. Nothing was saved. Load again, then make your change once more.",
  unknown: "No answer came, so we do not know if it was saved. Load again and look before you change it once more.",
  savedNotRead: "The department is saved. Only the list could not be loaded again.",
};

export function DepartmentSheet(props: DepartmentSheetProps) {
  // The server takes a change only with the version that was read
  return props.list.leader && (!props.department || props.department.version) ? (
    <DepartmentForm {...props} />
  ) : (
    <DepartmentFacts {...props} />
  );
}

function DepartmentForm({ department, list, onClose }: DepartmentSheetProps) {
  const say = useMessage();
  const { invited, invitations } = list;
  const incomplete = invited.state !== "ready";
  const form = useDepartmentForm({
    department,
    invitations,
    incomplete,
    onDone: (saved) => {
      if (saved) say({ kind: "done", title: department ? "Department saved" : "Department created" });
      onClose();
    },
  });
  const { errors, problem } = form;
  // Without a problem only the lists are missing: the answer came, but the rights changed with it
  const result =
    problem?.kind === "refused" ? null : (problem?.kind ?? (form.needsRefresh && !form.busy ? "savedNotRead" : null));
  const [tried, setTried] = useState(false); // Save was pressed: now also show what is missing
  const [more, setMore] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const folded = tried && (errors.color || errors.description);
  const plan = form.planChoices.find(({ id }) => id === form.plan);

  function save() {
    if (!form.valid) {
      setTried(true);
      if (errors.color || errors.description) setMore(true);
      return;
    }
    void form.save();
  }

  return (
    <Sheet
      open
      title={department ? "Change department" : "New department"}
      busy={form.busy}
      onClose={() => (form.typed ? setLeaving(true) : onClose())}
      error={problem?.kind === "refused" ? problem.text : undefined}
      actions={
        form.needsRefresh ? (
          <Button label="Load again" kind="primary" icon={icons.retry} onPress={() => void form.refresh()} />
        ) : (
          <Button
            label="Save"
            kind="primary"
            icon={icons.check}
            busy={form.busy}
            busyLabel="Saving…"
            spokenLabel="Save the department"
            testID="department-save"
            onPress={save}
          />
        )
      }
    >
      <View style={styles.form}>
        {result ? <Notice kind={result === "savedNotRead" ? "green" : "red"} text={PROBLEM[result]} /> : null}
        <Field
          label="Name"
          required
          maxLength={NAME_MOST}
          value={form.name}
          onChangeText={form.setName}
          editable={!form.busy}
          error={tried ? errors.name : undefined}
          testID="department-name"
        />
        {incomplete ? (
          <Notice
            kind={invited.state === "failed" ? "red" : "grey"}
            text={
              invited.state === "failed"
                ? "The invited people could not be loaded. The head can be changed after that."
                : "Loading the invited people. The head can be changed after that."
            }
            action={invited.state === "failed" ? { label: "Try again", onPress: invited.retry } : undefined}
          />
        ) : (
          <PersonPicker
            label="Head"
            people={form.people.map(({ id, name, employeeId, email }) => ({ id, name, detail: employeeId || email }))}
            value={form.headId ? [form.headId] : []}
            none="No head"
            onChange={([id = ""]) => form.setHead(id)}
          />
        )}
        {department && !incomplete && (form.hasPlan || form.planChoices.length > 1) ? (
          <SelectField
            label="Head from later on"
            required={form.needsDecision}
            icon={icons.invite}
            value={plan ? planWords(plan) : undefined}
            placeholder="Choose somebody, or nobody"
            help="Somebody who is invited now and becomes the head after joining."
            error={form.needsDecision || form.stalePlan ? errors.plan : undefined}
            onPress={() => setPlanning(true)}
          />
        ) : null}
        <FoldCard
          title="More details"
          summary="Description and colour"
          open={more || !!folded}
          onToggle={() => setMore(!more)}
        >
          <Field
            label="Description"
            multiline
            maxLength={DESCRIPTION_MOST}
            value={form.description}
            onChangeText={form.setDescription}
            editable={!form.busy}
            error={errors.description}
          />
          <View style={styles.color}>
            <View style={styles.grow}>
              <Field
                label="Colour"
                help="# and six numbers or letters"
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={7}
                value={form.color}
                onChangeText={form.setColor}
                editable={!form.busy}
                error={tried ? errors.color : undefined}
              />
            </View>
            {errors.color ? null : <View style={[styles.sample, { backgroundColor: form.color }]} />}
          </View>
        </FoldCard>
      </View>
      {department ? <DepartmentPeople department={department} list={list} onClose={onClose} /> : null}

      <TaskChoiceSheet
        open={planning}
        title="Head from later on"
        choices={form.planChoices.map((one) => ({ id: one.id, label: planWords(one) }))}
        value={[form.plan]}
        onChange={([id]) => form.setPlan(id)}
        onClose={() => setPlanning(false)}
      />
      <ConfirmSheet
        open={leaving}
        title="Leave this form?"
        detail="What you typed is not sent yet. It will be lost."
        confirmLabel="Leave"
        cancelLabel="Keep writing"
        onConfirm={onClose}
        onClose={() => setLeaving(false)}
      />
    </Sheet>
  );
}

const planWords = ({ id, name }: { id: string; name: string }) =>
  id === "none" ? "Nobody" : id === "keep" ? "Keep it as it is" : name;

function DepartmentFacts({ department, list, onClose }: DepartmentSheetProps) {
  if (!department) return null;
  return (
    <Sheet open title={department.name} onClose={onClose}>
      <FactRow check icon={icons.person} label="Head" value={headWords(department, list.work?.people ?? [])} />
      {department.description ? (
        <FactRow check icon={icons.description} label="About" value={department.description} />
      ) : null}
      <DepartmentPeople department={department} list={list} onClose={onClose} />
    </Sheet>
  );
}

function DepartmentPeople({ department, list, onClose }: { department: WorkDepartment } & DepartmentSheetProps) {
  const { company } = useWorkspace();
  const [all, setAll] = useState(false);
  const people = list.rows.filter(({ departmentId }) => departmentId === department.id);
  const shown = all ? people : people.slice(0, FIRST_PEOPLE);
  if (!people.length) return null;
  return (
    <>
      <SectionTitle title="People" />
      {shown.map((person, index) => (
        <ListRow
          key={person.key}
          title={person.name}
          second={[person.title, person.status === "Active" ? "" : person.status].filter(Boolean).join(", ")}
          lead={<Avatar person={person} size={avatar.row} decorative />}
          first={index === 0}
          testID="department-person"
          onPress={
            person.invited
              ? undefined
              : () => {
                  onClose();
                  router.push({ pathname: "/people/[id]", params: { id: person.id, company } });
                }
          }
        />
      ))}
      {shown.length < people.length ? (
        <View style={styles.all}>
          <TextButton label={`Show all ${people.length}`} onPress={() => setAll(true)} />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  form: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.lg },
  grow: { flex: 1, minWidth: 0 },
  color: { flexDirection: "row", alignItems: "center", gap: space.md },
  sample: {
    width: size.touch,
    height: size.touch,
    borderRadius: radius.pill,
    borderWidth: border.line,
    borderColor: colors.control,
  },
  all: { paddingHorizontal: space.lg, alignItems: "flex-start" },
});
