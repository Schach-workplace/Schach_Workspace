import { captureImage, captureOwner, chatCaptureScope, chooseCapture, chooseChatGallery } from "./capture";
import { CALL_AUDIO_PLAY, CALL_AUDIO_RECORD, callHoldsAudio, stopForCall } from "./callAudio";
import { confirmAction } from "./confirmAction";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { StyleSheet } from "react-native";
import { Spinner, Image, Text, Box } from "./GluestackUI";
import { Button } from "./ButtonCompat";
import { Action, ui } from "./ConnectUI";
import { colors, metrics, space } from "./mobileTheme";
import { attachmentKind, attachmentTransferLabel, type AttachmentTransfer } from "../../shared/communication/media";
import { featureUnavailableMessage } from "../../shared/communication/readiness";
import { useCommunicationReadiness } from "./communicationReadiness";
import { File, Paths } from "expo-file-system";
import * as Crypto from "expo-crypto";
import * as Sharing from "expo-sharing";
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioPlayer,
} from "expo-audio";
import { client } from "./client";
import { listenForUploadResume, nativeFileSource, nativeSha256, nativeUploadTransport } from "./mediaUploads";
import { mediaUploads, UploadCancelledError } from "../../shared/communication/resumableUpload";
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
async function download(company: string, conversation: string, id: string) {
  return downloadPath(
    `/companies/${company}/conversations/${conversation}/media/${id}/download`,
    id,
  );
}
async function downloadPath(path: string, id: string) {
  const generation = client.generation;
  const target = new File(Paths.cache, id);
  try {
    const file = await File.downloadFileAsync(
      client.endpoint + "/api" + path,
      target,
      {
        headers: { Authorization: "Bearer " + client.token },
        idempotent: true,
      },
    );
    if (generation !== client.generation)
      throw new Error("Company access changed.");
    if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri);
    else throw new Error("This device cannot open the file.");
  } finally {
    if (target.exists) target.delete();
  }
}
interface Pending {
  file: File;
  name: string;
  clientMessageId: string;
  reservation?: string;
  uploaded: boolean;
  clean: boolean;
}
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
  const scope = chatCaptureScope(company, conversation);
  const owner = captureOwner(scope);
  const selected = useSyncExternalStore(
    owner.subscribe,
    () => owner.state,
  ).file;
  const file = selected ? new File(selected.uri) : null;
  const name = selected?.name ?? "";
  const kind = attachmentKind(name, selected?.mime);
  const setFile = (
    file: File | null,
    name = "Attachment",
    mime = "application/octet-stream",
  ) => {
    if (file)
      owner.select({
        uri: file.uri,
        name,
        mime,
        size: file.size,
        delete: () => {
          if (file.exists) file.delete();
        },
      });
    else owner.clear();
  };
  // Without a reachable scanner every upload stays quarantined, so explain it
  // before the person picks, records or uploads anything. Controls stay
  // pressable: each press re-reads readiness before staying blocked.
  const { readiness, admit } = useCommunicationReadiness(company);
  const scanningUnavailable = featureUnavailableMessage(readiness, "mediaScanning");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [transfer, setTransfer] = useState<AttachmentTransfer | null>(null);
  const [recording, setRecording] = useState(false);
  const [picking, setPicking] = useState(false);
  const [retry, setRetry] = useState(!!owner.intent);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const player = useAudioPlayer(kind === "audio" && file ? file.uri : null);
  const alive = useRef(true);
  const startGeneration = useRef(client.generation);
  // T047.03: transfers live in the shared resumable queue (progress, cancel).
  const uploads = useSyncExternalStore(mediaUploads.subscribe, mediaUploads.snapshot);
  const [uploadKey, setUploadKey] = useState("");
  const progress = uploads.find((u) => u.key === uploadKey);

  // T041: a call takes the audio. A recording in progress ends and is kept.
  const stopAudio = useRef<() => Promise<boolean>>(async () => false);
  stopAudio.current = async () => {
    if (recorder.isRecording) {
      await keepRecording();
      if (alive.current) setError("The call stopped your recording. The voice note is kept.");
      return true;
    }
    if (!player.playing) return false;
    player.pause();
    return true;
  };
  useEffect(() => stopForCall(() => stopAudio.current()), []);
  useEffect(() => {
    listenForUploadResume();
    alive.current = true;
    return () => {
      alive.current = false;
      if (recorder.isRecording)
        void recorder.stop().then(() => {
          if (recorder.uri) {
            const f = new File(recorder.uri);
            if (f.exists) f.delete();
          }
        });
    };
  }, [recorder]);
  function current() {
    if (!alive.current || startGeneration.current !== client.generation)
      throw new Error("Company or conversation changed.");
  }
  async function pick(action: () => Promise<unknown>) {
    if (picking) return;
    setPicking(true);
    setError("");
    try {
      if (!(await admit("mediaScanning"))) return;
      await action();
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setPicking(false);
    }
  }
  async function keepRecording() {
    await recorder.stop();
    current();
    setRecording(false);
    if (recorder.uri) {
      const voiceFile = new File(recorder.uri);
      setFile(voiceFile, "Voice note.m4a", "audio/mp4");
    }
  }
  function requireAudio(message: string) {
    if (callHoldsAudio()) throw new Error(message);
  }
  async function voice() {
    if (recording) {
      await keepRecording();
      return;
    }
    setError("");
    requireAudio(CALL_AUDIO_RECORD);
    if (!(await admit("mediaScanning"))) return;
    const permission = await AudioModule.requestRecordingPermissionsAsync();
    current();
    if (!permission.granted) throw new Error("Microphone access is disabled.");
    // A call may have started during the permission question.
    requireAudio(CALL_AUDIO_RECORD);
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    current();
    await recorder.prepareToRecordAsync();
    current();
    requireAudio(CALL_AUDIO_RECORD);
    recorder.record();
    setRecording(true);
  }
  async function send() {
    if (!file || !(await admit("mediaScanning")) || !owner.beginIntent()) return;
    let last: AttachmentTransfer["stage"] | null = null;
    function stage(value: AttachmentTransfer["stage"]) {
      if (value === last) return;
      last = value;
      const update = { fileName: name, kind, stage: value };
      setTransfer(update);
      onTransfer?.(update);
    }
    setBusy(true);
    setError("");
    stage("preparing");
    try {
      const attempt = {
        ...((owner.intent as Pending | null) ?? {
          file,
          name,
          clientMessageId: Crypto.randomUUID(),
          uploaded: false,
          clean: false,
        }),
      };
      owner.setIntent({ ...attempt });
      setRetry(true);
      if (!attempt.clean) {
        // Reserve, send verified parts (resuming from the server's list after
        // an interruption), complete and scan; older servers get the
        // single-request upload. Retries reuse the same reservation.
        setUploadKey(attempt.clientMessageId);
        attempt.reservation = await mediaUploads.start(
          { serverOrigin: client.endpoint, companyId: company, userId: client.userId ?? "", conversationId: conversation },
          nativeFileSource(attempt.file, attempt.name),
          {
            key: attempt.clientMessageId,
            transport: nativeUploadTransport(company, conversation, attempt.file),
            sha256: nativeSha256,
            onPhase: (phase) => {
              if (phase === "preparing" || phase === "uploading" || phase === "checking") stage(phase);
            },
          },
        );
        current();
        attempt.uploaded = attempt.clean = true;
        owner.setIntent({ ...attempt });
      }
      stage("sending");
      await client.request(
        `/companies/${company}/conversations/${conversation}/messages`,
        "POST",
        {
          body: attempt.name,
          clientMessageId: attempt.clientMessageId,
          mediaIds: [attempt.reservation],
        },
      );
      current();
      owner.setIntent(null);
      setRetry(false);
      if (attempt.file.exists) attempt.file.delete();
      setFile(null);
      await onSent();
    } catch (e) {
      if (e instanceof UploadCancelledError) {
        // Cancelled: the next send starts a new upload of the kept file.
        owner.setIntent(null);
        if (alive.current) setRetry(false);
      } else if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setUploadKey("");
      owner.endIntent();
      if (alive.current) {
        setBusy(false);
        setTransfer(null);
        onTransfer?.(null);
      }
    }
  }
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
            disabled={disabled || busy || retry || recording || picking || !!file}
            onPress={() => void pick(() => captureImage(scope))}
          />
          <Action title="Choose photo or video" style={styles.choice}
            disabled={disabled || busy || retry || recording || picking || !!file}
            onPress={() => void pick(() => chooseChatGallery(scope))}
          />
        </Box>
        <Box style={styles.row}>
          <Action title="Choose file" style={styles.choice}
            disabled={disabled || busy || retry || recording || picking || !!file}
            onPress={() => void pick(() => chooseCapture(scope))}
          />
          <Action title={recording ? "Stop voice note" : "Record voice note"} style={styles.choice}
            disabled={disabled || busy || retry || picking || !!file}
            onPress={() => void voice().catch((e) => setError(e.message))}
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
              <Button
                title="Play preview"
                onPress={() => {
                  setError(callHoldsAudio() ? CALL_AUDIO_PLAY : "");
                  if (!callHoldsAudio()) player.play();
                }}
              />
              <Button title="Pause preview" onPress={() => player.pause()} />
            </>
          )}
          {kind === "video" && (
            <RecordingVideo uri={file.uri} name={name} />
          )}
          <Button
            title={retry ? "Retry same media message" : "Send selected media"}
            disabled={disabled || busy}
            onPress={() => void send()}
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
              player.pause();
              if (file.exists) file.delete();
              setFile(null);
            }}
          />
        </Box>
      )}
      {transfer && <AttachmentProgress transfer={transfer} />}
      {(transfer?.stage === "uploading" || progress?.phase === "waiting") && !!uploadKey && (
        <>
          {progress?.phase === "waiting" && (
            <Text style={copyStyle.text}>Waiting for the connection. The upload resumes automatically.</Text>
          )}
          {!!progress?.size && (
            <Text style={copyStyle.text}>
              {Math.round((progress.sentBytes / progress.size) * 100)}% sent
            </Text>
          )}
          <Button title="Cancel upload" onPress={() => void mediaUploads.cancel(uploadKey)} />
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
export default Object.assign(Media, { download, downloadPath });
