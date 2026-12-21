import { StyleSheet } from "react-native";
import { Text, Box } from "./GluestackUI";
import ActivityTimeline from "./ActivityTimeline";
import { SectionHeading, Surface, mobileUI } from "./MobileUI";
import { copy } from "./copy";
import { colors, metrics, space } from "./mobileTheme";
import { taskPriorityLabel } from "./taskPresentation";
import { formatWorkDate } from "./workDates";
import { checklistProgress } from "../../shared/checklistProgress";
import type { WorkData, WorkTask } from "./Workspace";

export type TaskPerson = { id: string; name: string };

export function TaskFacts({ task, work }: { task: WorkTask; work: WorkData }) {
  const zone = work.company.timezone;
  const person = (id: string) =>
    work.people.find((entry) => entry.id === id)?.name;
  const linkedTask = (id: string) => {
    const linked = work.tasks?.find((entry) => entry.id === id);
    return linked && [linked.code, linked.title].filter(Boolean).join(" · ");
  };
  const department = work.departments?.find(
    (entry) => entry.id === task.departmentId,
  )?.name;
  const project = work.projects?.find(
    (entry) => entry.id === task.projectId,
  )?.name;
  const checklistCompletion = checklistProgress(task.checklist ?? []);
  const progress = checklistCompletion?.percent ?? task.progress;
  const facts = [
    ["Department", department],
    ["Project", project],
    [
      "Reviewer",
      task.reviewerId
        ? (person(task.reviewerId) ?? "Assigned reviewer")
        : "No reviewer",
    ],
    ["Independent review", task.requiresApproval ? "Required" : "Optional"],
    ["Priority", taskPriorityLabel(task.priority)],
    [
      checklistCompletion ? "Checklist progress" : "Progress estimate",
      progress === undefined ? undefined : `${progress}%`,
    ],
    [
      "Estimated effort",
      task.estimatedHours === undefined
        ? undefined
        : `${task.estimatedHours} h`,
    ],
    ["Start date", task.startDate && formatWorkDate(task.startDate, zone)],
    [
      "Original deadline",
      task.originalDueAt || task.originalDueDate
        ? formatWorkDate(
            task.originalDueAt || task.originalDueDate,
            task.originalDueTimezone || zone,
          )
        : undefined,
    ],
    ["Deadline change reason", task.deadlineChangeReason],
    ["Blocker reason", task.blockerReason],
    [
      "Repeat schedule",
      task.recurrence && task.recurrence !== "none"
        ? task.recurrence
        : undefined,
    ],
    ["Tags", task.tags?.join(", ")],
    ["Parent task", task.parentId && linkedTask(task.parentId)],
    [
      "Dependencies",
      task.dependencies?.map(linkedTask).filter(Boolean).join("\n"),
    ],
    [
      "Collaborators",
      task.collaborators?.map(person).filter(Boolean).join(", "),
    ],
    ["Created by", task.createdBy && person(task.createdBy)],
    ["Created", task.createdAt && formatWorkDate(task.createdAt, zone)],
    ["Completed", task.completedAt && formatWorkDate(task.completedAt, zone)],
  ];
  return (
    <Surface>
      <SectionHeading title="Task information" />
      <Box style={styles.grid}>
        {facts.map(([label, value]) => value ? (
          <Box key={label} accessible accessibilityLabel={`${label}, ${value}`} style={styles.fact}>
            <Text style={mobileUI.filterLabel}>{label}</Text>
            <Text style={copy.text}>{value}</Text>
          </Box>
        ) : null)}
      </Box>
    </Surface>
  );
}

export function TaskAuditTrail({
  taskId,
  work,
}: {
  taskId: string;
  work: WorkData;
}) {
  const entries = (work.activities ?? [])
    .filter((entry) => entry.taskId === taskId)
    .sort((first, second) => second.createdAt.localeCompare(first.createdAt));
  return (
    <Surface>
      <SectionHeading title="Audit trail" />
      {entries.length ? (
        <ActivityTimeline
          entries={entries}
          person={(id) => work.people.find((person) => person.id === id)?.name}
          timezone={work.company.timezone}
        />
      ) : (
        <Text style={mobileUI.secondary}>No activity recorded yet.</Text>
      )}
    </Surface>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  fact: { flexGrow: 1, flexBasis: 148, minWidth: 0, gap: space.xs, padding: space.md, borderRadius: metrics.radius, backgroundColor: colors.canvas },
});
