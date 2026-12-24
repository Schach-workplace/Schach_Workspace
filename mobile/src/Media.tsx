import { confirmAction } from "./confirmAction";
import { StyleSheet } from "react-native";
import { Spinner, Image, Text, Box } from "./GluestackUI";
import { Button } from "./ButtonCompat";
import { Action, ui } from "./ConnectUI";
import { colors, metrics, space } from "./mobileTheme";
import { attachmentTransferLabel, type AttachmentTransfer } from "../../shared/communication/media";
import { downloadMedia, downloadPath } from "./features/chat/logic/mediaDownload";
import { useChatUpload } from "./features/chat/logic/useChatUpload";
import { useVoiceRecorder } from "./features/chat/logic/useVoiceRecorder";
import { copy as copyStyle } from "./copy";
import RecordingVideo from "./RecordingVideo";
export function AttachmentProgress({ transfer }: { transfer: AttachmentTransfer }) {
  const label = attachmentTransferLabel(transfer);
  return (
    <Box style={styles.transfer} accessibilityRole="progressbar" accessibilityLabel={label} accessibilityState={{ busy: true }}>
      <Spinner color={colors.accent} />
      <Box style={styles.transferCopy} accessibilityLiveRegion="polite">
        <Text style={ui.name}>{label}</Text>
        <Text numberOfLines={2} style={ui.subtitle}>{transfer.fileName}</Text>
      </Box>
    </Box>
  );
}
// The logic is in features/chat/logic (useChatUpload, useVoiceRecorder, mediaDownload); this is only the old view.
function Media({
  company,
  conversation,
  disabled,
  onSent,
  onTransfer,
}: {
  company: string;
  conversation: string;
  disabled: boolean;
  onSent: () => Promise<void>;
  onTransfer?: (value: AttachmentTransfer | null) => void;
}) {
  const upload = useChatUpload({ company, conversation, onSent, onTransfer });
  const { file, name, kind, busy, retry, picking, transfer, error, scanningUnavailable } = upload;
  const voice = useVoiceRecorder({
    previewUri: kind === "audio" && file ? file.uri : null,
    admit: upload.canScan,
    onRecorded: (note) => upload.keep(note, "Voice note.m4a", "audio/mp4"),
    onProblem: upload.setError,
  });
  const chooseDisabled = disabled || busy || retry || voice.recording || picking || !!file;
  return (
    <Box style={copyStyle.stack}>
      {!!scanningUnavailable && (
        <Text style={copyStyle.text} accessibilityRole="alert" accessibilityLiveRegion="polite">
          {scanningUnavailable}
        </Text>
      )}
      <Box style={styles.options}>
        <Box style={styles.row}>
          <Action title="Take photo" style={styles.choice}
            disabled={chooseDisabled}
            onPress={() => void upload.takePhoto()}
          />
          <Action title="Choose photo or video" style={styles.choice}
            disabled={chooseDisabled}
            onPress={() => void upload.chooseFromGallery()}
          />
        </Box>
        <Box style={styles.row}>
          <Action title="Choose file" style={styles.choice}
            disabled={chooseDisabled}
            onPress={() => void upload.chooseFile()}
          />
          <Action title={voice.recording ? "Stop voice note" : "Record voice note"} style={styles.choice}
            disabled={disabled || busy || retry || picking || !!file}
            onPress={() => void voice.toggle()}
          />
        </Box>
      </Box>
      {file && (
        <Box style={copyStyle.stack}>
          <Text style={copyStyle.text}>
            {name} · {file.size} bytes
          </Text>
          {kind === "image" && (
            <Image
              accessibilityLabel="Selected photo preview"
              source={{ uri: file.uri }}
              style={{ width: 200, height: 200 }}
            />
          )}
          {kind === "audio" && (
            <>
              <Button title="Play preview" onPress={voice.playPreview} />
              <Button title="Pause preview" onPress={voice.pausePreview} />
            </>
          )}
          {kind === "video" && (
            <RecordingVideo uri={file.uri} name={name} />
          )}
          <Button
            title={retry ? "Retry same media message" : "Send selected media"}
            disabled={disabled || busy}
            onPress={() => void upload.send()}
          />
          <Button
            title="Discard selected file"
            disabled={busy || retry}
            onPress={async () => {
              if (
                !(await confirmAction({
                  title: "Discard selected file?",
                  description:
                    "The file will be removed from this unsent message.",
                  confirmLabel: "Discard file",
                }))
              )
                return;
              voice.pausePreview();
              upload.discard();
            }}
          />
        </Box>
      )}
      {transfer && <AttachmentProgress transfer={transfer} />}
      {upload.canCancel && (
        <>
          {upload.waiting && (
            <Text style={copyStyle.text}>Waiting for the connection. The upload resumes automatically.</Text>
          )}
          {upload.percent !== undefined && (
            <Text style={copyStyle.text}>{upload.percent}% sent</Text>
          )}
          <Button title="Cancel upload" onPress={upload.cancel} />
        </>
      )}
      {!!error && <Text accessibilityRole="alert">{error}</Text>}
    </Box>
  );
}
const styles = StyleSheet.create({
  options: { gap: space.sm },
  row: { flexDirection: "row", gap: space.sm },
  choice: { flex: 1, minWidth: 0, paddingHorizontal: space.sm },
  transfer: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    padding: space.md,
    borderRadius: metrics.radius,
    backgroundColor: colors.surfaceMuted,
  },
  transferCopy: { flex: 1, minWidth: 0 },
});
export default Object.assign(Media, { download: downloadMedia, downloadPath });
