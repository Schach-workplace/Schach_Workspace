import { useMemo } from "react";
import { StyleSheet } from "react-native";
import { Box } from "./GluestackUI";
import { chatMediaPath, type MessageRecording } from "../../shared/communication/media";
import { client } from "./client";
import { Action } from "./ConnectUI";
import ChatVoiceNote from "./ChatVoiceNote";
import RecordingVideo from "./RecordingVideo";
import { space } from "./mobileTheme";

export default function ChatRecording({ company, conversation, recording, active, onPlay, onDownload }: {
  company: string;
  conversation: string;
  recording: MessageRecording;
  active: boolean;
  onPlay: () => void;
  onDownload: () => void;
}) {
  const token = client.token;
  const headers = useMemo(() => ({ Authorization: "Bearer " + token }), [token]);
  const uri = client.endpoint + "/api" + chatMediaPath(company, conversation, recording.id, "preview");
  if (recording.kind === "audio")
    return <ChatVoiceNote {...{ recording, uri, headers, token, active, onPlay, onDownload }} />;
  return (
    <Box style={styles.recording}>
      {!active ? (
        <Action
          title="Play video"
          accessibilityLabel={"Play " + recording.fileName}
          onPress={onPlay}
        />
      ) : (
        <RecordingVideo uri={uri} headers={headers} name={recording.fileName} autoPlay />
      )}
      <Action title="Download" quiet accessibilityLabel={"Download " + recording.fileName} onPress={onDownload} />
    </Box>
  );
}

const styles = StyleSheet.create({
  recording: { width: 264, maxWidth: "100%", marginTop: space.sm, alignItems: "stretch" },
});
