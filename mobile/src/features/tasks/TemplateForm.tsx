// No drawing: follows NewTask
import { useMemo, useState } from "react";
import { StyleSheet, Text, View, type HostInstance } from "react-native";
import { canAddChecklistItem, taskTags } from "../../../../shared/taskValidation";
import { businessKey } from "../../businessAttempts";
import { taskStatus } from "../../taskPresentation";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { OnOff } from "../../ui/OnOff";
import { PersonList, PersonPicker } from "../../ui/PersonPicker";
import { Sheet } from "../../ui/Sheet";
import { border, color, space, text } from "../../ui/theme";
import type { WorkData } from "../shell/workspaceTypes";
import { ChecklistSheet } from "./ChecklistSheet";
import { EffortSheet } from "./EffortSheet";
import { ROWS } from "./NewTaskRows";
import { OutcomeSheet } from "./OutcomeSheet";
import { TagsSheet } from "./TagsSheet";
import { TaskChoiceSheet } from "./TaskChoiceSheet";
import { PRIORITIES } from "./TaskForm";
import { usedTags } from "./taskFormGroups";
import { FormGroup, FormRow, LockedField } from "./TaskFormParts";
import { allowedDepartments, allowedOwners, allowedReviewers, asChoices, needsDepartment, onlyOwnTasks } from "./taskPeople";
import { OWNER_RULES, type TemplateField, type TemplateKind, type TemplateValues } from "./templateModel";

export type TemplateGroupId = "work" | "people";
const WORK: readonly TemplateField[] = ["outcome", "checklist", "tags", "effort", "status"];
const PEOPLE: readonly TemplateField[] = ["departmentId", "ownerRule", "fixedOwnerId", "reviewerId", "requiresApproval"];

/** The group that must open to show a field. */
export const templateGroupOf = (field: TemplateField): TemplateGroupId | undefined =>
  WORK.includes(field) ? "work" : PEOPLE.includes(field) ? "people" : undefined;

const STATUSES = ["todo", "backlog"].map((id) => ({ id, label: taskStatus(id).label }));

export type TemplateFormProps = {
  kind: TemplateKind;
  values: TemplateValues;
  work: WorkData;
  errors: Partial<Record<TemplateField, string>>;
  open: readonly TemplateGroupId[];
  onToggle: (group: TemplateGroupId) => void;
  onChange: (change: Partial<TemplateValues>) => void;
  onPlace: (field: TemplateField, view: HostInstance | null) => void;
};

export function TemplateForm({ kind, values, work, errors, open, onToggle, onChange, onPlace }: TemplateFormProps) {
  const [sheet, setSheet] = useState<TemplateField | null>(null);
  const [criterion, setCriterion] = useState(""); // a check that is written but not added
  const close = () => setSheet(null);
  const tags = useMemo(() => usedTags(work), [work]);
  const task = kind === "task";

  const nameOf = (id: string) => (id ? (work.people.find((one) => one.id === id)?.name ?? "Somebody who left") : "");
  const owners = allowedOwners(work, values.personId);
  const reviewers = allowedReviewers(work, values.ownerRule === "fixed" ? values.fixedOwnerId : "");
  const count = values.checklist.length;
  const words: Partial<Record<TemplateField, string>> = {
    outcome: values.outcome.trim(),
    checklist: count ? (count === 1 ? "1 check" : `${count} checks`) : "",
    tags: values.tags.join(", "),
    effort: values.effort.trim() ? `${values.effort.trim()} hours` : "",
    status: taskStatus(values.status).label,
    departmentId: work.departments?.find(({ id }) => id === values.departmentId)?.name ?? "",
    ownerRule: OWNER_RULES.find(({ id }) => id === values.ownerRule)?.label ?? "",
    fixedOwnerId: nameOf(values.fixedOwnerId),
    reviewerId: nameOf(values.reviewerId),
  };
  const line = (fields: readonly TemplateField[]) =>
    fields.flatMap((field) => words[field] || []).join(", ") || "Nothing set";

  const row = (field: TemplateField, { icon, label, empty }: (typeof ROWS)["outcome"]) => (
    <View ref={(view) => onPlace(field, view)} collapsable={false}>
      <FormRow
        icon={icon}
        label={label}
        value={words[field] ?? ""}
        empty={empty}
        error={errors[field]}
        testID={`template-row-${field}`}
        onPress={() => setSheet(field)}
      />
    </View>
  );

  return (
    <View style={styles.form}>
      <View ref={(view) => onPlace("name", view)} collapsable={false}>
        <Field
          label={task ? "Name of the template" : "Name of the checklist"}
          required
          value={values.name}
          onChangeText={(name) => onChange({ name })}
          error={errors.name}
          testID="template-name"
        />
      </View>
      <View ref={(view) => onPlace("about", view)} collapsable={false}>
        <Field
          label="What it is for"
          multiline
          value={values.about}
          onChangeText={(about) => onChange({ about })}
          error={errors.about}
          testID="template-about"
        />
      </View>
      <View ref={(view) => onPlace("personId", view)} collapsable={false}>
        {onlyOwnTasks(work, owners) ? (
          <LockedField label="Who can use it" value={nameOf(work.me.id)} reason="You can make templates for yourself." />
        ) : (
          <PersonPicker
            label="Who can use it"
            required
            help="This person and the people who lead them."
            people={asChoices(work, owners)}
            value={values.personId ? [values.personId] : []}
            onChange={([personId = values.personId]) => onChange({ personId })}
            error={errors.personId}
          />
        )}
      </View>

      {task ? (
        <>
          <View ref={(view) => onPlace("title", view)} collapsable={false}>
            <Field
              label="Task title"
              required
              value={values.title}
              onChangeText={(title) => onChange({ title })}
              error={errors.title}
              testID="template-title"
            />
          </View>
          <View ref={(view) => onPlace("days", view)} collapsable={false}>
            <Field
              label="Days until the deadline"
              help="Counted from the day the task is made. Leave it empty for no date."
              keyboardType="numbers-and-punctuation"
              value={values.days}
              onChangeText={(days) => onChange({ days })}
              error={errors.days}
              testID="template-days"
            />
          </View>
          <View>
            <Text style={styles.label}>Priority</Text>
            <ChoiceSwitch<string>
              label="Priority"
              options={PRIORITIES}
              value={values.priority}
              onChange={(priority) => onChange({ priority })}
            />
          </View>
        </>
      ) : null}

      <View style={styles.details}>
        <FormGroup
          icon={icons.tasks}
          title={task ? "What to do" : "Checks"}
          line={line(task ? WORK : ["checklist"])}
          open={open.includes("work")}
          onToggle={() => onToggle("work")}
          testID="template-group-work"
        >
          {task ? row("outcome", ROWS.outcome) : null}
          {row("checklist", ROWS.checklist)}
          {task ? (
            <>
              {row("tags", ROWS.tags)}
              {row("effort", ROWS.effort)}
              {row("status", { ...ROWS.status, label: "First status" })}
            </>
          ) : null}
        </FormGroup>
        <FormGroup
          icon={icons.reviewGroup}
          title={task ? "People" : "Department"}
          line={line(task ? PEOPLE : ["departmentId"])}
          open={open.includes("people")}
          onToggle={() => onToggle("people")}
          testID="template-group-people"
        >
          {row("departmentId", { ...ROWS.department, label: "Department of the template" })}
          {task ? (
            <>
              {row("ownerRule", { icon: icons.person, label: "Who gets the task", empty: "" })}
              {values.ownerRule === "fixed"
                ? row("fixedOwnerId", { icon: icons.person, label: "Accountable owner", empty: "Nobody" })
                : null}
              {row("reviewerId", ROWS.reviewer)}
              <View style={styles.approval}>
                <OnOff
                  inCard
                  icon={icons.security}
                  label="Independent approval"
                  detail="The reviewer must approve before this can be completed"
                  value={values.requiresApproval}
                  onChange={(requiresApproval) => onChange({ requiresApproval })}
                />
              </View>
            </>
          ) : null}
        </FormGroup>
      </View>

      <OutcomeSheet
        open={sheet === "outcome"}
        value={values.outcome}
        error={errors.outcome}
        onChange={(outcome) => onChange({ outcome })}
        onClose={close}
      />
      <ChecklistSheet
        open={sheet === "checklist"}
        canRename
        problem={errors.checklist}
        checklist={values.checklist}
        criterion={criterion}
        onChange={(change) => {
          if (change.criterion !== undefined) setCriterion(change.criterion);
          if (change.checklist) onChange({ checklist: change.checklist });
        }}
        onClose={() => {
          // Closed with the cross: a check that was written is not forgotten
          if (canAddChecklistItem(criterion, count)) {
            onChange({ checklist: [...values.checklist, { id: businessKey(), text: criterion.trim(), done: false }] });
            setCriterion("");
          }
          close();
        }}
      />
      <TagsSheet
        open={sheet === "tags"}
        value={values.tags.join(",")}
        used={tags}
        onChange={(value) => onChange({ tags: taskTags(value) })}
        onClose={close}
      />
      <EffortSheet
        open={sheet === "effort"}
        value={values.effort}
        error={errors.effort}
        onChange={(effort) => onChange({ effort })}
        onClose={close}
      />
      <TaskChoiceSheet
        open={sheet === "status"}
        title="First status"
        choices={STATUSES}
        value={[values.status]}
        onChange={([status]) => onChange({ status: status === "backlog" ? "backlog" : "todo" })}
        onClose={close}
      />
      <TaskChoiceSheet
        open={sheet === "departmentId"}
        title="Department"
        none={needsDepartment(work) ? undefined : "No department"}
        search="Find a department"
        choices={allowedDepartments(work, values.departmentId).map(({ id, name }) => ({ id, label: name }))}
        value={values.departmentId ? [values.departmentId] : []}
        onChange={([departmentId = ""]) => onChange({ departmentId })}
        onClose={close}
      />
      <TaskChoiceSheet
        open={sheet === "ownerRule"}
        title="Who gets the task"
        choices={OWNER_RULES}
        value={[values.ownerRule]}
        onChange={([id]) => onChange({ ownerRule: OWNER_RULES.find((rule) => rule.id === id)?.id ?? values.ownerRule })}
        onClose={close}
      />
      <Sheet open={sheet === "fixedOwnerId"} title="Accountable owner" onClose={close}>
        <PersonList
          people={asChoices(work, allowedOwners(work, values.fixedOwnerId))}
          value={values.fixedOwnerId ? [values.fixedOwnerId] : []}
          onChange={([fixedOwnerId = values.fixedOwnerId]) => {
            onChange({ fixedOwnerId });
            close();
          }}
        />
      </Sheet>
      <Sheet open={sheet === "reviewerId"} title="Reviewer" onClose={close}>
        <PersonList
          people={asChoices(work, reviewers)}
          value={values.reviewerId ? [values.reviewerId] : []}
          none="No reviewer"
          onChange={([reviewerId = ""]) => {
            onChange({ reviewerId });
            close();
          }}
        />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.xl },
  label: { ...text.label, color: color.ink, marginBottom: space.sm },
  details: { gap: space.near },
  approval: { borderTopWidth: border.line, borderTopColor: color.line, marginBottom: -border.line },
});
