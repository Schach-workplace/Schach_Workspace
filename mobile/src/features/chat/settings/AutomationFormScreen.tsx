// No drawing: follows NewTask
// M7-T20.4 (G-CHAT-C20): makes or changes an automation: a name, when it starts, and up to 5 things that happen then.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  draftFromDefinition,
  MAX_WORKFLOW_ACTIONS,
  workflowBody,
  workflowsPath,
  workflowVersionsPath,
  type ActionType,
  type RoomAutomation,
  type TriggerType,
  type WorkflowAction,
  type WorkflowDraft,
  type WorkflowSummary,
} from "../../../../../shared/communication/automation";
import { client } from "../../../client";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { Field, FieldFrame } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { PersonPicker } from "../../../ui/PersonPicker";
import { SelectField } from "../../../ui/SelectField";
import { ScreenState } from "../../../ui/ScreenState";
import { TextButton } from "../../../ui/TextButton";
import { space } from "../../../ui/theme";
import { useLeaveQuestion } from "../../milestones/useLeaveQuestion";
import { phoneOffline } from "../../shell/connection";
import { PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import type { Person } from "../../shell/workspaceTypes";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";
import { NoRight, RoomState } from "./RoomState";
import { failedMessage, isConflict, useSend } from "./sending";
import { ACTIONS, automationProblem, TRIGGERS, useAutomations, whoSees } from "./useAutomations";
import { isReady, useRoom, type ReadyRoom } from "./useRoom";

export type AutomationFormScreenProps = { id: string; workflow?: string }; // without it: a new automation

const pageFor = (workflow: string | undefined) => ({
  page: "/chat/automation",
  title: workflow ? "Change automation" : "New automation",
  offlineTitle: "An automation needs internet",
});

export function AutomationFormScreen({ id, workflow }: AutomationFormScreenProps) {
  const room = useRoom(id);
  const { state, room: automation, reload } = useAutomations(room.company, id);
  const [round, setRound] = useState(0);
  const [changed, setChanged] = useState(false); // by somebody else, while this page was open
  const page = pageFor(workflow);
  if (!isReady(room))
    return (
      <PageFrame {...page}>
        <RoomState room={room} />
      </PageFrame>
    );
  if (state === "loading")
    return (
      <PageFrame {...page}>
        <Loading label="Loading the automation" />
      </PageFrame>
    );
  if (state === "failed")
    return (
      <PageFrame {...page}>
        <ScreenState
          icon={icons.failed}
          title="We could not load the automation"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: () => void reload() }}
        />
      </PageFrame>
    );
  const one = automation?.workflows.find((row) => row.id === workflow);
  if (!automation?.canManage || !automation.serviceAccounts.length || (workflow && !one?.definition))
    return (
      <PageFrame {...page}>
        <NoRight detail="Only the owner and the moderators of this chat change its automations. The chat also needs an account that does the work." />
      </PageFrame>
    );
  return (
    <FormPage
      key={[room.root, room.me, round].join(":")}
      room={room}
      automation={automation}
      one={one}
      changedByOthers={changed}
      onConflict={async () => {
        if (!(await reload())) return false;
        setChanged(true);
        setRound((old) => old + 1);
        return true;
      }}
    />
  );
}

const newAction = (type: ActionType | undefined): WorkflowAction => ({ type: type ?? "message.post" });

function firstDraft(automation: RoomAutomation, one: WorkflowSummary | undefined): WorkflowDraft {
  if (one?.definition) return draftFromDefinition(one.definition);
  const [account] = automation.serviceAccounts;
  return {
    name: "",
    serviceAccountId: account.id,
    trigger: "message.posted",
    keyword: "",
    actions: [newAction(account.actions[0])],
  };
}

type FormPageProps = {
  room: ReadyRoom;
  automation: RoomAutomation;
  one?: WorkflowSummary;
  changedByOthers: boolean;
  onConflict: () => Promise<boolean>; // false: the new state did not come
};

function FormPage({ room, automation, one, changedByOthers, onConflict }: FormPageProps) {
  const { conversation, company, people } = room;
  const { strip } = useConnection();
  const say = useMessage();
  const { busy, send } = useSend();
  // Read once: coming back to the page must not take away what was typed
  const [version] = useState(one?.currentVersion);
  const [clean] = useState(() => firstDraft(automation, one));
  const [draft, setDraft] = useState(clean);
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState(false);
  const [choosing, setChoosing] = useState<"trigger" | "account" | null>(null);
  const { freePage, question } = useLeaveQuestion(JSON.stringify(draft) !== JSON.stringify(clean), () => undefined);

  const account = automation.serviceAccounts.find(({ id }) => id === draft.serviceAccountId);
  const allowed = account?.actions ?? [];
  const owners = people.filter(({ active }) => active);
  const problem = automationProblem(draft, automation, owners);
  const set = (values: Partial<WorkflowDraft>) => {
    if (!busy) setDraft((old) => ({ ...old, ...values }));
  };
  const setAction = (index: number, action: WorkflowAction) =>
    set({ actions: draft.actions.map((old, at) => (at === index ? action : old)) });

  function ask() {
    if (problem) {
      setTried(true);
      say({ kind: "missing", title: problem.note, detail: problem.text });
    } else if (phoneOffline(strip))
      say({ kind: "failed", title: "Not saved yet", detail: "You are offline. Try again when you have internet." });
    else setAsking(true);
  }
  async function save() {
    const path = one ? workflowVersionsPath(conversation.id, one.id) : workflowsPath(conversation.id);
    const answer = await send("save", () =>
      client.request(`/companies/${company}${path}`, "POST", workflowBody(draft, version)),
    );
    if (!answer) return;
    setAsking(false);
    if (!answer.ok) {
      if (isConflict(answer.error) && (await onConflict())) return;
      say(failedMessage(answer.error, "Not saved yet"));
      return;
    }
    say({ kind: "done", title: "Automation saved", detail: draft.name.trim() });
    freePage();
    if (router.canGoBack()) router.back();
    else router.dismissTo({ pathname: "/chat/automations", params: { id: conversation.id, company } });
  }

  return (
    <PageFrame
      {...pageFor(one?.id)}
      subtitle={conversation.title}
      testID="automation-form"
      strip={
        <ActionStrip note={problem?.note ?? "Ready to save"} noteIcon={icons.record}>
          <Button
            label="Save"
            kind="primary"
            icon={icons.check}
            busy={!!busy}
            busyLabel="Saving…"
            spokenLabel="Save automation"
            testID="automation-save"
            onPress={ask}
          />
        </ActionStrip>
      }
    >
      <View style={styles.all}>
        {changedByOthers ? (
          <Notice
            kind="red"
            text="Someone changed this automation at the same time. This is the new state. Make your change again, then save."
          />
        ) : null}
        <Field
          label="Name"
          required
          maxLength={120}
          value={draft.name}
          onChangeText={(name) => set({ name })}
          error={tried && !draft.name.trim() ? "Give the automation a name." : undefined}
          testID="automation-name"
        />
        <SelectField
          label="When this happens"
          required
          icon={icons.repeat}
          value={TRIGGERS[draft.trigger]}
          onPress={() => setChoosing("trigger")}
        />
        {draft.trigger === "message.posted" ? (
          <Field
            label="Only with this word"
            help="Leave it empty, then it starts with every message."
            value={draft.keyword}
            onChangeText={(keyword) => set({ keyword })}
          />
        ) : null}
        <SelectField
          label="Account that does the work"
          required
          icon={icons.account}
          value={account?.name}
          onPress={() => setChoosing("account")}
          error={tried && !account ? "Choose the account that does the work." : undefined}
        />
        {draft.actions.map((action, index) => (
          <ActionCard
            key={index}
            number={index + 1}
            action={action}
            allowed={allowed}
            endpoints={automation.endpoints}
            owners={owners}
            error={tried && problem?.action === index ? problem.text : undefined}
            onChange={(next) => setAction(index, next)}
            onRemove={
              draft.actions.length > 1
                ? () => set({ actions: draft.actions.filter((_, at) => at !== index) })
                : undefined
            }
          />
        ))}
        {draft.actions.length < MAX_WORKFLOW_ACTIONS ? (
          <Button
            label="Add an action"
            icon={icons.add}
            style={styles.left}
            onPress={() => set({ actions: [...draft.actions, newAction(allowed[0])] })}
          />
        ) : null}
      </View>
      <TaskChoiceSheet
        open={choosing === "trigger"}
        title="When this happens"
        choices={(Object.keys(TRIGGERS) as TriggerType[]).map((id) => ({ id, label: TRIGGERS[id] }))}
        value={[draft.trigger]}
        onChange={([trigger]) => set({ trigger: trigger as TriggerType, keyword: "" })}
        onClose={() => setChoosing(null)}
      />
      <TaskChoiceSheet
        open={choosing === "account"}
        title="Account that does the work"
        search="Find an account"
        choices={automation.serviceAccounts.map(({ id, name }) => ({ id, label: name }))}
        value={[draft.serviceAccountId]}
        onChange={([serviceAccountId = ""]) => set({ serviceAccountId })}
        onClose={() => setChoosing(null)}
      />
      <ConfirmSheet
        open={asking}
        title={one ? "Save this automation?" : "Start this automation?"}
        detail={whoSees(draft.actions, automation, conversation.title)}
        confirmLabel={one ? "Save automation" : "Start automation"}
        confirmIcon={icons.check}
        busy={busy === "save"}
        busyLabel="Saving…"
        onConfirm={() => void save()}
        onClose={() => setAsking(false)}
      />
      {question}
    </PageFrame>
  );
}

const PRIORITIES = [
  { value: "critical", label: "Critical" },
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
];

type ActionCardProps = {
  number: number;
  action: WorkflowAction;
  allowed: readonly ActionType[]; // what the account may do
  endpoints: RoomAutomation["endpoints"];
  owners: readonly Person[];
  error?: string;
  onChange: (action: WorkflowAction) => void;
  onRemove?: () => void;
};

function ActionCard({ number, action, allowed, endpoints, owners, error, onChange, onRemove }: ActionCardProps) {
  const [choosing, setChoosing] = useState<"action" | "app" | null>(null);
  const endpoint = endpoints.find(({ id }) => id === action.endpointId);
  const wrongAction = !allowed.includes(action.type);
  return (
    <Card>
      <View style={styles.fields}>
        <SelectField
          label={number === 1 ? "Then do this" : `And then do this (${number})`}
          required
          value={ACTIONS[action.type]}
          error={wrongAction ? error : undefined}
          onPress={() => setChoosing("action")}
        />
        {action.type === "message.post" ? (
          <Field
            label="Message"
            required
            multiline
            value={action.body ?? ""}
            onChangeText={(body) => onChange({ ...action, body })}
            error={wrongAction ? undefined : error}
            testID={`automation-message-${number}`}
          />
        ) : null}
        {action.type === "webhook.call" ? (
          <SelectField
            label="App"
            required
            value={endpoint ? `${endpoint.name}, ${endpoint.host}` : undefined}
            error={wrongAction ? undefined : error}
            onPress={() => setChoosing("app")}
          />
        ) : null}
        {action.type === "task.create" ? (
          <>
            <Field
              label="Task title"
              required
              value={action.title ?? ""}
              onChangeText={(title) => onChange({ ...action, title })}
              error={!wrongAction && !action.title?.trim() ? error : undefined}
            />
            <PersonPicker
              label="Task owner"
              required
              icon={icons.person}
              people={owners.map(({ id, name, title }) => ({ id, name, detail: title || undefined }))}
              value={action.ownerId ? [action.ownerId] : []}
              onChange={([ownerId = ""]) => onChange({ ...action, ownerId })}
              error={!wrongAction && action.title?.trim() ? error : undefined}
            />
            <FieldFrame label="Priority" loose>
              <ChoiceSwitch
                label="Priority"
                options={PRIORITIES}
                value={action.priority ?? "medium"}
                onChange={(priority) => onChange({ ...action, priority })}
              />
            </FieldFrame>
          </>
        ) : null}
        {onRemove ? (
          <TextButton label="Remove this action" icon={icons.remove} style={styles.left} onPress={onRemove} />
        ) : null}
      </View>
      <TaskChoiceSheet
        open={choosing === "action"}
        title="Then do this"
        choices={allowed.map((id) => ({ id, label: ACTIONS[id] }))}
        value={[action.type]}
        onChange={([type]) => {
          if (type !== action.type) onChange({ type: type as ActionType });
        }}
        onClose={() => setChoosing(null)}
      />
      <TaskChoiceSheet
        open={choosing === "app"}
        title="App"
        search="Find an app"
        choices={endpoints.map(({ id, name, host }) => ({ id, label: name, detail: host }))}
        value={action.endpointId ? [action.endpointId] : []}
        onChange={([endpointId = ""]) => onChange({ ...action, endpointId })}
        onClose={() => setChoosing(null)}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  all: { paddingTop: space.lg, paddingHorizontal: space.lg, paddingBottom: space.xxl, gap: space.fields },
  fields: { gap: space.fields },
  left: { alignSelf: "flex-start" },
});
