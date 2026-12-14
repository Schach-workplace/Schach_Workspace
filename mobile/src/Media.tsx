import { captureImage, captureOwner } from "./capture";
import { confirmAction } from "./confirmAction";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { Button } from "./ButtonCompat";
import { Action } from "./ConnectUI";
import { space } from "./mobileTheme";
import * as Picker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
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
import { copy as copyStyle } from "./copy";
/** Only audio and video selections have something to play back. */
export function playablePreview(mime: string | undefined) {
  return !!mime && (mime.startsWith("audio/") || mime.startsWith("video/"));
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
}: {
  company: string;
  conversation: string;
  disabled: boolean;
  onSent: () => Promise<void>;
}) {
  const scope = {
    serverOrigin: client.endpoint,
    companyId: company,
    userId: client.userId,
    targetKind: "chat" as const,
    targetId: conversation,
  };
  const owner = captureOwner(scope);
  const selected = useSyncExternalStore(
    owner.subscribe,
    () => owner.state,
  ).file;
  const file = selected ? new File(selected.uri) : null;
  const name = selected?.name ?? "";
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
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [picking, setPicking] = useState(false);
  const [retry, setRetry] = useState(!!owner.intent);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const player = useAudioPlayer(file?.uri ?? null);
  const alive = useRef(true);
  const startGeneration = useRef(client.generation);
  const owned = useRef(new Set<File>());

  useEffect(() => {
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
      player.pause();
    };
  }, [recorder, player]);
  function current() {
    if (!alive.current || startGeneration.current !== client.generation)
      throw new Error("Company or conversation changed.");
  }
  function adoptPicked(selected: File, name: string, mime: string) {
    owned.current.add(selected);
    try {
      current();
      if (selected.size > 25 * 1024 * 1024)
        throw new Error("Choose media up to 25 MiB.");
      setFile(selected, name, mime);
    } catch (e) {
      if (selected.exists) selected.delete();
      throw e;
    }
  }
  /** Any supported document (PDF, text, audio, image) from the file system. */
  async function choose() {
    const result = await Picker.getDocumentAsync({
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (!result.canceled) {
      const asset = result.assets[0];
      const selected = new File(asset.uri);
      adoptPicked(selected, asset.name, asset.mimeType ?? selected.type);
    }
  }
  /** A photo from the device library, copied into an owned cache file. */
  async function choosePhoto() {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.9,
      allowsMultipleSelection: false,
    });
    current();
    if (result.canceled) return;
    const asset = result.assets[0];
    const name = asset.fileName || "Photo.jpg";
    const ext = name.toLowerCase().split(".").at(-1) ?? "jpg";
    const owned = new File(
      Paths.cache,
      "schach-media-" + Crypto.randomUUID() + "." + ext,
    );
    try {
      new File(asset.uri).copy(owned);
    } catch (e) {
      if (owned.exists) owned.delete();
      throw e;
    }
    adoptPicked(owned, name, asset.mimeType ?? owned.type);
  }
  async function takePhoto() {
    // The capture module owns camera permission, authorization and Android
    // camera-return recovery; it selects the preview into this chat owner.
    await captureImage(scope);
  }
  async function pick(action: () => Promise<void>) {
    if (picking) return;
    setPicking(true);
    setError("");
    try {
      await action();
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setPicking(false);
    }
  }
  async function voice() {
    if (recording) {
      await recorder.stop();
      current();
      setRecording(false);
      if (recorder.uri) {
        const voiceFile = new File(recorder.uri);
        owned.current.add(voiceFile);
        setFile(voiceFile, "Voice note.m4a", "audio/mp4");
      }
      return;
    }
    const permission = await AudioModule.requestRecordingPermissionsAsync();
    current();
    if (!permission.granted) throw new Error("Microphone access is disabled.");
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    current();
    await recorder.prepareToRecordAsync();
    current();
    recorder.record();
    setRecording(true);
  }
  async function send() {
    if (!file || !owner.beginIntent()) return;
    setBusy(true);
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
      const root = `/companies/${company}/conversations/${conversation}/media`;
      if (!attempt.reservation) {
        const bytes = await attempt.file.bytes();
        const hash = await Crypto.digest(
          Crypto.CryptoDigestAlgorithm.SHA256,
          bytes,
        );
        const sha256 = Array.from(new Uint8Array(hash))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
        current();
        const reserved = await client.request<{ id: string }>(root, "POST", {
          clientUploadId: attempt.clientMessageId,
          fileName: attempt.name,
          size: attempt.file.size,
          sha256,
        });
        current();
        attempt.reservation = reserved.id;
        owner.setIntent({ ...attempt });
      }
      if (!attempt.uploaded) {
        await client.upload(
          company,
          conversation,
          attempt.reservation,
          attempt.file,
        );
        current();
        attempt.uploaded = true;
        owner.setIntent({ ...attempt });
      }
      if (!attempt.clean) {
        await client.request(
          root + `/${attempt.reservation}/finalize`,
          "POST",
          {},
        );
        current();
        attempt.clean = true;
        owner.setIntent({ ...attempt });
      }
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
      if (alive.current) setError((e as Error).message);
    } finally {
      owner.endIntent();
      if (alive.current) setBusy(false);
    }
  }
  return (
    <View style={copyStyle.stack}>
      <View style={styles.options}>
        <View style={styles.row}>
          <Action title="Take photo" style={styles.choice}
            disabled={disabled || busy || retry || recording || picking || !!file}
            onPress={() => void pick(takePhoto)}
          />
          <Action title="Choose photo" style={styles.choice}
            disabled={disabled || busy || retry || recording || picking || !!file}
            onPress={() => void pick(choosePhoto)}
          />
        </View>
        <View style={styles.row}>
          <Action title="Choose file" style={styles.choice}
            disabled={disabled || busy || retry || recording || picking || !!file}
            onPress={() => void pick(choose)}
          />
          <Action title={recording ? "Stop voice note" : "Record voice note"} style={styles.choice}
            disabled={disabled || busy || retry || picking || !!file}
            onPress={() => void voice().catch((e) => setError(e.message))}
          />
        </View>
      </View>
      {file && (
        <View style={copyStyle.stack}>
          <Text style={copyStyle.text}>
            {name} · {file.size} bytes
          </Text>
          {selected?.mime.startsWith("image/") && (
            <Image
              accessibilityLabel="Selected photo preview"
              source={{ uri: file.uri }}
              style={{ width: 200, height: 200 }}
            />
          )}
          {playablePreview(selected?.mime) && (
            <>
              <Button title="Play preview" onPress={() => player.play()} />
              <Button title="Pause preview" onPress={() => player.pause()} />
            </>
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
        </View>
      )}
      {!!error && <Text accessibilityRole="alert">{error}</Text>}
    </View>
  );
}
const styles = StyleSheet.create({
  options: { gap: space.sm },
  row: { flexDirection: "row", gap: space.sm },
  choice: { flex: 1, minWidth: 0, paddingHorizontal: space.sm },
});
export default Object.assign(Media, { download, downloadPath });
