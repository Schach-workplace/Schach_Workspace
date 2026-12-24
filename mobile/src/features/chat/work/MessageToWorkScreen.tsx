// No drawing: follows NewTask
// M7-T19.2: makes a task, a request or an expense out of a message, as a page over the conversation.
import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { Screen } from "../../../ui/Screen";
import { ScreenState } from "../../../ui/ScreenState";
import { allowedDepartments, canWriteExpense } from "../../expenses/expenseRules";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { Conversation, Message, WorkData } from "../../shell/workspaceTypes";
import { mayCreateTask } from "../../tasks/taskPeople";
import { useBackKey } from "../viewer/useBackKey";
import type { WorkKind } from "./usePublication";
import { WorkForm } from "./WorkForm";

export type MessageToWorkScreenProps = {
  conversation: Conversation;
  message: Message; // as it is now
  first?: WorkKind;
  onBack: () => void;
};

/** What this person may make. The server checks it again. */
function workKinds(work: WorkData): { value: WorkKind; label: string }[] {
  if (!mayCreateTask(work)) return [];
  const { me, financeScope, departments } = work;
  const expense = canWriteExpense({ role: me.role, financeScope }) && allowedDepartments(departments, me).length > 0;
  return [
    { value: "task", label: "Task" },
    { value: "request", label: "Request" },
    ...(expense ? [{ value: "expense" as const, label: "Expense" }] : []),
  ];
}

export function MessageToWorkScreen({ conversation, message, first = "task", onBack }: MessageToWorkScreenProps) {
  const { work } = useWorkspace();
  const [chosen, setChosen] = useState<WorkKind>(first);
  const kinds = work ? workKinds(work) : [];
  const kind = kinds.find(({ value }) => value === chosen)?.value ?? kinds[0]?.value;
  const blocked =
    conversation.archived || conversation.postingBlocked || conversation.permissions?.post === false;
  return (
    <View accessibilityViewIsModal style={styles.over}>
      {work && kind && !message.removed && !blocked ? (
        <WorkForm
          key={kind}
          kind={kind}
          conversation={conversation}
          message={message}
          work={work}
          choice={<ChoiceSwitch label="What do you want to make?" options={kinds} value={kind} onChange={setChosen} />}
          onBack={onBack}
        />
      ) : (
        <NoForm onBack={onBack}>
          {!work ? (
            <Loading label="Loading the form" />
          ) : message.removed ? (
            <ScreenState
              icon={icons.remove}
              title="This message was removed"
              detail="Nothing can be made from it any more."
            />
          ) : (
            <ScreenState
              icon={icons.lock}
              title="You cannot make work here"
              detail="Your role, or the rules of this chat, do not allow it. Ask a leader when something must be done."
            />
          )}
        </NoForm>
      )}
    </View>
  );
}

function NoForm({ children, onBack }: { children: ReactNode; onBack: () => void }) {
  useBackKey(onBack);
  return (
    <Screen title="From a message" topBar={{ onBack, backLabel: "Back to chat" }} testID="message-to-work">
      {children}
    </Screen>
  );
}

const styles = StyleSheet.create({ over: { ...StyleSheet.absoluteFill } });
