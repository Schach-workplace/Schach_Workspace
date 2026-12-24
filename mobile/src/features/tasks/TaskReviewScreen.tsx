// M4-T09.3: the page of the reviewer: what is done, all files as proof, Send back with a reason, Accept work.
// The note of the owner to the reviewer comes with BE-TASK-01. Until then there is no quote and no empty place.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useRamInput } from "../../ramInput";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { useMessage } from "../../ui/Message";
import { ReasonSheet } from "../../ui/ReasonSheet";
import { SectionTitle } from "../../ui/SectionTitle";
import { border, color, size, space, stroke, text, tone } from "../../ui/theme";
import { keptForms } from "../shell/keepForm";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkTask } from "../shell/workspaceTypes";
import { commentWords, daysAgo, newestComment, reviewNote, sentForReviewAt } from "./taskDetailWords";
import { answerLost, changedMessage, CHECK_CONNECTION, failedMessage, lookFirstMessage, sentenceOf } from "./taskErrors";
import { TaskFiles } from "./TaskFiles";
import { useDiscuss } from "./useDiscuss";
import type { TaskDetail } from "./useTaskDetail";
import { REASON_LIMIT, reviewDraft, reviewForm, type useTaskReview } from "./useTaskReview";

export type TaskReviewScreenProps = {
  task: WorkTask;
  detail: TaskDetail;
  review: ReturnType<typeof useTaskReview>;
  onDetails: () => void; // the task page with all facts
};

export function TaskReviewScreen({ task, detail, review, onDetails }: TaskReviewScreenProps) {
  const w = useWorkspace();
  const say = useMessage();
  const discuss = useDiscuss(task);
  const [asking, setAsking] = useState(false);
  const [reason, setReason, retireReason] = useRamInput(reviewDraft(task.id), "reason", "");
  const [failure, setFailure] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [now] = useState(() => new Date());
  const { company, work } = w;
  if (!work) return null;
  const form = reviewForm(company, task.id);
  function write(words: string) {
    setReason(words);
    // The question before a company switch counts it as typed text
    if (words.trim()) keptForms.keep(form, words);
    else keptForms.drop(form);
  }

  const zone = work.company.timezone || "Asia/Kolkata";
  const nameOf = (id: string) =>
    [...work.people, ...detail.people].find((person) => person.id === id)?.name;
  const owner = nameOf(task.ownerId);
  const sent = daysAgo(sentForReviewAt(work.activities, task.id), zone, now);
  const checks = task.checklist ?? [];
  const left = checks.filter(({ done }) => !done).length;
  const comment = newestComment(task);

  const toList = () => router.dismissTo({ pathname: "/task/review-list", params: { company } });

  function accept() {
    void review.accept({
      away: () => {
        say(lookFirstMessage);
        router.dismissTo({ pathname: "/task/[id]", params: { id: task.id, company } });
      },
      committed: () => {
        say({ kind: "done", title: "Work accepted", detail: "The owner can see it now." });
        toList();
      },
      changed: () => say(changedMessage),
      failed: (error, committed) => {
        if (!committed) say(failedMessage(error, "Work not accepted", accept));
      },
    });
  }

  // After a failure the sheet stays open with the words of the reviewer, and its button tries again
  function sendBack(reason: string) {
    setFailure("");
    void review.sendBack(reason, {
      committed: () => {
        setAsking(false);
        retireReason();
        keptForms.drop(form);
        say({ kind: "refused", title: "Sent back", detail: "The owner can see what to change." });
        toList();
      },
      changed: () => setFailure("Someone changed this task. Look at it again, then send it back."),
      failed: (error, committed) => {
        if (!committed) setFailure(`Not sent back. ${answerLost(error) ? CHECK_CONNECTION : sentenceOf(error)}`);
      },
    });
  }

  async function refresh() {
    setRefreshing(true);
    await detail.load();
    setRefreshing(false);
  }

  return (
    <PageFrame
      page="/task/[id]"
      id={task.id}
      title={task.title}
      subtitle={task.code ? `To review, ${task.code}` : "To review"}
      actions={discuss}
      onRefresh={() => void refresh()}
      refreshing={refreshing}
      strip={
        <ActionStrip aboveTabs>
          <Button
            label="Send back"
            icon={icons.undo}
            testID="review-send-back"
            onPress={() => {
              setFailure("");
              setAsking(true);
            }}
          />
          <Button
            kind="primary"
            label="Accept work"
            icon={icons.check}
            busy={review.busy && !asking}
            busyLabel="Accepting…"
            testID="review-accept"
            onPress={accept}
          />
        </ActionStrip>
      }
    >
      <View testID="task-review" style={styles.top}>
        <View style={styles.waiting}>
          <icons.review size={size.fieldIcon} color={tone.blue[0]} strokeWidth={stroke.icon} />
          <Text style={styles.waitingWords}>{reviewNote(task, work.me.id, nameOf)}</Text>
        </View>
        {owner ? <Text style={styles.owner}>{[owner, sent].filter(Boolean).join(", ")}</Text> : null}
      </View>

      <SectionTitle title="Checks done" />
      <View style={styles.lined}>
        {checks.length === 0 ? (
          <Sign good={false} words="No checklist" />
        ) : left === 0 ? (
          <Sign good words="Every step is finished" />
        ) : (
          <Sign good={false} words={left === 1 ? "1 step is still open" : `${left} steps are still open`} />
        )}
        {task.attachments.length ? (
          <Sign good words="Proof is attached" />
        ) : (
          <Sign good={false} words="No proof attached" />
        )}
      </View>

      <TaskFiles
        title="Proof"
        files={task.attachments}
        nameOf={nameOf}
        zone={zone}
        now={now}
        showAll
        onOpen={(file) => router.push({ pathname: "/task/proof", params: { id: task.id, company, file: file.id } })}
      />

      <SectionTitle title="About the task" />
      <View style={styles.last}>
        <ListRow
          first
          title="All details"
          second="What to do, checklist, time and links"
          spokenLabel="All details of this task"
          testID="review-details"
          onPress={onDetails}
        />
        <ListRow
          title="Comments and history"
          second={comment ? commentWords(comment.body) : "No comments yet"}
          spokenLabel="Comments and history"
          testID="review-activity"
          onPress={() => router.push({ pathname: "/task/activity", params: { id: task.id, company } })}
        />
      </View>

      <ReasonSheet
        open={asking}
        title="Send this back?"
        label="What should change?"
        confirmLabel="Send back"
        confirmIcon={icons.undo}
        cancelLabel="Go back"
        danger={false}
        maxLength={REASON_LIMIT}
        busy={review.busy}
        busyLabel="Sending…"
        error={failure || undefined}
        draft={reason}
        onDraft={write}
        onConfirm={sendBack}
        onClose={() => setAsking(false)}
      />
    </PageFrame>
  );
}

// Green only when it is true. Grey says that something is not there, and the words say what
function Sign({ good, words }: { good: boolean; words: string }) {
  const Icon = good ? icons.done : icons.notAllowed;
  return (
    <View style={styles.sign}>
      <View aria-hidden>
        <Icon size={size.icon} color={good ? tone.green[0] : color.sub} strokeWidth={stroke.icon} />
      </View>
      <Text style={styles.signWords}>{words}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  top: {
    padding: space.lg,
    gap: space.snug,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  waiting: { flexDirection: "row", alignItems: "center", gap: space.sm },
  waitingWords: { ...text.rowTitle, color: tone.blue[0], flex: 1, minWidth: 0 },
  owner: { ...text.note, color: color.sub },
  lined: { borderTopWidth: border.line, borderTopColor: color.line },
  sign: {
    minHeight: size.tickRow + 2 * space.xs + border.line, // 65 in the design
    paddingVertical: space.xs,
    paddingHorizontal: space.lg,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
    backgroundColor: color.card,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  signWords: { ...text.body, color: color.ink, flex: 1, minWidth: 0 },
  last: { paddingBottom: space.xl },
});
