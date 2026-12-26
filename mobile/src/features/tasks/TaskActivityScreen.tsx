// No drawing: follows TaskDetail
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { DEFAULT_NUDGE } from "../../taskCollaboration";
import { ActionStrip } from "../../ui/ActionStrip";
import { Avatar } from "../../ui/Avatar";
import { Button } from "../../ui/Button";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { LoadMore, useRowsInSteps } from "../../ui/loadMore";
import { useMessage } from "../../ui/Message";
import { Meta } from "../../ui/Meta";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { Sheet } from "../../ui/Sheet";
import { avatar, border, color, space, text } from "../../ui/theme";
import { Timeline } from "../../ui/Timeline";
import { keptForms } from "../shell/keepForm";
import { phoneOffline } from "../shell/connection";
import { PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkData, WorkTask } from "../shell/workspaceTypes";
import { accessLost } from "./taskErrors";
import { commentsOf, historyOf } from "./taskHistory";
import { TaskLinksSheet } from "./TaskLinksSheet";
import { TaskNotReady } from "./TaskNotReady";
import { taskRights } from "./taskRights";
import { commentForm, useTaskComments } from "./useTaskComments";
import { useTaskDetail, type TaskDetail } from "./useTaskDetail";

const PAGE = "/task/activity";
const TITLE = "Comments and history";
const COMMENT_LIMIT = 10_000;
const NUDGE_LIMIT = 2000;
const PARTS = [
  { value: "comments", label: "Comments" },
  { value: "history", label: "History" },
] as const;

export type TaskActivityScreenProps = {
  id: string;
  links?: boolean; // the address asks for the linked tasks
};

export function TaskActivityScreen({ id, links = false }: TaskActivityScreenProps) {
  const w = useWorkspace();
  const detail = useTaskDetail(w, id, { keepShown: true });
  const lost = accessLost(detail.failure);
  const form = commentForm(w.company, id);
  useEffect(() => {
    if (lost) keptForms.drop(form);
  }, [lost, form]);
  if (!detail.task || !w.work) return <TaskNotReady page={PAGE} id={id} title={TITLE} detail={detail} />;
  return <ActivityPage key={form} form={form} task={detail.task} work={w.work} detail={detail} links={links} />;
}

type ActivityPageProps = { form: string; task: WorkTask; work: WorkData; detail: TaskDetail; links: boolean };

function ActivityPage({ form, task, work, detail, links }: ActivityPageProps) {
  const w = useWorkspace();
  const { strip: connection } = useConnection();
  const say = useMessage();
  const [part, setPart] = useState<(typeof PARTS)[number]["value"]>("comments");
  const [words, setWords] = useState(() => keptForms.read<string>(form) ?? "");
  const [missing, setMissing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [ask, setAsk] = useState(DEFAULT_NUDGE);
  const [showLinks, setShowLinks] = useState(links);
  const [refreshing, setRefreshing] = useState(false);
  const [now] = useState(() => new Date());
  const field = useRef<TextInputInstance>(null);
  const latest = useRef(() => {}); // Try again on the red card sends what stands in the field then
  const comments = useTaskComments(w, task, {
    onChanged: () => detail.load(true),
    onFailed: (reason) => {
      if (asking) return; // the sheet says it
      say({
        kind: "failed",
        title: "Comment not sent",
        detail: reason,
        action: { label: "Try again", onPress: () => latest.current() },
      });
    },
  });

  const rights = taskRights(work, task);
  const zone = work.company.timezone || "Asia/Kolkata";
  const nameOf = (id: string) => [...work.people, ...detail.people].find((person) => person.id === id)?.name;
  const list = commentsOf(task, { nameOf, zone, now });
  const history = historyOf(work.activities, task.id, { nameOf, zone, now });
  const steps = useRowsInSteps(history.lines);
  const owner = (nameOf(task.ownerId) ?? "The owner").split(" ")[0];

  function write(next: string) {
    setWords(next);
    setMissing(false);
    if (next.trim()) keptForms.keep(form, next);
    else keptForms.drop(form);
  }
  const offline = () => {
    if (!phoneOffline(connection)) return false;
    say({ kind: "failed", title: "No internet", detail: "Your text stays here. Try again when you are online." });
    return true;
  };

  async function send() {
    if (!words.trim()) {
      setMissing(true);
      field.current?.focus();
      return;
    }
    if (offline()) return;
    const sent = await comments.comment(words, () => {
      setWords("");
      keptForms.drop(form);
    });
    if (sent) say({ kind: "done", title: "Comment sent", detail: "Everyone with this task can read it." });
  }
  useLayoutEffect(() => {
    latest.current = () => void send();
  });

  async function askOwner() {
    if (offline()) return;
    const sent = await comments.askForUpdate(ask.trim(), () => setAsking(false));
    if (sent) say({ kind: "done", title: "Asked for an update", detail: `${owner} gets it in the Inbox.` });
  }

  async function refresh() {
    setRefreshing(true);
    await detail.load();
    setRefreshing(false);
  }

  const strip =
    part === "comments" && (rights.comment || rights.nudge) ? (
      <ActionStrip aboveTabs>
        {rights.nudge ? (
          <Button
            label="Ask for an update"
            icon={icons.message}
            testID="task-ask-update"
            onPress={() => {
              setAsk(DEFAULT_NUDGE);
              comments.setError("");
              setAsking(true);
            }}
          />
        ) : null}
        {rights.comment ? (
          <Button
            kind="primary"
            label="Send"
            spokenLabel="Send the comment"
            icon={icons.send}
            busy={comments.busy && !asking}
            busyLabel="Sending…"
            testID="task-comment-send"
            onPress={() => void send()}
          />
        ) : null}
      </ActionStrip>
    ) : undefined;

  return (
    <PageFrame
      page={PAGE}
      id={task.id}
      title={TITLE}
      subtitle={task.code}
      strip={strip}
      onRefresh={() => void refresh()}
      refreshing={refreshing}
    >
      <View style={styles.switch}>
        <ChoiceSwitch label="What to show" options={PARTS} value={part} onChange={setPart} />
      </View>
      {part === "comments" ? (
        <>
          {rights.comment ? null : (
            <View style={styles.box}>
              <Notice text="You can read the comments, but not write one." />
            </View>
          )}
          {list.length ? (
            <View style={styles.list}>
              {list.map((one) => (
                <View key={one.id} style={styles.comment} testID="task-comment">
                  <Avatar person={{ id: one.userId, name: one.name }} size={avatar.row} decorative />
                  <View style={styles.words}>
                    <Text style={styles.name}>{one.name}</Text>
                    <Text style={styles.time}>{one.time}</Text>
                    {one.decision ? (
                      <Meta icon={one.decision === "Accepted" ? icons.done : icons.undo}>{one.decision}</Meta>
                    ) : null}
                    <Text selectable style={styles.text}>
                      {one.text}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          ) : (
            <ScreenState
              icon={icons.message}
              title="No comments yet"
              detail={rights.comment ? "Share an update or ask a question." : "Nobody has written anything here."}
            />
          )}
          {rights.comment ? (
            <View style={styles.box}>
              <Field
                ref={field}
                label="Write a comment"
                multiline
                value={words}
                maxLength={COMMENT_LIMIT}
                editable={!comments.busy}
                error={missing ? "Write the comment first." : undefined}
                onChangeText={write}
                testID="task-comment-field"
              />
            </View>
          ) : null}
        </>
      ) : (
        <>
          {history.lines.length ? (
            <Timeline items={steps.rows} />
          ) : (
            <ScreenState icon={icons.history} title="No history here" detail="Older history is not on this phone." />
          )}
          <LoadMore more={steps.more} load={steps.showMore} testID="task-history-more" />
          {history.lines.length && !history.complete && !steps.more ? (
            <Text style={styles.older}>Older history is not on this phone.</Text>
          ) : null}
        </>
      )}

      <Sheet
        open={asking}
        title="Ask for an update"
        busy={comments.busy}
        error={comments.error || undefined}
        onClose={() => setAsking(false)}
        actions={
          <Button
            kind="primary"
            label="Send"
            icon={icons.send}
            busy={comments.busy}
            busyLabel="Sending…"
            testID="task-ask-send"
            onPress={() => void askOwner()}
          />
        }
      >
        <View style={styles.box}>
          <Field
            label={`Message to ${owner}`}
            multiline
            value={ask}
            maxLength={NUDGE_LIMIT}
            editable={!comments.busy}
            onChangeText={setAsk}
            testID="task-ask-field"
          />
        </View>
      </Sheet>
      <TaskLinksSheet
        open={showLinks}
        company={w.company}
        task={task}
        tasks={work.tasks}
        nameOf={nameOf}
        zone={zone}
        now={now}
        onClose={() => setShowLinks(false)}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  switch: { paddingVertical: space.md, paddingHorizontal: space.lg },
  box: { paddingVertical: space.wide, paddingHorizontal: space.lg },
  list: { borderTopWidth: border.line, borderTopColor: color.line },
  comment: {
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    gap: space.md,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  words: { flex: 1, minWidth: 0, gap: space.xxs },
  name: { ...text.rowTitle, color: color.ink },
  time: { ...text.meta, color: color.sub },
  text: { ...text.longText, color: color.ink },
  older: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingVertical: space.wide },
});
