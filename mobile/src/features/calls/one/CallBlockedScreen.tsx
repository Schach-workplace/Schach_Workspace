// M8-T07.3: the microphone is blocked, so there is no call. When the person comes back from the Settings with
// the permission, the call can start from here.
import { useEffect, useState } from "react";
import { AppState, Linking, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { avatar, color, size, space, stroke, text } from "../../../ui/theme";
import { microphoneBlocked } from "./microphoneBlocked";

export type CallBlockedScreenProps = {
  /** First name. */
  name: string;
  onCall: () => void;
  starting?: boolean;
  /** Left out: this person may not write here. */
  onMessage?: () => void;
  onClose: () => void;
};

export function CallBlockedScreen({ name, onCall, starting = false, onMessage, onClose }: CallBlockedScreenProps) {
  const { bottom } = useSafeAreaInsets();
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    let live = true;
    const listener = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      void microphoneBlocked().then((blocked) => {
        if (live) setAllowed(!blocked);
      });
    });
    return () => {
      live = false;
      listener.remove();
    };
  }, []);
  const Sign = allowed ? icons.micOn : icons.micOff;
  return (
    <ScrollView testID="call-blocked" contentContainerStyle={[styles.page, { paddingBottom: Math.max(bottom, 34) }]}>
      <View aria-hidden style={styles.circle}>
        <Sign size={size.floating} color={allowed ? color.ink : color.danger} strokeWidth={stroke.icon} />
      </View>
      <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.title}>
        {allowed ? `You can call ${name} now` : "Microphone is blocked for this app"}
      </Text>
      <Text style={styles.sentence}>
        {allowed
          ? "The microphone is not blocked any more."
          : `${name} would not hear you. Allow the microphone in Settings, then call.`}
      </Text>
      <View style={styles.space} />
      <View style={styles.buttons}>
        {allowed ? (
          <Button
            key="call"
            kind="primary"
            icon={icons.call}
            label={`Call ${name}`}
            busy={starting}
            busyLabel="Calling…"
            onPress={onCall}
            testID="call-now"
          />
        ) : (
          <Button
            key="settings"
            kind="primary"
            icon={icons.settings}
            label="Open Settings"
            onPress={() => void Linking.openSettings()}
            testID="call-settings"
          />
        )}
        {onMessage ? (
          <Button kind="onDark" icon={icons.chat} label="Send a message instead" onPress={onMessage} testID="call-message" />
        ) : (
          <Button kind="onDark" icon={icons.close} label="Close" onPress={onClose} testID="call-close" />
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, alignItems: "center", paddingTop: 150, paddingHorizontal: space.block },
  circle: {
    width: avatar.person,
    height: avatar.person,
    borderRadius: avatar.person / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: color.white,
  },
  title: { ...text.stateTitle, marginTop: space.block, marginBottom: space.near, color: color.white, textAlign: "center" },
  sentence: { ...text.lead, maxWidth: 310, color: color.onBarSub, textAlign: "center" },
  space: { flexGrow: 1, minHeight: space.block },
  buttons: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: space.near },
});
