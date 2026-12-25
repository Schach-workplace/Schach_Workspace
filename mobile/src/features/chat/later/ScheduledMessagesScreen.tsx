// No drawing: follows Tasks
import { StyleSheet, View } from "react-native";
import { conversationDisplayName } from "../../../../../shared/communication/identity";
import { scheduledOverview, scheduledRoomLabel, type ScheduledMessage } from "../../../../../shared/communication/scheduling";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { Notice } from "../../../ui/Notice";
import { Screen } from "../../../ui/Screen";
import { ScreenState } from "../../../ui/ScreenState";
import { space } from "../../../ui/theme";
import { LeaveForm } from "../../shell/LeaveForm";
import { NeedsInternet } from "../../shell/NeedsInternet";
import { isOffline } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useBackKey } from "../viewer/useBackKey";
import { ScheduledCards } from "./ScheduledCards";
import { useScheduledMessages } from "./useSchedule";

export type ScheduledMessagesScreenProps = { onBack: () => void; onOpenChat: (conversationId: string) => void };

// M7-T18.2: the messages for later of every chat, the failed ones first. Only this person sees them
export function ScheduledMessagesScreen({ onBack, onOpenChat }: ScheduledMessagesScreenProps) {
  const w = useWorkspace();
  const { strip } = useConnection();
  const { key, rows, reload, ready, error } = useScheduledMessages(w.company, w.session?.user.id ?? "", true);
  useBackKey(onBack);
  const shown = scheduledOverview(rows);
  const people = w.work?.people ?? [];
  const roomOf = (row: ScheduledMessage) => w.conversations.find(({ id }) => id === row.conversationId);
  const again = () => void reload().catch(() => undefined); // the next reading comes by itself

  return (
    <Screen
      title="Messages for later"
      topBar={{ onBack }}
      offlineAware={strip ? { ...strip, savedAt: null } : false}
      testID="scheduled-messages"
    >
      <LeaveForm />
      {shown.length ? (
        <>
          {error && !isOffline(strip) ? (
            <View style={styles.notice}>
              <Notice kind="red" text={error} action={{ label: "Try again", onPress: again }} />
            </View>
          ) : null}
          <ScheduledCards
            company={w.company}
            storeKey={key}
            rows={shown}
            canEdit={(row) => {
              const room = roomOf(row);
              return (
                !!room &&
                row.roomAccessible !== false &&
                !room.archived &&
                !room.postingBlocked &&
                room.permissions?.post !== false &&
                w.work?.me.role !== "viewer"
              );
            }}
            chatName={(row) => {
              const room = roomOf(row);
              return scheduledRoomLabel(row, room && conversationDisplayName(room, people));
            }}
            onOpenChat={onOpenChat}
          />
        </>
      ) : ready ? (
        <ScreenState
          icon={icons.sendLater}
          title="No message waits"
          detail="Write a message in a chat, open the clip and choose Schedule. It then stands here until it is sent."
          action={{ label: "Back to chats", onPress: onBack }}
        />
      ) : isOffline(strip) ? (
        <NeedsInternet title="These messages need internet" onRetry={again} />
      ) : error ? (
        <ScreenState
          icon={icons.failed}
          title="The messages did not open"
          detail={error}
          action={{ label: "Try again", icon: icons.retry, onPress: again }}
        />
      ) : (
        <Loading label="Reading your messages" />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({ notice: { paddingHorizontal: space.lg, paddingTop: space.lg } });
