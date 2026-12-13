import { Text, View } from "react-native";
import { metricValue } from "../../shared/reports/types";
import { Action, ui } from "./ConnectUI";
import {
  EmptyState,
  RecordCard,
  SectionHeading,
  Surface,
  mobileUI,
} from "./MobileUI";
import { copy } from "./copy";
import { formatWorkDate } from "./workDates";
import type {
  ReportQuestionResult,
  ReportQuestionTask,
} from "./reportQuestions";

const advice = {
  overdue: "Review overdue work",
  due_today: "Work due today",
  review_requested: "Review requested from you",
};

const historicalLabels: Record<string, string> = {
  "acceptance.unique_tasks": "Unique accepted tasks",
  "acceptance.episodes": "Acceptance episodes",
  "state.open": "Open at the end of the period",
  "state.overdue": "Overdue at the end of the period",
  "effort.logged_hours": "Recorded effort",
};

function personName(person?: ReportQuestionTask["owner"]) {
  if (!person?.name) return "Unknown";
  return person.state === "inactive"
    ? person.name + " (inactive)"
    : person.name;
}

function taskDeadline(task: ReportQuestionTask, timezone: string) {
  if (task.dueState === "invalid") return "Invalid deadline";
  if (!task.due) return "No deadline";
  return formatWorkDate(
    task.due.at || task.due.date,
    task.due.timezone || timezone,
  );
}

function Fact({ label, value }: { label: string; value: string | number }) {
  return (
    <View>
      <Text style={mobileUI.secondary}>{label}</Text>
      <Text style={copy.text}>{value}</Text>
    </View>
  );
}

function Summary({ result }: { result: ReportQuestionResult }) {
  const { project, period, workload, historical } = result;
  if (project)
    return (
      <Surface>
        <SectionHeading
          title={project.name}
          description={project.status.replaceAll("_", " ")}
        />
        {project.due && (
          <Fact label="Due date" value={formatWorkDate(project.due)} />
        )}
        {Object.entries(project.counts).map(([status, count]) => (
          <Fact
            key={status}
            label={status.replaceAll("_", " ")}
            value={count}
          />
        ))}
      </Surface>
    );
  if (period)
    return (
      <Surface>
        <Text style={copy.text}>
          Current due-date cohort and current acceptance counts.
        </Text>
        <Fact label="Tasks due in period" value={period.cohort} />
        <Fact label="Completed from due cohort" value={period.done} />
        <Fact label="Accepted in period" value={period.accepted} />
        <Fact label="Overdue" value={period.overdue} />
        <Fact label="Blocked" value={period.blocked} />
        <Fact label="In review" value={period.pending} />
      </Surface>
    );
  if (historical)
    return (
      <Surface>
        <Text style={copy.text}>
          Historical snapshot with recorded acceptance and coverage.
        </Text>
        {Object.entries(historical.metrics).map(([code, metric]) => (
          <Fact
            key={code}
            label={historicalLabels[code] ?? code.replace(/[._]/g, " ")}
            value={metricValue(metric)}
          />
        ))}
        {historical.coverage.map((entry) => (
          <Text key={entry} style={mobileUI.secondary}>
            {entry}
          </Text>
        ))}
      </Surface>
    );
  if (workload)
    return (
      <Surface>
        <Text style={copy.text}>{workload.methodDescription}</Text>
        <Fact
          label="Unique selected remaining hours"
          value={workload.coverage.uniqueSelectedRemainingHours}
        />
        {workload.weeks.map((week) => (
          <View key={week.from} style={copy.stack}>
            <SectionHeading title={"Week of " + formatWorkDate(week.from)} />
            <Fact
              label="Hours of weekly exposure"
              value={week.remainingHours}
            />
            {week.people.map((person) => (
              <View key={person.id}>
                <Text style={ui.name}>{person.name}</Text>
                <Text style={mobileUI.secondary}>
                  {person.remainingHours} remaining hours
                  {person.capacityState === "recorded_positive"
                    ? ` · ${person.recordedCapacity} capacity hours`
                    : ""}
                  {person.utilization != null
                    ? ` · ${person.utilization}% utilization`
                    : ""}
                </Text>
              </View>
            ))}
          </View>
        ))}
      </Surface>
    );
  return null;
}

export function ReportQuestionResultView({
  result,
  onOpenTask,
  onOpenSnapshot,
}: {
  result: ReportQuestionResult;
  onOpenTask?: (id: string) => void;
  onOpenSnapshot?: (id: string) => void;
}) {
  const { coverage, detail, sources, tasks, window } = result;
  const taskSources = new Set(
    sources
      .filter((source) => source.kind === "task")
      .map((source) => source.id),
  );
  const snapshot = sources.find(
    (source) => source.kind === "historical_report",
  );
  return (
    <View style={copy.stack}>
      <Text style={mobileUI.secondary}>
        As of {formatWorkDate(result.asOf, result.timezone)}
        {window?.from && window.to
          ? ` · ${formatWorkDate(window.from)} to ${formatWorkDate(window.to)}`
          : ""}
      </Text>
      {result.intent !== "task_detail" && (
        <Text style={copy.text} accessibilityLiveRegion="polite">
          {result.metrics.total}{" "}
          {result.historical ? "snapshot rows" : "matching tasks"}
        </Text>
      )}
      <Summary result={result} />
      {tasks.map((task) => {
        const title = [task.code, task.title].filter(Boolean).join(" · ");
        const facts = [
          "Owner " + personName(task.owner),
          task.reviewer && "Reviewer " + personName(task.reviewer),
          "Due " + taskDeadline(task, result.timezone),
          task.advice?.advisory && advice[task.advice.reason],
        ]
          .filter(Boolean)
          .join(" · ");
        return onOpenTask && taskSources.has(task.id) ? (
          <RecordCard
            key={task.id}
            title={title}
            label={"Open task " + title}
            detail={facts}
            status={task.status}
            onPress={() => onOpenTask(task.id)}
          />
        ) : (
          <Surface key={task.id}>
            <Text style={ui.name}>{title}</Text>
            <Text style={copy.text}>{task.status.replaceAll("_", " ")}</Text>
            <Text style={mobileUI.secondary}>{facts}</Text>
          </Surface>
        );
      })}
      {detail && (
        <Surface>
          <Fact
            label="Recorded blocker"
            value={detail.blockerReason || "None recorded."}
          />
          {detail.deadlineChangeReason && (
            <Fact
              label="Recorded deadline change"
              value={detail.deadlineChangeReason}
            />
          )}
          <SectionHeading title="Visible prerequisites" />
          {!detail.dependencies.length && (
            <Text style={copy.text}>No visible prerequisites.</Text>
          )}
          {detail.dependencies.map((dependency) => {
            const title = [dependency.code, dependency.title]
              .filter(Boolean)
              .join(" · ");
            const status = dependency.unresolved ? "Unresolved" : "Complete";
            return onOpenTask && taskSources.has(dependency.id) ? (
              <RecordCard
                key={dependency.id}
                title={title}
                label={"Open prerequisite " + title}
                status={status}
                detail={personName(dependency.owner)}
                onPress={() => onOpenTask(dependency.id)}
              />
            ) : (
              <Fact
                key={dependency.id}
                label={title}
                value={status + " · " + personName(dependency.owner)}
              />
            );
          })}
          {detail.dependenciesTruncated && (
            <Text style={mobileUI.secondary}>
              Showing the first 20 visible prerequisites.
            </Text>
          )}
        </Surface>
      )}
      {!tasks.length &&
        !result.workload &&
        !result.historical &&
        !result.project &&
        !result.period && (
          <EmptyState
            title="No matching tasks"
            description="Change the dates or filters to broaden the report."
          />
        )}
      {tasks.length > 0 && (
        <Text style={mobileUI.secondary}>
          {coverage.undatedTasks} undated · {coverage.invalidDeadlines} invalid
          deadlines · {coverage.unknownOwners} unknown owners ·{" "}
          {coverage.inactiveOwners} inactive owners
        </Text>
      )}
      {!!window?.unusableDeadlines && (
        <Text style={mobileUI.secondary}>
          {window.unusableDeadlines} tasks without a usable deadline
        </Text>
      )}
      {snapshot && onOpenSnapshot && (
        <Action
          title="Open historical report"
          onPress={() => onOpenSnapshot(snapshot.id)}
        />
      )}
    </View>
  );
}
