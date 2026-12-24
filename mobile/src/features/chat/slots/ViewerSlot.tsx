import { StyleSheet, View } from "react-native";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { Message } from "../../shell/workspaceTypes";
import { FileScreen } from "../viewer/FileScreen";
import { openedFile } from "../viewer/openedFile";
import { PhotoScreen } from "../viewer/PhotoScreen";
import { chatKey, useSaveResult } from "../viewer/saveResult";

export type ViewerSlotProps = {
  company: string;
  conversation: string;
  shown: { message: Message; mediaId: string } | null;
  onClose: () => void;
  names?: Record<string, string>; // of the people in this chat
  onReply?: (message: Message) => void; // left out without the right to write
  onForward?: (message: Message) => void; // left out when this chat does not allow it
};

// M7-T09: a photo, a video or a file of a message, as a page over the conversation
export function ViewerSlot({ company, conversation, shown, onClose, names, onReply, onForward }: ViewerSlotProps) {
  const w = useWorkspace();
  useSaveResult(chatKey(company, conversation));
  if (!shown) return null;
  const { message, mediaId } = shown;
  const sender = message.senderId;
  const name =
    sender === w.session?.user.id
      ? "You"
      : (message.external?.name ??
        names?.[sender] ??
        w.work?.people.find(({ id }) => id === sender)?.name ??
        "Company member");
  const leaveFor = (act: ((message: Message) => void) | undefined) =>
    act && !message.removed
      ? () => {
          onClose();
          act(message);
        }
      : undefined;
  const page = {
    company,
    conversation,
    message,
    mediaId,
    onBack: onClose,
    onReply: leaveFor(onReply),
    onForward: leaveFor(onForward),
  };
  return (
    <View key={`${message.id} ${mediaId}`} accessibilityViewIsModal style={styles.over}>
      {openedFile(message, mediaId).kind === "file" ? <FileScreen {...page} /> : <PhotoScreen {...page} name={name} />}
    </View>
  );
}

const styles = StyleSheet.create({ over: { ...StyleSheet.absoluteFill } });
