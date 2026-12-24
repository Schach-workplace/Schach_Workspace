// M8-T06.1: I call somebody and it rings there. In a video call my own camera is behind the words.
import type { ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CallerCard, type CallPerson } from "../../../ui/CallerCard";
import { icons } from "../../../ui/icons";
import { color, space } from "../../../ui/theme";

export type RingingScreenProps = {
  person: CallPerson;
  video: boolean;
  /** Answered, but no sound yet. */
  connecting: boolean;
  /** No phone of this person has told yet that it rings. */
  calling?: boolean;
  /** My own camera. Left out while it is off. */
  camera?: ReactNode;
  /** What must be told now, and an open panel. They float over the page. */
  over?: ReactNode;
  controls: ReactNode;
};

export function RingingScreen({ person, video, connecting, calling = false, camera, over, controls }: RingingScreenProps) {
  const { top } = useSafeAreaInsets();
  return (
    <View testID="call-ringing" style={styles.page}>
      {camera ? (
        <View aria-hidden pointerEvents="none" style={styles.camera}>
          {camera}
          <View style={styles.dark} />
        </View>
      ) : null}
      <View style={styles.middle}>
        <ScrollView contentContainerStyle={[styles.words, { paddingTop: Math.max(top, space.xxl * 3 + space.xs) }]}>
          <CallerCard
            kind="ringing"
            person={person}
            icon={video ? icons.cameraOn : icons.call}
            detail={video ? "Video call" : "Voice call"}
            state={connecting ? "Connecting" : calling ? "Calling" : "Ringing"}
          />
        </ScrollView>
        {over}
      </View>
      {controls}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.bar },
  camera: { ...StyleSheet.absoluteFill, backgroundColor: color.tileLight },
  // The drawing shows the camera at three quarters of its strength
  dark: { ...StyleSheet.absoluteFill, backgroundColor: color.bar, opacity: 0.25 },
  middle: { flex: 1 },
  words: { flexGrow: 1, alignItems: "center", paddingHorizontal: space.xl, paddingBottom: space.block },
});
