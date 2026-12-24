// No drawing: follows MeetingTools
// M8-T11.3: where I hear the call. One tap chooses and closes. Give it useAudioRoutes() of the call.
import { useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { icons, type AppIcon } from "../../../ui/icons";
import { MenuRow } from "../../../ui/MenuRow";
import { RadioRow } from "../../../ui/RadioRow";
import { Sheet } from "../../../ui/Sheet";
import { color, size, space, stroke, text } from "../../../ui/theme";
import type { AudioRoutes, SoundKind } from "./useAudioRoutes";

export type SoundSheetProps = {
  open: boolean;
  onClose: () => void;
  routes: AudioRoutes;
};

const ICON: Record<SoundKind, AppIcon> = {
  speaker: icons.sound,
  earpiece: icons.earpiece,
  headset: icons.headset,
  bluetooth: icons.bluetooth,
  other: icons.sound,
};
const FAILED = "The sound did not change. Try again.";

export function SoundSheet({ open, onClose, routes }: SoundSheetProps) {
  const { loading, choices, choose, openPicker } = routes;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const close = () => {
    setError("");
    onClose();
  };
  const run = async (change: () => Promise<boolean>, failed: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    const done = await change().catch(() => false);
    setBusy(false);
    if (done) close();
    else setError(failed);
  };
  return (
    <Sheet open={open} title="Sound" onClose={close} error={error}>
      {loading ? (
        <View style={styles.wait}>
          <ActivityIndicator color={color.ink} />
          <Text style={styles.words}>Looking for your devices…</Text>
        </View>
      ) : (
        <View accessibilityRole="radiogroup" accessibilityLabel="Sound">
          {choices.map(({ route, kind, name, inUse }) => {
            const Icon = ICON[kind];
            return (
              <View key={route} style={styles.row}>
                <View aria-hidden style={styles.icon}>
                  <Icon size={size.icon} color={color.ink} strokeWidth={stroke.icon} />
                </View>
                <View style={styles.choice}>
                  <RadioRow
                    label={name}
                    detail={inUse ? "In use" : undefined}
                    selected={inUse}
                    onPress={() => (inUse ? close() : void run(() => choose(route), FAILED))}
                  />
                </View>
              </View>
            );
          })}
        </View>
      )}
      {openPicker ? (
        <MenuRow
          icon={icons.headset}
          label="Other"
          detail="Opens the list of your iPhone"
          onPress={() => void run(openPicker, "The list did not open. Use the Control Center.")}
          testID="sound-other"
        />
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  wait: { minHeight: size.menuRow, paddingHorizontal: space.lg, flexDirection: "row", alignItems: "center", gap: space.near },
  words: { ...text.body, color: color.sub, flexShrink: 1 },
  row: { flexDirection: "row", alignItems: "center", paddingLeft: space.lg },
  icon: { width: size.icon },
  choice: { flex: 1 },
});
