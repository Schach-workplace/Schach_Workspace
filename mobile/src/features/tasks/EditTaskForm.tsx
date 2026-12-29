import { taskCollaborators } from "../../../../shared/taskCollaborators";
// No drawing: follows NewTask
import { useMemo, useState, type Ref } from "react";
import { StyleSheet, Text, View, type HostInstance, type TextInputInstance } from "react-native";
import { canAddChecklistItem, taskEffort, taskTags } from "../../../../shared/taskValidation";
import { businessKey } from "../../businessAttempts";
import { taskPriorityLabel } from "../../taskPresentation";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { DateChoice } from "../../ui/DateChoice";
import { Field, FieldFrame } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { Notice } from "../../ui/Notice";
import { OnOff } from "../../ui/OnOff";
import { PersonList, PersonPicker } from "../../ui/PersonPicker";
import { RadioRow } from "../../ui/RadioRow";
import { SelectField } from "../../ui/SelectField";
import { Sheet } from "../../ui/Sheet";
import { border, color, space, text } from "../../ui/theme";
import { TimeField, timeLabel } from "../../ui/TimeField";
import { useTextSize } from "../../ui/useMotion";
import type { WorkData, WorkTask } from "../shell/workspaceTypes";
import { ChecklistSheet } from "./ChecklistSheet";
import {
  deadlineChanged,
  editedFields,
  editStart,
  REASON_LIMIT,
  type EditField,
  type EditLocks,
  type EditTaskValues,
} from "./editTaskModel";
import { EffortSheet } from "./EffortSheet";
import { GROUP_ICON, ROWS } from "./NewTaskRows";
import { OutcomeSheet } from "./OutcomeSheet";
import { ProgressSheet } from "./ProgressSheet";
import { TaskPlanningDetails, taskChoice } from "./TaskPlanningDetails";
import { RepeatSheet } from "./RepeatSheet";
import { StartDateSheet } from "./StartDateSheet";
import { TagsSheet } from "./TagsSheet";
import { TaskChoiceSheet } from "./TaskChoiceSheet";
import { DEADLINE_TYPES, PRIORITIES } from "./TaskForm";
import {
  detailWords,
  groupLine,
  TASK_GROUPS,
  usedTags,
  type DetailField,
  type TaskGroup,
  type TaskGroupId,
} from "./taskFormGroups";
import { ErrorLine, FormGroup, FormRow, LockedField, LockedRow } from "./TaskFormParts";
import { asChoices, assignmentName, needsDepartment, taskDepartments, taskOwners, taskReviewers } from "./taskPeople";
import { canRepeat, REPEAT_NEEDS_ALL_DAY } from "./taskRepeat";
import { twiceLabel, zoneChoices, zoneName } from "./timeZones";

type RowField = Exclude<DetailField, "approval" | "status">;

const FIELD_OF: Record<RowField | "approval", EditField> = {
  outcome: "description",
  checklist: "checklist",
  tags: "tags",
  department: "departmentId",
  project: "projectId",
  parent: "parentId",
  dependencies: "dependencies",
  startDate: "startDate",
  effort: "effort",
  recurrence: "recurrence",
  reviewer: "reviewerId",
  approval: "requiresApproval",
  collaborators: "collaborators",
};

// The status changes on the page of the task, not here
const EDIT_GROUPS: readonly TaskGroup[] = TASK_GROUPS.map((group) =>
  group.id === "plan"
    ? {
        ...group,
        hint: "Start date, effort, recurrence",
        fields: group.fields.filter((field) => field !== "status"),
      }
    : group,
);

/** The group that must open to show a field. */
export function editGroupOf(field: EditField): TaskGroupId | undefined {
  if (field === "progress") return "plan";
  return EDIT_GROUPS.find(({ fields }) => fields.some((one) => FIELD_OF[one as RowField | "approval"] === field))?.id;
}

const START_TIME = "16:00";

export type EditTaskFormProps = {
  base: WorkTask; // the saved task that the values are compared with
  values: EditTaskValues;
  work: WorkData;
  nameOf: (id: string) => string | undefined; // also people who left
  zone: string; // of the company
  today: string;
  locks: EditLocks;
  errors: Partial<Record<EditField, string>>;
  theirs: readonly EditField[]; // what somebody else changed meanwhile
  instants: readonly string[]; // a time that happens twice on that day
  instant: string;
  open: readonly TaskGroupId[];
  onToggle: (group: TaskGroupId) => void;
  onChange: (change: Partial<EditTaskValues>) => void;
  onInstant: (instant: string) => void;
  onPlace: (field: EditField, view: HostInstance | null) => void;
  titleRef: Ref<TextInputInstance>;
};

export function EditTaskForm({
  base, values, work, nameOf, zone, today, locks, errors, theirs, instants, instant, open, onToggle, onChange,
  onInstant, onPlace, titleRef,
}: EditTaskFormProps) {
  const { large } = useTextSize();
  const [sheet, setSheet] = useState<RowField | "progress" | "zone" | null>(null);
  const [departmentFilter, setDepartmentFilter] = useState("");
  const [criterion, setCriterion] = useState(""); // a check that is written but not added
  const [openCheck, setOpenCheck] = useState(""); // why that check could not be added on closing
  const [wantsTime, setWantsTime] = useState(false); // tapped while the task repeats
  const close = () => setSheet(null);

  const start = editStart(base, zone);
  const edited = editedFields(values, base, zone);
  const wordsOf = (one: EditTaskValues) =>
    detailWords({ ...one, tags: one.tags.join(","), estimatedHours: one.effort, status: base.status }, work);
  const words = wordsOf(values);
  const saved = wordsOf(start);
  const note = (field: EditField, now = "") => {
    if (!theirs.includes(field)) return undefined;
    if (!edited.includes(field)) return "Somebody else changed this.";
    return `Somebody else changed this${now ? ` to: ${now}` : ""}. Your change is still here.`;
  };
  const noteLine = (field: EditField, now?: string) => {
    const line = note(field, now);
    return line ? <Text style={styles.note}>{line}</Text> : null;
  };

  const timed = !!values.dueTime;
  const zones = useMemo(
    () => (sheet === "zone" ? zoneChoices(zone, values.dueTimezone) : []),
    [sheet, zone, values.dueTimezone],
  );
  const tags = useMemo(() => usedTags(work), [work]);
  const tasks = useMemo(
    () => work.tasks.filter(({ id }) => id !== base.id).map((task) => taskChoice(work, task)),
    [work, base.id],
  );
  const ownerName = nameOf(values.ownerId) ?? assignmentName(work, values.ownerId) ?? "Somebody who is not in the list";
  const owners = taskOwners(work, values.ownerId, departmentFilter);
  const reviewer = values.reviewerId ? (nameOf(values.reviewerId) ?? words.reviewer) : "";

  const row = (field: RowField) => {
    const { icon, label, empty } = ROWS[field];
    const value = field === "reviewer" ? reviewer : words[field];
    const key = FIELD_OF[field];
    const lock = locks[key];
    return (
      <View key={field} ref={(view) => onPlace(key, view)} collapsable={false}>
        {lock ? (
          <LockedRow label={label} value={value || empty} reason={lock} note={note(key)} testID={`task-locked-${field}`} />
        ) : (
          <FormRow
            icon={icon}
            label={label}
            value={value}
            empty={empty}
            error={field === "reviewer" ? undefined : errors[key]}
            note={note(key, field === "outcome" ? "" : saved[field])}
            onPress={() => setSheet(field)}
            testID={`task-row-${field}`}
          />
        )}
        <TaskPlanningDetails field={field} values={values} work={work} change={lock ? undefined : onChange} />
      </View>
    );
  };

  const approval = locks.requiresApproval ? (
    <LockedRow
      key="approval"
      label="Independent approval"
      value={values.requiresApproval ? "Needed before it is completed" : "Not needed"}
      reason={locks.requiresApproval}
      note={note("requiresApproval")}
      testID="task-locked-approval"
    />
  ) : (
    <View key="approval" style={styles.approval}>
      <OnOff
        inCard
        icon={icons.security}
        label="Independent approval"
        detail="The reviewer must approve before this can be completed"
        value={values.requiresApproval}
        onChange={(requiresApproval) => onChange({ requiresApproval })}
      />
    </View>
  );

  const percent = `${taskEffort(values.progress) || 0}%`;
  const progress = locks.progress ? (
    <LockedRow
      label="Progress"
      value={`${Math.round(base.progress ?? 0)}%`}
      reason={locks.progress}
      testID="task-locked-progress"
    />
  ) : values.checklist.length ? null : (
    <View ref={(view) => onPlace("progress", view)} collapsable={false}>
      <FormRow
        icon={icons.tasks}
        label="Progress"
        value={errors.progress ? values.progress : percent}
        empty="Not set"
        error={errors.progress}
        note={note("progress", `${start.progress}%`)}
        onPress={() => setSheet("progress")}
        testID="task-row-progress"
      />
    </View>
  );

  return (
    <View style={styles.form}>
      <View ref={(view) => onPlace("title", view)} collapsable={false}>
        {locks.title ? (
          <LockedField label="Task title" value={values.title} reason={locks.title} testID="task-locked-title" />
        ) : (
          <Field
            ref={titleRef}
            label="Task title"
            required
            value={values.title}
            onChangeText={(title) => onChange({ title })}
            error={errors.title}
            testID="task-title"
          />
        )}
        {noteLine("title", start.title)}
      </View>

      <View ref={(view) => onPlace("ownerId", view)} collapsable={false}>
        {locks.ownerId ? (
          <LockedField label="Accountable owner" value={ownerName} reason={locks.ownerId} testID="task-locked-owner" />
        ) : (
          <PersonPicker
            label="Accountable owner"
            required
            alwaysSearch
            people={asChoices(work, owners)}
            value={values.ownerId ? [values.ownerId] : []}
            onChange={([ownerId]) => {
              const owner = owners.find(({ id }) => id === ownerId);
              if (!owner || owner.id === values.ownerId) return;
              onChange({
                ownerId,
                ...(work.taskAssignments ? { departmentId: owner.departmentId } : {}),
                ...(!locks.reviewerId && values.reviewerId === ownerId ? { reviewerId: "" } : {}),
              });
            }}
            error={errors.ownerId}
          />
        )}
        {noteLine("ownerId", nameOf(start.ownerId))}
      </View>

      <View ref={(view) => onPlace("dueDate", view)} collapsable={false}>
        <DateChoice
          label="Deadline"
          value={values.dueDate}
          onChange={(dueDate) => onChange({ dueDate })}
          timeZone={zone}
          min={today}
          valueNote={timed ? timeLabel(values.dueTime) : "end of the day"}
          sheetTitle="Pick the deadline"
          error={errors.dueDate}
        />
        {noteLine("dueDate")}
      </View>

      <View ref={(view) => onPlace("dueTime", view)} collapsable={false}>
        <Text style={styles.label}>Deadline type</Text>
        <ChoiceSwitch
          label="Deadline type"
          options={DEADLINE_TYPES}
          value={timed ? "timed" : "all_day"}
          onChange={(mode) => {
            const allowed = canRepeat(mode, values.recurrence);
            setWantsTime(!allowed);
            if (allowed) onChange({ dueTime: mode === "timed" ? start.dueTime || START_TIME : "" });
          }}
        />
        {wantsTime && !timed && values.recurrence !== "none" ? (
          <View style={styles.below}>
            <Notice
              text={REPEAT_NEEDS_ALL_DAY}
              action={
                locks.recurrence
                  ? undefined
                  : {
                      label: "Do not repeat",
                      onPress: () => {
                        setWantsTime(false);
                        onChange({ recurrence: "none", dueTime: START_TIME });
                      },
                    }
              }
            />
          </View>
        ) : null}
        {timed ? (
          <>
            <View style={[styles.below, styles.time, large && styles.stacked]}>
              <View style={large ? undefined : styles.part}>
                <TimeField label="Finish by" value={values.dueTime} onChange={(dueTime) => onChange({ dueTime })} />
              </View>
              <View style={large ? undefined : styles.part}>
                <SelectField
                  label="Time zone"
                  icon={icons.internet}
                  value={zoneName(values.dueTimezone)}
                  onPress={() => setSheet("zone")}
                />
              </View>
            </View>
            {instants.length ? null : <ErrorLine error={errors.dueTime} />}
          </>
        ) : null}
        {timed && instants.length ? (
          <View style={styles.twice}>
            <FieldFrame label="This time happens twice. Which one?" required error={errors.dueTime}>
              <Card flush>
                <View accessibilityRole="radiogroup" accessibilityLabel="This time happens twice. Which one?">
                  {instants.map((one, at) => (
                    <RadioRow
                      key={one}
                      label={at === 0 ? "The first one" : "The second one"}
                      detail={twiceLabel(one, values.dueTimezone)}
                      selected={instant === one}
                      onPress={() => onInstant(one)}
                    />
                  ))}
                </View>
              </Card>
            </FieldFrame>
          </View>
        ) : null}
      </View>

      {deadlineChanged(values, base, zone) ? (
        <View ref={(view) => onPlace("deadlineReason", view)} collapsable={false}>
          <Field
            label="Why does the deadline change?"
            required
            multiline
            help="The first deadline stays visible."
            value={values.deadlineReason}
            maxLength={REASON_LIMIT}
            onChangeText={(deadlineReason) => onChange({ deadlineReason })}
            error={errors.deadlineReason}
            testID="task-deadline-reason"
          />
        </View>
      ) : null}

      <View>
        <Text style={styles.label}>Priority</Text>
        <ChoiceSwitch<string>
          label="Priority"
          options={PRIORITIES}
          value={values.priority}
          onChange={(priority) => onChange({ priority })}
        />
        {noteLine("priority", taskPriorityLabel(start.priority))}
      </View>

      <View style={styles.details}>
        <Text accessibilityRole="header" style={styles.section}>
          More details
        </Text>
        {EDIT_GROUPS.map((group) => (
          <FormGroup
            key={group.id}
            icon={GROUP_ICON[group.id]}
            title={group.title}
            line={groupLine(group, { ...words, reviewer })}
            open={open.includes(group.id)}
            onToggle={() => onToggle(group.id)}
            testID={`task-group-${group.id}`}
          >
            {group.fields.map((field) => (field === "approval" ? approval : field === "status" ? null : row(field)))}
            {group.id === "plan" ? progress : null}
            {group.id === "people" ? <ErrorLine error={errors.reviewerId} inside /> : null}
          </FormGroup>
        ))}
      </View>

      <TaskChoiceSheet
        open={sheet === "zone"}
        title="Time zone"
        search="Find a city"
        choices={zones}
        value={[values.dueTimezone]}
        onChange={([dueTimezone]) => onChange({ dueTimezone })}
        onClose={close}
      />
      <OutcomeSheet
        open={sheet === "outcome"}
        value={values.description}
        error={errors.description}
        onChange={(description) => onChange({ description })}
        onClose={close}
      />
      <ChecklistSheet
        open={sheet === "checklist"}
        canRename
        problem={openCheck || errors.checklist}
        checklist={values.checklist}
        criterion={criterion}
        onChange={(change) => {
          setOpenCheck("");
          if (change.criterion !== undefined) setCriterion(change.criterion);
          if (change.checklist) onChange({ checklist: change.checklist });
        }}
        onClose={() => {
          // Closed with the cross: a check that was written is not forgotten. After Done it is the same list again
          if (canAddChecklistItem(criterion, values.checklist.length)) {
            onChange({ checklist: [...values.checklist, { id: businessKey(), text: criterion.trim(), done: false }] });
            setCriterion("");
          } else if (criterion.trim()) {
            // Too long or one too many: the page stays, or Save would leave the words out without a word
            setOpenCheck("This check is not added yet. Make it shorter or clear it.");
            return;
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
      <TaskChoiceSheet
        open={sheet === "department"}
        title="Department"
        none={work.taskAssignments ? "All departments" : needsDepartment(work) ? undefined : "No department"}
        search="Find a department"
        alwaysSearch
        choices={taskDepartments(work, values.departmentId).map(({ id, name }) => ({ id, label: name }))}
        value={values.departmentId ? [values.departmentId] : []}
        onChange={([departmentId = ""]) => {
          if (!work.taskAssignments) {
            onChange({ departmentId });
            return;
          }
          setDepartmentFilter(departmentId);
          const matching = taskOwners(work, values.ownerId, departmentId)
            .some(({ id, departmentId: ownerDepartment }) => id === values.ownerId && ownerDepartment === departmentId);
          onChange({ departmentId, ...(matching ? {} : { ownerId: "" }) });
        }}
        onClose={close}
      />
      <TaskChoiceSheet
        open={sheet === "project"}
        title="Project"
        none="No project"
        search="Find a project"
        choices={(work.projects ?? []).map(({ id, name }) => ({ id, label: name }))}
        value={values.projectId ? [values.projectId] : []}
        onChange={([projectId = ""]) => onChange({ projectId })}
        onClose={close}
      />
      <TaskChoiceSheet
        open={sheet === "parent"}
        title="Parent task"
        none="No parent task"
        search="Find a task"
        alwaysSearch
        choices={tasks}
        value={values.parentId ? [values.parentId] : []}
        onChange={([parentId = ""]) => onChange({ parentId })}
        onClose={close}
      />
      <TaskChoiceSheet
        open={sheet === "dependencies"}
        title="Dependencies"
        intro="This task cannot be finished until these are finished."
        multiple
        search="Find a task"
        alwaysSearch
        choices={tasks}
        value={values.dependencies}
        onChange={(dependencies) => onChange({ dependencies })}
        onClose={close}
      />
      <StartDateSheet
        open={sheet === "startDate"}
        value={values.startDate}
        today={today}
        last={values.dueDate}
        onChange={(startDate) => onChange({ startDate })}
        onClose={close}
      />
      <EffortSheet
        ownerId={values.ownerId}
        people={taskCollaborators(work)}
        collaborators={values.collaborators}
        allocations={values.allocations}
        onAllocate={(allocations) => onChange({ allocations })}
        open={sheet === "effort"}
        value={values.effort}
        error={errors.effort}
        onChange={(effort) => onChange({ effort })}
        onClose={close}
      />
      <ProgressSheet
        open={sheet === "progress"}
        value={values.progress}
        error={errors.progress}
        onChange={(next) => onChange({ progress: next })}
        onClose={close}
      />
      <RepeatSheet
        open={sheet === "recurrence"}
        recurrence={values.recurrence}
        deadlineMode={timed ? "timed" : "all_day"}
        dueDate={values.dueDate}
        onChange={({ recurrence = values.recurrence, deadlineMode }) =>
          onChange({ recurrence, ...(deadlineMode === "all_day" ? { dueTime: "" } : {}) })
        }
        onClose={close}
      />
      <Sheet open={sheet === "reviewer"} title="Reviewer" onClose={close}>
        <PersonList
          people={asChoices(work, taskReviewers(work, values.ownerId, values.reviewerId))}
          value={values.reviewerId ? [values.reviewerId] : []}
          none="No reviewer"
          onChange={([reviewerId = ""]) => {
            onChange({ reviewerId });
            close();
          }}
        />
      </Sheet>
      <Sheet
        open={sheet === "collaborators"}
        title="Collaborators"
        onClose={close}
        actions={<Button label="Done" kind="primary" icon={icons.check} onPress={close} />}
      >
        <PersonList
          multiple
          alwaysSearch
          intro="They can see and help. The owner stays responsible."
          people={asChoices(work, taskCollaborators(work))}
          value={values.collaborators}
          onChange={(collaborators) => onChange({ collaborators })}
        />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.xl },
  label: { ...text.label, color: color.ink, marginBottom: space.sm },
  note: { ...text.meta, color: color.sub, marginTop: space.snug },
  below: { marginTop: space.sm },
  time: { flexDirection: "row", gap: space.near, alignItems: "flex-start" },
  stacked: { flexDirection: "column", alignItems: "stretch" },
  part: { flex: 1, minWidth: 0 },
  twice: { marginTop: space.lg },
  details: { gap: space.near },
  section: { ...text.section, color: color.ink },
  // The switch brings its own line below, the next row its own line above: together they are one line
  approval: { borderTopWidth: border.line, borderTopColor: color.line, marginBottom: -border.line },
});
