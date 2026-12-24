// No drawing: follows Projects
// M7-T20.4 (G-CHAT-C20): the automations of a chat. A tap shows what it did last, with Change and Pause.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  parseRuns,
  workflowPath,
  workflowRunsPath,
  type RoomAutomation,
  type WorkflowRun,
  type WorkflowSummary,
} from "../../../../../shared/communication/automation";
import { client } from "../../../client";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { FloatingButton } from "../../../ui/FloatingButton";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { StatusBox } from "../../../ui/StatusBox";
import { StatusWord } from "../../../ui/StatusWord";
import { color, space, text } from "../../../ui/theme";
import { deadlineLocalTime, formatWorkDate } from "../../../workDates";
import { isOffline, PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { RoomState } from "./RoomState";
import { failedMessage, useSend } from "./sending";
import { runLook, runReason, useAutomations, whenThen, whoSees } from "./useAutomations";
import { isReady, useRoom, type ReadyRoom } from "./useRoom";

export type ChatAutomationsScreenProps = { id: string };

const page = { page: "/chat/automations", title: "Automations", offlineTitle: "Automations need internet" };

export function ChatAutomationsScreen({ id }: ChatAutomationsScreenProps) {
  const room = useRoom(id);
  if (!isReady(room))
    return (
      <PageFrame {...page}>
        <RoomState room={room} />
      </PageFrame>
    );
  return <AutomationsPage key={`${room.root}:${room.me}`} room={room} />;
}

function AutomationsPage({ room }: { room: ReadyRoom }) {
  const { conversation, company } = room;
  const { state, room: automation, reload } = useAutomations(company, conversation.id);
  const [openId, setOpenId] = useState("");
  const frame = { ...page, subtitle: conversation.title };
  const openForm = (workflow?: string) =>
    router.push({
      pathname: "/chat/automation",
      params: { id: conversation.id, company, ...(workflow ? { workflow } : {}) },
    });

  if (state === "loading")
    return (
      <PageFrame {...frame}>
        <Loading label="Loading the automations" />
      </PageFrame>
    );
  if (state === "off")
    return (
      <PageFrame {...frame}>
        <ScreenState
          icon={icons.lock}
          title="Automations are off"
          detail="Your company does not use them, or you may not see them here. Ask an admin."
        />
      </PageFrame>
    );
  if (!automation)
    return (
      <PageFrame {...frame}>
        <ScreenState
          icon={icons.failed}
          title="We could not load the automations"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: () => void reload() }}
        />
      </PageFrame>
    );

  const mayMake = automation.canManage && !!automation.serviceAccounts.length;
  const open = automation.workflows.find(({ id }) => id === openId);
  return (
    <PageFrame
      {...frame}
      testID="chat-automations"
      onRefresh={() => void reload()}
      floating={
        mayMake ? (
          <FloatingButton
            main={{ label: "New automation", icon: icons.add, testID: "automation-new", onPress: () => openForm() }}
          />
        ) : undefined
      }
    >
      {automation.canManage && !mayMake ? (
        <View style={styles.part}>
          <Notice text="You cannot make automations here yet. An admin must first give this chat an account that does the work." />
        </View>
      ) : null}
      {automation.workflows.length ? (
        automation.workflows.map((one, index) => {
          const word = one.status === "active" ? "On" : "Off";
          return (
            <ListRow
              key={one.id}
              first={!index}
              title={one.name}
              second={`${word} · ${whenThen(one)}`}
              spokenLabel={`${one.name}, ${word}. ${whenThen(one)}`}
              lead={<StatusBox of={one.status === "active" ? "active" : "onHold"} />}
              onPress={() => setOpenId(one.id)}
            />
          );
        })
      ) : (
        <ScreenState
          icon={icons.repeat}
          title="No automations yet"
          detail="An automation does the same small work for you every time, for example it writes a message."
        />
      )}
      {open ? (
        <AutomationSheet
          key={open.id}
          room={room}
          automation={automation}
          one={open}
          onChange={() => {
            setOpenId("");
            openForm(open.id);
          }}
          onChanged={reload}
          onClose={() => setOpenId("")}
        />
      ) : null}
    </PageFrame>
  );
}

type AutomationSheetProps = {
  room: ReadyRoom;
  automation: RoomAutomation;
  one: WorkflowSummary;
  onChange: () => void;
  onChanged: () => Promise<boolean>;
  onClose: () => void;
};

function AutomationSheet({ room, automation, one, onChange, onChanged, onClose }: AutomationSheetProps) {
  const { conversation, company, timeZone } = room;
  const { strip } = useConnection();
  const say = useMessage();
  const { busy, send } = useSend();
  const [asking, setAsking] = useState(false);
  const [runs, setRuns] = useState<WorkflowRun[] | "failed" | null>(null); // null: not asked yet
  const active = one.status === "active";
  const root = `/companies/${company}`;

  async function loadRuns() {
    const answer = await send("runs", () => client.request<unknown>(root + workflowRunsPath(conversation.id, one.id)));
    if (answer) setRuns(answer.ok ? parseRuns(answer.value) : "failed");
  }
  async function turn() {
    const title = active ? "Not paused" : "Not started";
    if (isOffline(strip)) {
      say({ kind: "failed", title, detail: "You are offline. Try again when you have internet." });
      return;
    }
    const answer = await send("turn", () =>
      client.request(root + workflowPath(conversation.id, one.id), "PATCH", { status: active ? "paused" : "active" }),
    );
    if (!answer) return;
    setAsking(false);
    if (answer.ok) say({ kind: "done", title: active ? "Automation paused" : "Automation is on" });
    else say(failedMessage(answer.error, title));
    await onChanged();
  }

  return (
    <>
      <Sheet
        open={!asking}
        title={one.name}
        onClose={onClose}
        busy={busy === "turn"}
        actions={
          automation.canManage ? (
            <>
              <Button
                label={active ? "Pause" : "Start again"}
                icon={active ? icons.pause : icons.play}
                busy={busy === "turn"}
                busyLabel={active ? "Pausing…" : "Starting…"}
                onPress={() => {
                  if (active) void turn();
                  else setAsking(true);
                }}
              />
              {one.definition ? <Button label="Change" kind="primary" icon={icons.edit} onPress={onChange} /> : null}
            </>
          ) : undefined
        }
      >
        <View style={styles.part}>
          <Text style={styles.words}>{whenThen(one)}</Text>
          {one.pausedReason === "circuit_open" ? (
            <Notice kind="red" text="It was paused by itself because it ran too often. Look at it before you start it again." />
          ) : null}
          {automation.canSeeRuns && !runs ? (
            <Button
              label="Show last runs"
              icon={icons.history}
              busy={busy === "runs"}
              busyLabel="Loading…"
              style={styles.left}
              onPress={() => void loadRuns()}
            />
          ) : null}
          {runs === "failed" ? (
            <Notice
              kind="red"
              text="The last runs did not load."
              action={{ label: "Try again", onPress: () => void loadRuns() }}
            />
          ) : null}
        </View>
        {Array.isArray(runs) ? (
          <>
            <SectionTitle title="Last runs" tight />
            {runs.length ? (
              runs.map((run, index) => (
                <ListRow
                  key={run.id}
                  first={!index}
                  title={`${formatWorkDate(run.createdAt, timeZone)}, ${deadlineLocalTime(run.createdAt, timeZone)}`}
                  second={
                    <View style={styles.run}>
                      <StatusWord of={runLook(run)} withIcon />
                      {runReason(run) ? <Text style={styles.reason}>{runReason(run)}</Text> : null}
                    </View>
                  }
                />
              ))
            ) : (
              <Text style={styles.empty}>It did not run yet.</Text>
            )}
          </>
        ) : null}
      </Sheet>
      <ConfirmSheet
        open={asking}
        title="Start this automation again?"
        detail={whoSees(one.definition?.actions ?? one.actionTypes.map((type) => ({ type })), automation, conversation.title)}
        confirmLabel="Start again"
        confirmIcon={icons.play}
        busy={busy === "turn"}
        busyLabel="Starting…"
        onConfirm={() => void turn()}
        onClose={() => setAsking(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  part: { paddingVertical: space.md, paddingHorizontal: space.lg, gap: space.lg },
  left: { alignSelf: "flex-start" },
  words: { ...text.body, color: color.ink },
  run: { gap: space.xxs },
  reason: { ...text.meta, color: color.sub },
  empty: { ...text.meta, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.lg },
});
