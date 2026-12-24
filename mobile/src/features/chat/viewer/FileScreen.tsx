import { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { formatFileSize } from "../../../../../shared/communication/channelFiles";
import { chatMediaPath } from "../../../../../shared/communication/media";
import { Button } from "../../../ui/Button";
import { IconBox } from "../../../ui/IconBox";
import { Screen } from "../../../ui/Screen";
import { ScreenState } from "../../../ui/ScreenState";
import { color, size, space, text } from "../../../ui/theme";
import type { Message } from "../../shell/workspaceTypes";
import { FILE_STATE, fileKind } from "../parts/FileBubble";
import { openedFile } from "./openedFile";
import { chatKey } from "./saveResult";
import { useBackKey } from "./useBackKey";
import { useFileActions } from "./useFileActions";
import { ViewerBar } from "./ViewerBar";

export type FileScreenProps = {
  company: string;
  conversation: string;
  message: Message;
  mediaId: string;
  onBack: () => void;
  onReply?: () => void; // left out without the right to write
  onForward?: () => void; // left out when this chat does not allow it
};

// M7-T09.2: what the app knows about a file. The words in it are shown by the viewer of the phone, never made up here
export function FileScreen({ company, conversation, message, mediaId, onBack, onReply, onForward }: FileScreenProps) {
  useBackKey(onBack);
  const [lost, setLost] = useState(false); // the server said so while the page was open
  const actions = useFileActions(chatKey(company, conversation), () => setLost(true));
  const file = openedFile(message, mediaId);
  const kind = fileKind(file.name);
  const facts = [kind.word, file.bytes !== undefined && formatFileSize(file.bytes)].filter(Boolean).join(", ");
  const gone = file.gone || lost;
  const onPhone = { path: chatMediaPath(company, conversation, mediaId, "download"), name: file.name };
  const save = gone ? undefined : () => void actions.save(onPhone);
  return (
    <Screen
      title={file.name}
      topBar={{ subtitle: facts, onBack, backLabel: "Back to chat" }}
      contentStyle={gone ? undefined : styles.page}
      strip={
        onReply || onForward || save ? (
          <ViewerBar onReply={onReply} onForward={onForward} onSave={save} saving={actions.saving} />
        ) : undefined
      }
      testID="chat-file"
    >
      {gone ? (
        <ScreenState
          icon={FILE_STATE.gone.icon}
          title={FILE_STATE.gone.words}
          detail="Ask the sender to share it again."
        />
      ) : (
        <>
          <IconBox icon={kind.icon} box={size.stateCircle} />
          <Text style={styles.name}>{file.name}</Text>
          <Text style={styles.facts}>{facts}</Text>
          <Button
            kind="primary"
            label="Open"
            spokenLabel={`Open ${file.name}`}
            busy={actions.opening}
            busyLabel="Opening…"
            onPress={() => void actions.open(onPhone)}
            style={styles.open}
            testID="chat-file-open"
          />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { alignItems: "center", justifyContent: "center", gap: space.near, padding: space.xxl },
  name: { ...text.sheetTitle, color: color.ink, textAlign: "center", marginTop: space.md },
  facts: { ...text.longText, color: color.sub, textAlign: "center" },
  open: { alignSelf: "center", marginTop: space.md },
});
