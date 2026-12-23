import { useEffect, useRef } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from "react-native";
import type { UploadPhase } from "../../../shared/communication/resumableUpload";
import { Button, usePressOnce } from "./Button";
import { IconBox, type Tone } from "./IconBox";
import { ProgressBar, percentOf } from "./ProgressBar";
import { icons, type AppIcon } from "./icons";
import { border, color, radius, size, space, stroke, text, tone } from "./theme";

export type UploadProgressProps = {
  name: string;
  state: UploadPhase; // the phase of mediaUploads, as it is
  progress?: number; // 0 to 1. Leave it out when the upload cannot tell
  error?: string; // what went wrong and what to do
  onRetry?: () => void; // after a failure or a stop
  onCancel?: () => void; // stops the upload; after a failure it takes the file away
  testID?: string;
};

const LOOK: Record<UploadPhase, { icon: AppIcon; of: Tone; words: string }> = {
  preparing: { icon: icons.upload, of: "grey", words: "Getting the file ready" },
  waiting: { icon: icons.offline, of: "blue", words: "Waiting for internet. It goes on by itself." },
  uploading: { icon: icons.upload, of: "grey", words: "Uploading" },
  checking: { icon: icons.security, of: "grey", words: "Checking the file" },
  clean: { icon: icons.done, of: "green", words: "Uploaded" },
  failed: { icon: icons.failed, of: "red", words: "Could not upload. Check your connection." },
  cancelled: { icon: icons.notAllowed, of: "grey", words: "Upload stopped" },
};

const nothing = () => undefined;

// One upload: waiting, running, failed or finished. It only shows; the upload itself lives elsewhere.
export function UploadProgress({ name, state, progress, error, onRetry, onCancel, testID }: UploadProgressProps) {
  const cancel = usePressOnce(onCancel ?? nothing);
  const look = LOOK[state];
  const stopped = state === "failed" || state === "cancelled";
  const known = progress !== undefined && (state === "uploading" || state === "waiting");
  const words =
    state === "failed" && error
      ? error
      : state === "uploading" && known
        ? `${Math.min(100, percentOf(progress, 1))}% uploaded`
        : look.words;

  // The end of an upload is said aloud. The percent is not: it would never stop talking
  const before = useRef(state);
  useEffect(() => {
    if (before.current === state) return;
    before.current = state;
    if (state === "failed" || state === "clean") AccessibilityInfo.announceForAccessibility(`${name}. ${words}`);
  }, [name, state, words]);

  return (
    <View testID={testID} style={styles.row}>
      <View style={styles.main}>
        <IconBox icon={look.icon} of={look.of} box={size.fileBox} />
        <View style={styles.words}>
          <Text style={styles.name}>{name}</Text>
          <Text
            accessibilityRole={state === "failed" ? "alert" : undefined}
            style={[styles.state, state === "failed" && styles.failed]}
          >
            {words}
          </Text>
          {known ? (
            <View style={styles.bar}>
              <ProgressBar value={progress} max={1} spokenLabel={`Upload of ${name}`} />
            </View>
          ) : null}
        </View>
        {onCancel && state !== "clean" ? (
          <Pressable
            onPress={cancel}
            accessibilityRole="button"
            accessibilityLabel={stopped ? `Remove ${name}` : `Stop the upload of ${name}`}
            style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}
          >
            <icons.close size={size.fieldIcon} color={color.ink} strokeWidth={stroke.icon} />
          </Pressable>
        ) : null}
      </View>
      {stopped && onRetry ? (
        <Button label="Try again" icon={icons.retry} spokenLabel={`Try again, ${name}`} onPress={onRetry} style={styles.retry} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    paddingVertical: space.near,
    paddingLeft: space.lg,
    paddingRight: space.snug,
    gap: space.near,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  main: { minHeight: size.floating, flexDirection: "row", alignItems: "center", gap: space.md },
  words: { flex: 1, minWidth: 0 },
  name: { ...text.rowTitle, color: color.ink },
  state: { ...text.meta, color: color.sub },
  failed: { color: tone.red[0] },
  bar: { marginTop: space.snug, marginRight: space.near },
  cancel: {
    minWidth: size.touch,
    minHeight: size.touch,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { backgroundColor: color.soft },
  retry: { marginLeft: size.fileBox + space.md }, // under the words
});
