// No drawing: follows TaskFilters (sheet) and TaskList (rows)
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, Text } from "react-native";
import { client } from "../../client";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { Meta } from "../../ui/Meta";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { Sheet } from "../../ui/Sheet";
import { StatusBox } from "../../ui/StatusBox";
import { StatusWord } from "../../ui/StatusWord";
import { color, space, text } from "../../ui/theme";
import { TaskBlockers } from "../inbox/TaskBlockers";
import type { WorkTask } from "../shell/workspaceTypes";
import { deadlineText, statusLookOf, statusWordOf } from "./taskDetailWords";
import { answerLost, CHECK_CONNECTION, sentenceOf } from "./taskErrors";
import { groupTaskLinks, LINKS_NOTE, readTaskImpact, type LinkedTask } from "./taskLinks";

type Impact = Awaited<ReturnType<typeof readTaskImpact>>;

export type TaskLinksSheetProps = {
  open: boolean;
  company: string;
  task: Pick<WorkTask, "id" | "parentId">;
  tasks: readonly WorkTask[]; // on the phone: they know the parent and the smaller tasks
  nameOf: (id: string) => string | undefined;
  zone: string;
  now: Date;
  onClose: () => void;
};

export function TaskLinksSheet({ open, company, task, tasks, nameOf, zone, now, onClose }: TaskLinksSheetProps) {
  const [answer, setAnswer] = useState<{ impact: Impact } | { error: unknown } | null>(null);
  if (!open && answer) setAnswer(null); // read again the next time
  const waiting = open && !answer;
  useEffect(() => {
    if (!waiting) return;
    let current = true;
    const generation = client.generation;
    const take = (next: { impact: Impact } | { error: unknown }) => {
      if (current && client.generation === generation) setAnswer(next);
    };
    readTaskImpact(<T,>(path: string) => client.request<T>(path), company, task.id).then(
      (impact) => take({ impact }),
      (error: unknown) => take({ error }),
    );
    return () => {
      current = false;
    };
  }, [waiting, company, task.id]);

  const groups = answer && "impact" in answer ? groupTaskLinks(task, answer.impact, tasks) : [];

  const row = (one: LinkedTask, at: number) => {
    const owner = nameOf(one.ownerId);
    const due = deadlineText(one.deadline, zone, now);
    const first = one.first ? `First ${deadlineText(one.first, zone, now)}` : "";
    return (
      <ListRow
        key={one.id}
        title={one.title}
        lead={<StatusBox of={statusLookOf(one.status)} />}
        second={
          <>
            <StatusWord of={statusLookOf(one.status)} />
            {owner ? <Meta icon={icons.person}>{owner}</Meta> : null}
            {due ? <Meta icon={icons.date}>{due}</Meta> : null}
            {first ? <Meta icon={icons.dateSet}>{first}</Meta> : null}
          </>
        }
        spokenLabel={[one.title, statusWordOf(one.status), owner, due && `due ${due}`, first].filter(Boolean).join(", ")}
        first={at === 0}
        testID="linked-task"
        onPress={() => {
          onClose();
          router.push({ pathname: "/task/[id]", params: { id: one.id, company } });
        }}
      />
    );
  };

  return (
    <Sheet open={open} title="Linked tasks" onClose={onClose}>
      {!answer ? (
        <Loading label="Loading the linked tasks" />
      ) : "error" in answer ? (
        <ScreenState
          icon={icons.failed}
          title="The linked tasks did not load"
          detail={answerLost(answer.error) ? CHECK_CONNECTION : sentenceOf(answer.error)}
          action={{ label: "Try again", icon: icons.retry, onPress: () => setAnswer(null) }}
        />
      ) : !groups.length ? (
        <ScreenState icon={icons.guestLink} title="No linked tasks" detail={LINKS_NOTE} />
      ) : (
        <>
          {groups.flatMap(({ id, title, tasks: linked }) => [
            <SectionTitle key={id} title={title} />,
            ...linked.map(row),
          ])}
          <Text style={styles.note}>{LINKS_NOTE}</Text>
        </>
      )}
      {open && answer ? <TaskBlockers taskId={task.id} /> : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  note: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingVertical: space.wide },
});
