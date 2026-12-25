// No drawing: follows Tasks
// M7-T19.4: the projects, tasks and expenses that belong to a chat, as a page over the conversation.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  MAX_ROOM_TABS,
  pinTabBody,
  roomTabPath,
  roomTabsPath,
  type RoomTab,
} from "../../../../../shared/communication/workLinks";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { Screen } from "../../../ui/Screen";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { StatusBox, statusLook } from "../../../ui/StatusBox";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { expenseStatusName } from "../../expenses/expenseWords";
import { notAvailableText } from "../../shell/accessRule";
import { NeedsInternet } from "../../shell/NeedsInternet";
import { isOffline } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { Conversation } from "../../shell/workspaceTypes";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";
import { dueWords, type ListTask } from "../../tasks/taskGroups";
import { TaskRow } from "../../tasks/TaskRow";
import { useBackKey } from "../viewer/useBackKey";
import { useChatWork, useRoomExpenses } from "./useChatWork";

export type ChatWorkScreenProps = {
  conversation: Conversation;
  name: string; // of the chat
  onMessage: (messageId: string) => void;
  onBack: () => void;
};

const nameOf = (tab: RoomTab) => tab.project?.name ?? tab.task?.title ?? "Work you cannot see";
const plainStatus = (status: string) => {
  const words = status.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export function ChatWorkScreen({ conversation, name, onMessage, onBack }: ChatWorkScreenProps) {
  const w = useWorkspace();
  const { company, work } = w;
  const { id } = conversation;
  const say = useMessage();
  const offline = isOffline(useConnection().strip);
  const { tabs, tabError, rows, error, loading, rowKey, canPin, change, reload } = useChatWork(w, id);
  const [sheet, setSheet] = useState<"change" | "project" | "task" | null>(null);
  const [removing, setRemoving] = useState<RoomTab | null>(null);
  const [busy, setBusy] = useState(false);
  const [now] = useState(() => new Date());
  useBackKey(onBack);

  const zone = work?.company.timezone || "Asia/Kolkata";
  const shown = tabs.filter(({ state }) => state === "available");
  const hidden = tabs.length - shown.length;
  const mayAdd =
    canPin && !conversation.archived && !conversation.postingBlocked && conversation.permissions?.post !== false;
  const removable = tabs.filter(({ canRemove }) => canRemove);
  const pinned = new Set(shown.map(({ targetId }) => targetId));
  const personOf = (userId?: string) => work?.people.find((one) => one.id === userId)?.name;
  const close = () => setSheet(null);

  const openTask = (task: string) =>
    router.push({ pathname: "/task/[id]", params: { id: task, company, conversationId: id } });
  async function send(done: string, path: string, method: string, body?: unknown) {
    if (busy) return;
    setBusy(true);
    const failure = await change(path, method, body);
    setBusy(false);
    setRemoving(null);
    if (failure) say({ kind: "failed", title: "Not changed", detail: failure });
    else say({ kind: "done", title: done });
  }
  const add = (kind: "project" | "task", target: string) =>
    void send(kind === "project" ? "Project added" : "Task added", roomTabsPath(id), "POST", pinTabBody(kind, target));

  const taskRow = (task: ListTask, first: boolean) => {
    const due = dueWords(task, zone, now);
    return (
      <TaskRow
        id={task.id}
        title={task.title}
        status={task.status}
        due={due.text}
        late={due.late}
        owner={personOf(task.ownerId)}
        first={first}
        onOpen={openTask}
      />
    );
  };

  const gone = tabError === notAvailableText || error === notAvailableText;
  const nothing = !tabs.length && !rows.length && !tabError && !error;
  return (
    <View accessibilityViewIsModal style={styles.over}>
      <Screen title="Tasks and projects" topBar={{ subtitle: name, onBack, backLabel: "Back" }} testID="chat-work">
        {gone ? (
          <ScreenState icon={icons.lock} title="Not available to you" detail={notAvailableText} />
        ) : loading ? (
          offline ? (
            <NeedsInternet title="Linked work needs internet" onRetry={reload} />
          ) : (
            <Loading label="Loading the work of this chat" />
          )
        ) : (
          <>
            {tabError || error ? (
              <View style={styles.notice}>
                <Notice
                  kind="red"
                  text={offline ? "No internet. The work of this chat did not load." : "The work of this chat did not load."}
                  action={{ label: "Try again", onPress: reload }}
                />
              </View>
            ) : null}
            <SectionTitle
              title="On top of this chat"
              end={
                mayAdd || removable.length ? (
                  <TextButton
                    label="Change"
                    spokenLabel="Change what is on top of this chat"
                    onPress={() => setSheet("change")}
                    testID="chat-work-change"
                  />
                ) : undefined
              }
            />
            {shown.map((tab, index) => (
              <View key={tab.id} testID="chat-work-tab">
                {tab.project ? (
                  <ListRow
                    first={index === 0}
                    title={tab.project.name}
                    lead={<IconBox icon={icons.projects} />}
                    second={["Project", tab.project.status && plainStatus(tab.project.status)].filter(Boolean).join(", ")}
                    onPress={() =>
                      router.push({ pathname: "/project/[id]", params: { id: tab.targetId ?? "", company } })
                    }
                  />
                ) : tab.task ? (
                  taskRow({ ...tab.task, ownerId: "", reviewerId: "", dueDate: tab.task.dueDate ?? "" }, index === 0)
                ) : null}
              </View>
            ))}
            {hidden ? (
              <Text testID="chat-work-hidden" style={styles.words}>
                {hidden === 1 ? "1 more is hidden from you." : `${hidden} more are hidden from you.`}
              </Text>
            ) : null}
            {!tabs.length && !tabError ? (
              <Text style={styles.words}>
                {mayAdd ? "Press Change to put a project or a task here for everyone." : "No project or task yet."}
              </Text>
            ) : null}

            <SectionTitle title="Tasks from messages" />
            {rows.map(({ task, sources }, index) => (
              <View key={task.id}>
                {taskRow(task, index === 0)}
                {sources.map(({ messageId, outOfDate }) => (
                  <View key={messageId} style={styles.source}>
                    {outOfDate ? <Text style={styles.quiet}>The message was changed later.</Text> : null}
                    <TextButton
                      label="Go to the message"
                      spokenLabel={`Go to the message of ${task.title}`}
                      icon={icons.message}
                      onPress={() => onMessage(messageId)}
                    />
                  </View>
                ))}
              </View>
            ))}
            {!rows.length && !error ? (
              <Text style={styles.words}>
                {nothing && conversation.permissions?.post !== false
                  ? "None yet. Long press a message, then Create a task."
                  : "None yet."}
              </Text>
            ) : null}
            {w.foreground && work && work.financeScope !== "none" ? (
              <Expenses key={rowKey} company={company} conversation={id} />
            ) : null}
          </>
        )}
      </Screen>

      <Sheet open={sheet === "change"} title="On top of this chat" onClose={close}>
        {mayAdd ? (
          <>
            <MenuRow icon={icons.projects} label="Add a project" onPress={() => setSheet("project")} testID="chat-work-add-project" />
            <MenuRow icon={icons.tasks} label="Add a task" onPress={() => setSheet("task")} testID="chat-work-add-task" />
          </>
        ) : canPin ? null : (
          <Text style={styles.words}>{`There is room for ${MAX_ROOM_TABS}. Remove one to add another.`}</Text>
        )}
        {removable.map((tab) => (
          <MenuRow
            key={tab.id}
            icon={icons.remove}
            label={`Remove ${nameOf(tab)}`}
            danger
            onPress={() => {
              close();
              setRemoving(tab);
            }}
          />
        ))}
      </Sheet>
      <TaskChoiceSheet
        open={sheet === "project"}
        title="Add a project"
        intro="Everybody in this chat who may open the project sees it here."
        search="Find a project"
        choices={(work?.projects ?? []).filter((one) => !pinned.has(one.id)).map((one) => ({ id: one.id, label: one.name }))}
        value={[]}
        onChange={([target]) => target && add("project", target)}
        onClose={close}
      />
      <TaskChoiceSheet
        open={sheet === "task"}
        title="Add a task"
        intro="Everybody in this chat who may open the task sees it here."
        search="Find a task"
        choices={(work?.tasks ?? [])
          .filter((one) => !pinned.has(one.id))
          .map((one) => ({ id: one.id, label: one.title, detail: one.code }))}
        value={[]}
        onChange={([target]) => target && add("task", target)}
        onClose={close}
      />
      <ConfirmSheet
        open={!!removing}
        title="Remove it from this chat?"
        detail={removing ? `${nameOf(removing)} itself stays. It only goes away from the top of this chat, for everyone.` : undefined}
        confirmLabel="Remove"
        confirmIcon={icons.remove}
        danger
        busy={busy}
        busyLabel="Removing…"
        onConfirm={() => {
          if (removing) void send("Removed from this chat", roomTabPath(id, removing.id), "DELETE");
        }}
        onClose={() => setRemoving(null)}
      />
    </View>
  );
}

function Expenses({ company, conversation }: { company: string; conversation: string }) {
  const { links, failed } = useRoomExpenses(company, conversation);
  return (
    <>
      <SectionTitle title="Expenses" />
      {!links ? <Loading label="Loading the expenses" /> : null}
      {failed ? <Text style={styles.words}>The expenses did not load. The app tries again by itself.</Text> : null}
      {links && !failed && !links.length ? <Text style={styles.words}>None that you can see.</Text> : null}
      {links?.map(({ id, title, status, amount }, index) => {
        const look = expenseStatusName(status);
        const word = look ? statusLook[look].label : plainStatus(status);
        return (
          <ListRow
            key={id}
            first={index === 0}
            title={title}
            lead={look ? <StatusBox of={look} /> : <IconBox icon={icons.expense} />}
            second={`${word}, ${amount}`}
            spokenLabel={`${title}, ${word}, ${amount}`}
            onPress={() => router.push({ pathname: "/expense/[id]", params: { id, company } })}
            testID="chat-work-expense"
          />
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  over: { ...StyleSheet.absoluteFill },
  notice: { padding: space.lg },
  words: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingVertical: space.md },
  quiet: { ...text.meta, color: color.sub },
  source: { paddingHorizontal: space.lg, paddingVertical: space.xs, alignItems: "flex-start", backgroundColor: color.card },
});
