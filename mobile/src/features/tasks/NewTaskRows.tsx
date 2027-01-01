import { taskCollaborators } from "../../../../shared/taskCollaborators";
// M4-T02: the rows of a new task that stand open, the folded groups below them, and the sheets of these fields.
import { useMemo, useState, type ReactNode } from "react";
import { StyleSheet, Text, View, type HostInstance } from "react-native";
import type { TaskField } from "../../taskCreateModel";
import { taskStatus } from "../../taskPresentation";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { icons, type AppIcon } from "../../ui/icons";
import { OnOff } from "../../ui/OnOff";
import { PersonList } from "../../ui/PersonPicker";
import { Sheet } from "../../ui/Sheet";
import { border, color, space, text } from "../../ui/theme";
import type { WorkData } from "../shell/workspaceTypes";
import { ChecklistSheet } from "./ChecklistSheet";
import { EffortSheet } from "./EffortSheet";
import { TaskPlanningDetails, taskChoice } from "./TaskPlanningDetails";
import { RepeatSheet } from "./RepeatSheet";
import { StartDateSheet } from "./StartDateSheet";
import { TagsSheet } from "./TagsSheet";
import { TaskChoiceSheet } from "./TaskChoiceSheet";
import {
  TASK_GROUPS,
  detailWords,
  filledLine,
  groupLine,
  projectSentence,
  usedTags,
  type DetailField,
  type TaskGroupId,
} from "./taskFormGroups";
import { ErrorLine, FormGroup, FormRow } from "./TaskFormParts";
import { asChoices, needsDepartment, taskDepartments, taskReviewers } from "./taskPeople";
import type { CreateTask } from "./useCreateTask";

export type TaskErrors = Partial<Record<TaskField, string>>;
/** The page scrolls to these places when something is wrong there. */
export type OnPlace = (field: TaskField, view: HostInstance | null) => void;

export type NewTaskRowsProps = {
  form: CreateTask;
  work: WorkData;
  errors: TaskErrors;
  open: readonly TaskGroupId[];
  onToggle: (group: TaskGroupId) => void;
  onPlace: OnPlace;
  /** The upper part of the form. `rows` draws open rows there, so that they can stand between the other fields. */
  children: (rows: (fields: readonly RowField[]) => ReactNode) => ReactNode;
};

export const GROUP_ICON: Record<TaskGroupId, AppIcon> = {
  review: icons.reviewGroup,
  related: icons.links,
  more: icons.people,
};

type RowField = Exclude<DetailField, "approval">;

// The row of each field, with the names of the website. Approval is a switch and not in this list
export const ROWS: Record<RowField, { icon: AppIcon; label: string; empty: string }> = {
  outcome: { icon: icons.description, label: "Outcome & context", empty: "Nothing written" },
  checklist: { icon: icons.checklist, label: "Checklist", empty: "Add a checklist item" },
  tags: { icon: icons.tag, label: "Tags", empty: "No tags" },
  department: { icon: icons.place, label: "Department", empty: "No department" },
  project: { icon: icons.projects, label: "Project", empty: "No project" },
  parent: { icon: icons.parentTask, label: "Parent task", empty: "No parent task" },
  dependencies: { icon: icons.guestLink, label: "Depends on", empty: "No other task" },
  status: { icon: icons.noStatus, label: "Status", empty: "" },
  startDate: { icon: icons.startDate, label: "Start date", empty: "No start date" },
  effort: { icon: icons.effort, label: "Estimated effort", empty: "No estimate" },
  recurrence: { icon: icons.repeat, label: "Repeat this task", empty: "Does not repeat" },
  reviewer: { icon: icons.reviewer, label: "Reviewer", empty: "No reviewer" },
  collaborators: { icon: icons.people, label: "Collaborators", empty: "Nobody" },
};

export const APPROVAL = "Require independent approval";

const STATUSES = ["todo", "backlog"].map((id) => ({ id, label: taskStatus(id).label }));

export function NewTaskRows({ form, work, errors, open, onToggle, onPlace, children }: NewTaskRowsProps) {
  const { draft, update, assign } = form;
  const [sheet, setSheet] = useState<DetailField | null>(null);
  const close = () => setSheet(null);
  const words = detailWords(draft, work);
  const tags = useMemo(() => usedTags(work), [work]);
  const tasks = useMemo(
    () => work.tasks.map((task) => taskChoice(work, task)),
    [work],
  );
  const changedByProject = projectSentence(draft);

  const row = (field: RowField) => {
    const { icon, label, empty } = ROWS[field];
    const loading = field === "project" && form.loadingProject;
    // The error of the reviewer stands under the whole group, because it is also about the approval
    const error = field === "reviewer" ? undefined : (errors as Record<string, string | undefined>)[field];
    return (
      <View key={field} ref={(view) => onPlace(field as TaskField, view)} collapsable={false}>
        <FormRow
          icon={icon}
          label={label}
          value={loading ? "Loading the project…" : words[field]}
          empty={empty}
          error={error}
          onPress={() => setSheet(field)}
          testID={`task-row-${field}`}
        />
        <TaskPlanningDetails field={field} values={draft} work={work} change={update} />
        {field === "project" && changedByProject && !loading ? (
          <Text accessibilityLiveRegion="polite" style={styles.sentence}>
            {changedByProject}
          </Text>
        ) : null}
      </View>
    );
  };

  return (
    <>
      {children((fields) => (
        <Card flush>{fields.map(row)}</Card>
      ))}
      <View style={styles.details}>
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={styles.section}>
            More details
          </Text>
          <Text style={styles.filled} testID="task-filled">
            {filledLine(words)}
          </Text>
        </View>
        {TASK_GROUPS.map((group) => (
          <FormGroup
            key={group.id}
            icon={GROUP_ICON[group.id]}
            title={group.title}
            line={groupLine(group, words)}
            open={open.includes(group.id)}
            onToggle={() => onToggle(group.id)}
            testID={`task-group-${group.id}`}
          >
            {group.fields.map((field) =>
              field === "approval" ? (
                <View key={field} style={styles.approval}>
                  <OnOff
                    inCard
                    icon={icons.security}
                    label={APPROVAL}
                    detail="The reviewer must approve before this can be completed"
                    value={draft.requiresApproval}
                    onChange={(requiresApproval) => assign({ requiresApproval })}
                  />
                </View>
              ) : (
                row(field)
              ),
            )}
            {group.id === "review" ? <ErrorLine error={errors.reviewer} inside /> : null}
          </FormGroup>
        ))}
      </View>

      <ChecklistSheet
        open={sheet === "checklist"}
        checklist={draft.checklist}
        criterion={draft.criterion}
        onChange={update}
        onClose={close}
      />
      <TagsSheet
        open={sheet === "tags"}
        value={draft.tags}
        used={tags}
        onChange={(value) => update({ tags: value })}
        onClose={close}
      />
      <TaskChoiceSheet
        open={sheet === "department"}
        title="Department"
        none={work.taskAssignments ? "All departments" : needsDepartment(work) ? undefined : "No department"}
        search="Find a department"
        alwaysSearch
        choices={taskDepartments(work, draft.departmentId).map(({ id, name }) => ({ id, label: name }))}
        value={draft.departmentId ? [draft.departmentId] : []}
        onChange={([departmentId = ""]) => form.chooseDepartment(departmentId)}
        onClose={close}
      />
      <TaskChoiceSheet
        open={sheet === "project"}
        title="Project"
        intro="A project can also set the owner, the department and the reviewer."
        none="No project"
        search="Find a project"
        choices={(work.projects ?? []).map(({ id, name }) => ({ id, label: name }))}
        value={draft.projectId ? [draft.projectId] : []}
        onChange={([id = ""]) => form.chooseProject(id)}
        onClose={close}
      />
      <TaskChoiceSheet
        open={sheet === "parent"}
        title="Parent task"
        none="No parent task"
        search="Find a task"
        alwaysSearch
        choices={tasks}
        value={draft.parentId ? [draft.parentId] : []}
        onChange={([parentId = ""]) => update({ parentId })}
        onClose={close}
      />
      <TaskChoiceSheet
        open={sheet === "dependencies"}
        title="Depends on"
        intro="This task cannot be finished until these are finished."
        multiple
        search="Find a task"
        alwaysSearch
        choices={tasks}
        value={draft.dependencies}
        onChange={(dependencies) => update({ dependencies })}
        onClose={close}
      />
      <TaskChoiceSheet
        open={sheet === "status"}
        title="Status"
        choices={STATUSES}
        value={[draft.status]}
        onChange={([status]) => update({ status })}
        onClose={close}
      />
      <StartDateSheet
        open={sheet === "startDate"}
        value={draft.startDate}
        today={form.today}
        last={draft.dueDate}
        onChange={(startDate) => update({ startDate })}
        onClose={close}
      />
      <EffortSheet
        ownerId={draft.ownerId}
        people={taskCollaborators(work)}
        collaborators={draft.collaborators}
        allocations={draft.allocations}
        onAllocate={(allocations) => update({ allocations })}
        open={sheet === "effort"}
        value={draft.estimatedHours}
        error={errors.effort}
        onChange={(estimatedHours) => update({ estimatedHours })}
        onClose={close}
      />
      <RepeatSheet
        open={sheet === "recurrence"}
        recurrence={draft.recurrence}
        deadlineMode={draft.deadlineMode}
        dueDate={draft.dueDate}
        onChange={update}
        onClose={close}
      />
      <Sheet open={sheet === "reviewer"} title="Reviewer" onClose={close}>
        <PersonList
          people={asChoices(work, taskReviewers(work, draft.ownerId, draft.reviewerId))}
          value={draft.reviewerId ? [draft.reviewerId] : []}
          none="No reviewer"
          onChange={([reviewerId = ""]) => {
            assign({ reviewerId });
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
          value={draft.collaborators}
          onChange={(collaborators) => update({ collaborators })}
        />
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  details: { gap: space.near },
  heading: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", columnGap: space.md },
  section: { ...text.section, color: color.ink },
  filled: { ...text.meta, color: color.sub },
  sentence: { ...text.meta, color: color.sub, paddingHorizontal: space.wide, paddingBottom: space.near },
  // The switch brings its own line below, the next row its own line above: together they are one line
  approval: { borderTopWidth: border.line, borderTopColor: color.line, marginBottom: -border.line },
});
