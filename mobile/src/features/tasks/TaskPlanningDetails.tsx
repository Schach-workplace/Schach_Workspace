import { StyleSheet, Text, View } from "react-native";
import { repeatDates } from "../../../../shared/taskRecurrence";
import { taskCollaborators } from "../../../../shared/taskCollaborators";
import { Button } from "../../ui/Button";
import { icons } from "../../ui/icons";
import { dayLabel } from "../../ui/MonthGrid";
import { color, space, text } from "../../ui/theme";
import { taskStatus } from "../../taskPresentation";
import type { WorkData, WorkTask } from "../shell/workspaceTypes";
import type { TaskCreateDraft } from "../../taskCreateModel";

type Planning = Pick<TaskCreateDraft, "dependencies" | "collaborators" | "dueDate" | "recurrence">;
type Props = {
  field: string;
  work: WorkData;
  values: Planning;
  change?: (patch: Partial<Pick<Planning, "dependencies" | "collaborators">>) => void;
};

export function taskChoice(work: WorkData, task: WorkTask) {
  const owner = work.people.find((person) => person.id === task.ownerId)?.name;
  const detail = [task.code, owner, task.dueDate && dayLabel(task.dueDate), task.status && taskStatus(task.status).label]
    .filter(Boolean).join(" · ");
  return { id: task.id, label: task.title, detail };
}

/** Keep details in the form after the choice sheet closes. Locked fields stay read only. */
export function TaskPlanningDetails({ field, work, values, change }: Props) {
  if (field === "recurrence") {
    const dates = repeatDates(values.dueDate, values.recurrence);
    return dates.length ? (
      <Text accessibilityLiveRegion="polite" style={styles.note}>Next deadlines: {dates.map((date) => dayLabel(date)).join(" · ")}</Text>
    ) : null;
  }
  if (field !== "dependencies" && field !== "collaborators") return null;
  if (!values[field].length) return null;
  const dependencies = field === "dependencies";
  const people = dependencies ? [] : taskCollaborators(work);
  return (
    <View style={styles.list}>
      {values[field].map((id) => {
        const task = dependencies ? work.tasks.find((item) => item.id === id) : undefined;
        const name = dependencies
          ? task?.title ?? "Unavailable task"
          : people.find((person) => person.id === id)?.name ?? "Unavailable person";
        return (
          <View key={id} style={styles.item}>
            {task ? <Text style={styles.detail}>{taskChoice(work, task).detail}</Text> : null}
            {change ? (
              <Button
                kind="line"
                tight
                icon={icons.close}
                label={name}
                spokenLabel={`Remove ${dependencies ? "dependency" : "collaborator"} ${name}`}
                onPress={() => change({ [field]: values[field].filter((one) => one !== id) })}
              />
            ) : <Text style={styles.detail}>{name}</Text>}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  note: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.wide },
  list: { paddingHorizontal: space.lg, paddingBottom: space.wide, gap: space.md, flexDirection: "row", flexWrap: "wrap" },
  item: { maxWidth: "100%", gap: space.near, alignItems: "flex-start" },
  detail: { ...text.note, color: color.sub },
});
