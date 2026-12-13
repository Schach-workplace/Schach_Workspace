import { Text, View } from "react-native";
import { describeActivity } from "../../shared/taskActivity";
import { SectionHeading, Surface, mobileUI } from "./MobileUI";
import { copy } from "./copy";
import { formatWorkDate } from "./workDates";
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
    [
      "Priority",
      task.priority && task.priority[0].toUpperCase() + task.priority.slice(1),
    ],
    [
      "Progress estimate",
      task.progress === undefined ? undefined : `${task.progress}%`,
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
      {facts.map(([label, value]) =>
        value ? (
          <View
            key={label}
            accessible
            accessibilityLabel={`${label}, ${value}`}
          >
            <Text style={mobileUI.filterLabel}>{label}</Text>
            <Text style={copy.text}>{value}</Text>
          </View>
        ) : null,
      )}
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
  const entries = (work.activities ?? []).filter(
    (entry) => entry.taskId === taskId,
  );
  return (
    <Surface>
      <SectionHeading title="Audit trail" />
      {entries.length === 0 && (
        <Text style={mobileUI.secondary}>No activity recorded yet.</Text>
      )}
      {entries.map((entry) => {
        const actor = work.people.find(
          (person) => person.id === entry.userId,
        )?.name;
        const { label, detail } = describeActivity(entry.action, entry.detail);
        return (
          <View key={entry.id}>
            <Text style={mobileUI.recordTitle}>
              {actor ? `${actor} ${label}` : label}
            </Text>
            {!!detail && <Text style={copy.text}>{detail}</Text>}
            <Text style={mobileUI.secondary}>
              {formatWorkDate(entry.createdAt, work.company.timezone)}
            </Text>
          </View>
        );
      })}
    </Surface>
  );
}
