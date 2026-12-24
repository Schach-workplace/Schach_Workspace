// M11-T13.2, step 3 (G-PEOPLE-04): ticks for the first tasks, each with its day, project, owner and reviewer.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Card } from "../../../ui/Card";
import { DateChoice } from "../../../ui/DateChoice";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { Notice } from "../../../ui/Notice";
import { PersonPicker, type PickPerson } from "../../../ui/PersonPicker";
import { SelectField } from "../../../ui/SelectField";
import { color, space, text } from "../../../ui/theme";
import { Tick } from "../../../ui/Tick";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";
import type { AddPerson } from "./useAddPerson";

const FROM_TEMPLATE = "As in the template";
const chosen = (id: unknown) => (typeof id === "string" && id ? [id] : []);

export type StartTasksPartProps = {
  form: AddPerson;
  owners: readonly PickPerson[];
  reviewers: readonly PickPerson[];
  tried: boolean; // Next was pressed: now also show what is missing
};

export function StartTasksPart({ form, owners, reviewers, tried }: StartTasksPartProps) {
  const { draft, templates, projects, updateTask, toggleTask } = form;
  const [projectFor, setProjectFor] = useState<number | null>(null);
  const known = templates.data?.templates;
  const choices = known?.filter(({ kind, archived }) => kind === "task" && !archived) ?? [];
  const gone = known ? draft.tasks.filter((task) => !choices.some(({ id }) => id === task.templateId)) : [];

  return (
    <View style={styles.part}>
      <Text style={styles.intro}>Tick the tasks that wait for the person on the first day. You can also leave this empty.</Text>
      {templates.error ? (
        <Notice
          kind="red"
          text="The task templates could not be loaded."
          action={{ label: "Try again", onPress: templates.retry }}
        />
      ) : !known ? (
        <Loading label="Loading the task templates" />
      ) : choices.length ? null : (
        <Notice text="There are no task templates yet. Go on without first tasks." />
      )}
      {gone.map((task) => (
        <Notice
          key={task.templateId}
          kind="red"
          text="A first task of this preset is not available any more."
          action={{ label: "Take it out", onPress: () => toggleTask({ id: task.templateId, version: 0 }) }}
        />
      ))}
      {choices.map((template) => {
        const index = draft.tasks.findIndex(({ templateId }) => templateId === template.id);
        const task = index < 0 ? undefined : draft.tasks[index];
        return (
          <Card key={template.id} flush>
            <Tick label={template.name} on={!!task} onChange={() => toggleTask(template)} />
            {task ? (
              <View style={styles.fields}>
                <DateChoice
                  label="Date"
                  required
                  value={task.anchorDate}
                  onChange={(anchorDate) => updateTask(index, { anchorDate })}
                  timeZone={form.timeZone}
                  sheetTitle="Pick the day"
                  help="The dates of the task count from this day."
                  error={tried && !task.anchorDate ? "Pick a day for this task." : undefined}
                />
                <SelectField
                  label="Project"
                  icon={icons.projects}
                  value={
                    task.projectId
                      ? (projects.data?.projects.find(({ id }) => id === task.projectId)?.name ??
                        (projects.data ? "Not in the list any more" : "Loading the projects"))
                      : "No project"
                  }
                  onPress={() => setProjectFor(index)}
                />
                <PersonPicker
                  label="Owner"
                  none={FROM_TEMPLATE}
                  placeholder={FROM_TEMPLATE}
                  people={owners}
                  value={chosen(task.fields.ownerId)}
                  onChange={([ownerId = ""]) => updateTask(index, { fields: { ...task.fields, ownerId } })}
                />
                <PersonPicker
                  label="Reviewer"
                  icon={icons.reviewer}
                  none={FROM_TEMPLATE}
                  placeholder={FROM_TEMPLATE}
                  people={reviewers}
                  value={chosen(task.fields.reviewerId)}
                  onChange={([reviewerId = ""]) => updateTask(index, { fields: { ...task.fields, reviewerId } })}
                />
              </View>
            ) : null}
          </Card>
        );
      })}
      <TaskChoiceSheet
        open={projectFor !== null}
        title="Project"
        search="Find a project"
        none="No project"
        choices={(projects.data?.projects ?? []).map(({ id, name }) => ({ id, label: name }))}
        value={projectFor === null ? [] : chosen(draft.tasks[projectFor]?.projectId)}
        onChange={([id]) => {
          if (projectFor === null) return;
          const project = projects.data?.projects.find((one) => one.id === id);
          updateTask(projectFor, { projectId: project?.id, expectedProjectVersion: project?.version });
        }}
        onClose={() => setProjectFor(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  part: { gap: space.lg },
  intro: { ...text.longText, color: color.sub },
  fields: { padding: space.lg, gap: space.fields },
});
