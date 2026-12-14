import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { chatMediaPath, type MessageRecording } from "../../shared/communication/media";
import { client } from "./client";
import { Action, ui } from "./ConnectUI";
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
  return (
    <View style={styles.recording}>
      {!active ? (
        <Action
          title={recording.kind === "audio" ? "Play audio" : "Play video"}
          accessibilityLabel={"Play " + recording.fileName}
          onPress={onPlay}
        />
      ) : recording.kind === "video" ? (
        <RecordingVideo uri={uri} headers={headers} name={recording.fileName} autoPlay />
      ) : (
        <ChatAudio uri={uri} headers={headers} name={recording.fileName} />
      )}
      <Action title="Download" quiet accessibilityLabel={"Download " + recording.fileName} onPress={onDownload} />
    </View>
  );
}

function playTime(value: number) {
  const seconds = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function ChatAudio({ uri, headers, name }: {
  uri: string;
  headers: Record<string, string>;
  name: string;
}) {
  const source = useMemo(() => ({ uri, headers }), [uri, headers]);
  const player = useAudioPlayer(source);
  const status = useAudioPlayerStatus(player);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).then(() => {
      if (mounted.current) player.play();
    }).catch(() => {
      if (mounted.current) setFailed(true);
    });
    return () => { mounted.current = false; };
  }, [player]);
  if (failed || ("error" in status && status.error))
    return <Text accessibilityRole="alert" style={ui.subtitle}>This audio could not play here.</Text>;
  return (
    <View style={ui.row}>
      <Action
        title={status.playing ? "Pause" : "Play"}
        accessibilityLabel={(status.playing ? "Pause " : "Play ") + name}
        onPress={() => {
          if (status.playing) {
            player.pause();
            return;
          }
          if (status.duration > 0 && status.currentTime >= status.duration - 0.05) {
            void player.seekTo(0).then(() => {
              if (mounted.current) player.play();
            }).catch(() => {
              if (mounted.current) setFailed(true);
            });
            return;
          }
          player.play();
        }}
      />
      <Text style={ui.subtitle}>
        {status.isLoaded ? `${playTime(status.currentTime)} / ${playTime(status.duration)}` : "Loading audio…"}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  recording: { width: 264, maxWidth: "100%", marginTop: space.sm, alignItems: "stretch" },
});
