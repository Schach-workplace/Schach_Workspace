// M3-T05.3: the task behind an answer, as the server shows it to this person now.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { advice, personName, taskDeadline } from "../../reportPageLabels";
import type { ReportQuestionResult } from "../../reportQuestions";
import { formatWorkDate } from "../../workDates";
import { Button } from "../../ui/Button";
import { FactRow } from "../../ui/FactRow";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { Notice } from "../../ui/Notice";
import { SectionTitle } from "../../ui/SectionTitle";
import { Sheet } from "../../ui/Sheet";
import type { StatusName } from "../../ui/StatusBox";
import { StatusWord } from "../../ui/StatusWord";
import { icons } from "../../ui/icons";
import { color, space, text } from "../../ui/theme";
import type { OpenSource } from "./useAskAI";

export type SourceSheetProps = {
  source?: OpenSource; // undefined: the sheet is closed
  onClose: () => void;
  onRetry: (id: string) => void;
  onOpenTask: (id: string) => void;
};

const STATUS: Readonly<Record<string, StatusName>> = {
  backlog: "backlog",
  todo: "todo",
  in_progress: "inProgress",
  in_review: "review",
  blocked: "blocked",
  done: "done",
  cancelled: "cancelled",
};

const PROBLEM = {
  network: "We could not reach your company server. Check your internet, then try again.",
  failed: "You cannot open this task now. It may be deleted, or you may not see it any more.",
} as const;

export function SourceSheet({ source, onClose, onRetry, onOpenTask }: SourceSheetProps) {
  // The words stay while the sheet goes down
  const [shown, setShown] = useState(source);
  if (source && source !== shown) setShown(source);

  const result = shown?.result;
  const task = result?.tasks.find(({ id }) => id === shown?.id);
  // Only a record that the server named as a source can be opened
  const canOpen = (id: string) => !!result?.sources.some((one) => one.kind === "task" && one.id === id);
  const problem = shown?.problem ?? (result && !task ? "failed" : undefined);
  return (
    <Sheet
      open={!!source}
      title="Source of the answer"
      onClose={onClose}
      actions={
        task && canOpen(task.id) ? (
          <Button
            label="Open task"
            kind="primary"
            icon={icons.next}
            iconAfter
            onPress={() => onOpenTask(task.id)}
            testID="ask-ai-open-task"
          />
        ) : undefined
      }
    >
      {result && task ? (
        <TaskFacts result={result} task={task} canOpen={canOpen} onOpenTask={onOpenTask} />
      ) : problem ? (
        <View style={styles.notice}>
          <Notice
            kind="red"
            text={PROBLEM[problem]}
            action={{ label: "Try again", onPress: () => shown && onRetry(shown.id) }}
          />
        </View>
      ) : (
        <Loading label="Checking this task" />
      )}
    </Sheet>
  );
}

type TaskFactsProps = {
  result: ReportQuestionResult;
  task: ReportQuestionResult["tasks"][number];
  canOpen: (id: string) => boolean;
  onOpenTask: (id: string) => void;
};

function TaskFacts({ result, task, canOpen, onOpenTask }: TaskFactsProps) {
  const { detail, timezone } = result;
  const status = Object.hasOwn(STATUS, task.status) ? STATUS[task.status] : undefined;
  return (
    <View>
      <View style={styles.head}>
        <Text style={styles.title}>{task.title}</Text>
        {task.code ? <Text style={styles.quiet}>{task.code}</Text> : null}
        {status ? (
          <StatusWord of={status} withIcon />
        ) : (
          <Text style={styles.quiet}>{task.status.replaceAll("_", " ")}</Text>
        )}
        {task.advice ? <Text style={styles.advice}>{advice[task.advice.reason]}</Text> : null}
      </View>
      <FactRow icon={icons.person} label="Owner" value={personName(task.owner)} />
      {task.reviewer ? <FactRow icon={icons.reviewer} label="Reviewer" value={personName(task.reviewer)} /> : null}
      <FactRow icon={icons.date} label="Deadline" value={taskDeadline(task, timezone)} />
      {detail ? <FactRow icon={icons.blocked} label="Blocked by" value={detail.blockerReason || "Nothing written"} /> : null}
      {detail?.deadlineChangeReason ? (
        <FactRow icon={icons.edit} label="Why the date changed" value={detail.deadlineChangeReason} />
      ) : null}
      <FactRow icon={icons.time} label="Checked" value={formatWorkDate(result.asOf, timezone)} />
      {detail?.dependencies.length ? (
        <>
          <SectionTitle title="Must be done first" />
          {detail.dependencies.map(({ id, code, title, owner, unresolved }, index) => (
            <ListRow
              key={id}
              first={index === 0}
              title={title}
              second={[code, unresolved ? "Not finished" : "Finished", personName(owner)].filter(Boolean).join(" · ")}
              onPress={canOpen(id) ? () => onOpenTask(id) : undefined}
            />
          ))}
          {detail.dependenciesTruncated ? (
            <Text style={[styles.quiet, styles.note]}>These are the first 20. Open the task to see all.</Text>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { paddingHorizontal: space.lg, paddingBottom: space.md },
  head: { paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.xs },
  title: { ...text.rowTitle, color: color.ink },
  quiet: { ...text.meta, color: color.sub },
  advice: { ...text.metaSemi, color: color.ink },
  note: { padding: space.lg },
});
