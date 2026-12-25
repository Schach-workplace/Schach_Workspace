// No drawing: follows Approvals
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { FloatingButton } from "../../../ui/FloatingButton";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { Notice } from "../../../ui/Notice";
import { Screen } from "../../../ui/Screen";
import { ScreenState } from "../../../ui/ScreenState";
import { space } from "../../../ui/theme";
import { LocalHelp } from "../../ai/localhelp/LocalHelp";
import { useOfferedKinds } from "../../ai/localhelp/useOfferedKinds";
import { LeaveForm } from "../../shell/LeaveForm";
import { NeedsInternet } from "../../shell/NeedsInternet";
import { isOffline } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useBackKey } from "../viewer/useBackKey";
import { RequestCards } from "./RequestCards";
import { isClosed } from "./requests";
import { useChatRequests } from "./useChatRequests";

export type ChatRequestsScreenProps = {
  conversation: string;
  names: Record<string, string>;
  mayWrite: boolean;
  recordId?: string; // only this one, from a link or an alert
  onNew?: () => void; // left out without the right to write
  onShowMessage: (messageId: string) => void;
  onBack: () => void;
};

const SHOWN = [
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
] as const;

// M7-T18.4: every poll, question, event and decision of the chat that this person wrote or was asked
export function ChatRequestsScreen(props: ChatRequestsScreenProps) {
  const { conversation, names, mayWrite, recordId, onNew, onShowMessage, onBack } = props;
  const w = useWorkspace();
  const { strip } = useConnection();
  useBackKey(onBack);
  const [shown, setShown] = useState<"open" | "closed">("open");
  const [asking, setAsking] = useState(false);
  const { kinds = [] } = useOfferedKinds();
  const [refused, setRefused] = useState(0); // how often the rights were gone: nothing typed stays then
  const requests = useChatRequests({
    place: {
      company: w.company,
      conversation,
      userId: w.session?.user.id,
      foreground: w.foreground,
      basis: [w.policyEpoch, w.work?.readBasis].join(":"),
    },
    recordId,
    onRefused: () => setRefused((count) => count + 1),
  });
  const { records, ready, error, reload } = requests;
  // Something happened in the company, perhaps a new answer: read again, and leave the list on the screen
  const news = `${w.recordEpoch}:${w.attentionEpoch}`;
  const read = useRef(news);
  const readNews = useEffectEvent(() => {
    if (read.current === news) return;
    read.current = news;
    void reload();
  });
  useEffect(() => {
    void Promise.resolve().then(() => readNews());
  }, [news]);
  const now = new Date().getTime();
  const items = recordId ? records : records.filter((item) => isClosed(item, now) === (shown === "closed"));

  return (
    <Screen
      title="Polls and decisions"
      topBar={{
        onBack,
        actions: records.length && kinds.length
          ? [{ icon: icons.askAi, label: "Ask AI about them", onPress: () => setAsking(true), testID: "requests-ai" }]
          : [],
      }}
      offlineAware={strip ? { ...strip, savedAt: null } : false}
      onRefresh={() => void reload()}
      floating={
        onNew && !recordId ? (
          <FloatingButton
            main={{ label: "New", spokenLabel: "New poll or question", icon: icons.add, onPress: onNew, testID: "requests-new" }}
          />
        ) : undefined
      }
      contentStyle={styles.page}
      testID="chat-requests"
    >
      <LeaveForm />
      {recordId ? null : (
        <ChoiceSwitch label="Which ones" options={SHOWN} value={shown} onChange={setShown} />
      )}
      {error && items.length ? <Notice kind="red" text={error} /> : null}
      {/* Always there: an open form keeps its words while the list is read again */}
      <RequestCards
        key={refused}
        requests={requests}
        items={items}
        me={w.session?.user.id ?? ""}
        names={names}
        mayAnswer={mayWrite}
        onShowMessage={onShowMessage}
      />
      {items.length ? null : ready ? (
        <ScreenState
          icon={shown === "closed" ? icons.done : icons.question}
          title={shown === "closed" ? "Nothing is closed yet" : "Nothing is open"}
          detail={
            shown === "closed"
              ? "Polls after their last day and made decisions stand here."
              : "Polls, questions, events and decisions that you sent or have to answer stand here."
          }
        />
      ) : error && isOffline(strip) ? (
        <NeedsInternet title="Polls and decisions need internet" onRetry={() => void reload()} />
      ) : error ? (
        <ScreenState
          icon={icons.failed}
          title="Polls and decisions did not open"
          detail={error}
          action={{ label: "Try again", icon: icons.retry, onPress: () => void reload() }}
        />
      ) : (
        <View style={styles.wait}>
          <Loading label="Reading polls and decisions" />
        </View>
      )}
      {asking && records.length ? (
        <LocalHelp
          onClose={() => setAsking(false)}
          choices={records.flatMap((item) =>
            ["content", "content_responses"].map((selectedFieldSet) => ({
              label: item.title + (selectedFieldSet === "content_responses" ? " and its answers" : ""),
              source: {
                kind: "record",
                id: item.id,
                parentId: item.anchorMessageId,
                conversationId: conversation,
                expectedRevision: item.revision,
                selectedFieldSet,
              },
            })),
          )}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { gap: space.md, padding: space.lg },
  wait: { flex: 1 },
});
