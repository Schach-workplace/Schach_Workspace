// No drawing: follows Reports
// M6-T07.2 (G-KPI-C19): the answer to one question: a sentence with the number, then the tasks behind it.
import { StyleSheet, Text, View } from "react-native";
import { FactRow } from "../../ui/FactRow";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { Notice } from "../../ui/Notice";
import { SectionTitle } from "../../ui/SectionTitle";
import { dayLabel } from "../../ui/MonthGrid";
import { TextButton } from "../../ui/TextButton";
import { border, color, space, text } from "../../ui/theme";
import type { ReportQuestionResult, ReportQuestionSelection } from "../../reportQuestions";
import { TaskRow } from "../tasks/TaskRow";
import { ALL_NUMBERS, metricNote, metricText, momentWords } from "./copyWords";
import { answerSentence, dueText, hoursText, personText, statusText } from "./questionWords";
import { periodWords } from "./reportWeeks";

export type ReportAnswerProps = {
  selection: ReportQuestionSelection;
  result: ReportQuestionResult;
  onOpenTask: (id: string) => void;
  onOpenCopy: (id: string) => void;
  onChooseTask: (id: string) => void; // several tasks have the same name
  onMore?: () => void; // missing: everything is on the screen
  loadingMore: boolean;
};

export function ReportAnswer({ selection, result, onOpenTask, onOpenCopy, onChooseTask, onMore, loadingMore }: ReportAnswerProps) {
  const { tasks, sources, choices, detail, coverage, window, timezone } = result;
  // Only what the server gave as a source may be opened
  const open = new Set(sources.filter(({ kind }) => kind === "task").map(({ id }) => id));
  const copy = sources.find(({ kind }) => kind === "historical_report");

  if (choices?.length)
    return (
      <View testID="report-answer">
        <SectionTitle title="Which task do you mean?" />
        {choices.map((task, index) => (
          <ListRow
            key={task.id}
            first={index === 0}
            title={task.title}
            second={task.code || undefined}
            spokenLabel={[task.title, task.code].filter(Boolean).join(", ")}
            onPress={() => onChooseTask(task.id)}
          />
        ))}
      </View>
    );

  const unclear = [
    coverage.invalidDeadlines ? `${coverage.invalidDeadlines} with a date that is not clear` : "",
    coverage.undatedTasks ? `${coverage.undatedTasks} without a date` : "",
    coverage.unknownOwners ? `${coverage.unknownOwners} without a known owner` : "",
    coverage.inactiveOwners ? `${coverage.inactiveOwners} of a person who left` : "",
  ].filter(Boolean);

  return (
    <View testID="report-answer">
      <View accessible accessibilityLiveRegion="polite" style={styles.around}>
        <Text testID="report-answer-sentence" style={styles.sentence}>
          {answerSentence(selection, result)}
        </Text>
        <Text style={styles.quiet}>
          {[
            window?.from && window.to ? periodWords({ from: window.from, to: window.to }) : "",
            `As it is on ${momentWords(result.asOf, timezone)}`,
          ]
            .filter(Boolean)
            .join(". ")}
        </Text>
      </View>

      <Numbers result={result} />

      {tasks.length ? (
        <>
          <SectionTitle title={result.intent === "task_detail" ? "Task" : "Tasks"} />
          {tasks.map((task, index) => {
            const due = dueText(task, timezone);
            const late = task.advice?.reason === "overdue" || selection === "overdue";
            const owner = personText(task.owner);
            return open.has(task.id) ? (
              <TaskRow
                key={task.id}
                id={task.id}
                title={task.title}
                status={task.status}
                due={due}
                late={late}
                owner={owner}
                first={index === 0}
                onOpen={onOpenTask}
              />
            ) : (
              <ListRow
                key={task.id}
                first={index === 0}
                title={task.title}
                second={[statusText(task.status), due, owner].join(", ")}
              />
            );
          })}
          {loadingMore ? (
            <Loading label="Loading more tasks" />
          ) : onMore ? (
            <View style={styles.more}>
              <TextButton label="Show more tasks" icon={icons.expand} testID="report-answer-more" onPress={onMore} />
            </View>
          ) : null}
          {unclear.length && !onMore ? <Text style={styles.note}>{`In this list: ${unclear.join(", ")}.`}</Text> : null}
        </>
      ) : null}
      {window?.unusableDeadlines ? (
        <View style={styles.around}>
          <Notice text={`${window.unusableDeadlines} more without a clear date are not in this answer.`} />
        </View>
      ) : null}

      {detail ? (
        <>
          <View style={styles.facts}>
            {tasks[0]?.reviewer ? (
              <FactRow icon={icons.reviewer} label="Reviewer" value={personText(tasks[0].reviewer)} />
            ) : null}
            <FactRow icon={icons.blocked} label="Blocked" value={detail.blockerReason || "No reason is written"} />
            {detail.deadlineChangeReason ? (
              <FactRow icon={icons.date} label="New date" value={detail.deadlineChangeReason} />
            ) : null}
          </View>
          <SectionTitle title="Must be finished first" />
          {detail.dependencies.length ? (
            detail.dependencies.map((one, index) => (
              <ListRow
                key={one.id}
                first={index === 0}
                title={one.title}
                second={`${one.unresolved ? "Not finished" : "Finished"}, ${personText(one.owner)}`}
                onPress={open.has(one.id) ? () => onOpenTask(one.id) : undefined}
              />
            ))
          ) : (
            <Text style={styles.note}>This task waits for no other task.</Text>
          )}
          {detail.dependenciesTruncated ? <Text style={styles.note}>These are the first 20.</Text> : null}
        </>
      ) : null}

      {copy ? (
        <View style={styles.more}>
          <TextButton label="Open this copy" icon={icons.reports} testID="report-answer-copy" onPress={() => onOpenCopy(copy.id)} />
        </View>
      ) : null}
    </View>
  );
}

/** The numbers of a project, a time, a copy or the work of each person. */
function Numbers({ result }: { result: ReportQuestionResult }) {
  const { project, period, historical, workload } = result;
  if (project)
    return (
      <View style={styles.facts}>
        <FactRow icon={icons.projects} label="Project" value={statusText(project.status)} />
        {project.due ? <FactRow icon={icons.date} label="Due" value={dayLabel(project.due)} /> : null}
        {Object.entries(project.counts).map(([status, count]) => (
          <FactRow key={status} icon={icons.tasks} label={statusText(status)} value={String(count)} />
        ))}
      </View>
    );
  if (period)
    return (
      <View style={styles.facts}>
        <FactRow icon={icons.tasks} label="Work due" value={String(period.cohort)} />
        <FactRow icon={icons.done} label="Done" value={String(period.done)} />
        <FactRow icon={icons.check} label="Accepted" value={String(period.accepted)} />
        <FactRow icon={icons.late} label="Late" value={String(period.overdue)} />
        <FactRow icon={icons.blocked} label="Blocked" value={String(period.blocked)} />
        <FactRow icon={icons.review} label="To review" value={String(period.pending)} />
      </View>
    );
  if (historical)
    return (
      <View style={styles.rows}>
        {ALL_NUMBERS.filter(({ code }) => historical.metrics[code]).map(({ code, title }, index) => {
          const metric = historical.metrics[code];
          return (
            <ListRow
              key={code}
              first={index === 0}
              title={title}
              second={metricNote(metric) || undefined}
              trail={<Text style={styles.number}>{metricText(metric)}</Text>}
            />
          );
        })}
      </View>
    );
  if (workload)
    return workload.weeks.map((week) => (
      <View key={week.from}>
        <SectionTitle title={periodWords({ from: week.selectedFrom, to: week.selectedTo })} />
        {week.people.length ? (
          week.people.map((person, index) => (
            <ListRow
              key={person.id}
              first={index === 0}
              title={person.name}
              second={
                person.capacityState === "recorded_positive"
                  ? `Has ${hoursText(person.recordedCapacity)} in a week${person.utilization === null ? "" : `, ${Math.round(person.utilization)}% is used`}`
                  : "The hours in a week are not known"
              }
              trail={<Text style={styles.number}>{hoursText(person.remainingHours)}</Text>}
            />
          ))
        ) : (
          <Text style={styles.note}>No work in this week.</Text>
        )}
      </View>
    ));
  return null;
}

const styles = StyleSheet.create({
  around: { paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.snug },
  sentence: { ...text.sheetTitle, color: color.ink },
  quiet: { ...text.meta, color: color.sub },
  note: { ...text.meta, color: color.sub, paddingVertical: space.sm, paddingHorizontal: space.lg },
  number: { ...text.rowTitleHeavy, color: color.ink },
  facts: { backgroundColor: color.card, borderBottomWidth: border.line, borderBottomColor: color.line },
  rows: { borderBottomWidth: border.line, borderBottomColor: color.line },
  more: { alignItems: "center", paddingVertical: space.sm },
});
