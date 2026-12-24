import { router } from "expo-router";
import { StyleSheet, View } from "react-native";
import { conversationDisplayName } from "../../../../../shared/communication/identity";
import type { CallKind } from "../../../../../shared/communication/meetings";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { Conversation } from "../../shell/workspaceTypes";
import { ChatDetailsScreen } from "../ChatDetailsScreen";
import { usePeerPresence } from "../details/usePeerPresence";
import { useBackKey } from "../viewer/useBackKey";

export type DetailsSlotProps = {
  open: boolean;
  conversation: Conversation;
  onChanged: () => Promise<void>; // name, people or rules changed: read the chat again
  onClose: () => void;
  onCall?: (kind: CallKind) => void; // left out without the right to call
  onMessage: (messageId: string) => void; // goes to a message of this chat
};

// M7-T13: the details of a chat, as a page over the conversation
export function DetailsSlot({ open, ...props }: DetailsSlotProps) {
  return open ? <Details {...props} /> : null;
}

function Details({ conversation, onChanged, onClose, onCall, onMessage }: Omit<DetailsSlotProps, "open">) {
  const w = useWorkspace();
  useBackKey(onClose);
  const presence = usePeerPresence(w.company, conversation.kind === "dm" ? conversation.peerId : undefined);
  const search = () =>
    router.replace({ pathname: "/(tabs)/chats", params: { company: w.company, room: conversation.id } });
  return (
    <View accessibilityViewIsModal style={styles.over}>
      <ChatDetailsScreen
        conversation={conversation}
        name={conversationDisplayName(conversation, w.work?.people ?? [])}
        presence={presence}
        onChanged={onChanged}
        onBack={onClose}
        onLeft={() => router.replace("/(tabs)/chats")}
        onCall={
          onCall &&
          ((kind) => {
            onClose();
            onCall(kind);
          })
        }
        onSearch={search}
        onMessage={(messageId) => {
          onClose();
          onMessage(messageId);
        }}
        onChat={(id) => {
          w.select(id);
          router.replace({ pathname: "/chat/[id]", params: { id, company: w.company } });
        }}
        onLastSeen={() => router.push("/last-seen")}
      />
    </View>
  );
}

const styles = StyleSheet.create({ over: { ...StyleSheet.absoluteFill } });
