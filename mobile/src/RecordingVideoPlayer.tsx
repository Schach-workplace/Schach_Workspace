import { useMemo } from "react";
import { StyleSheet } from "react-native";
import { Text } from "./GluestackUI";
import { useEvent } from "expo";
import { useVideoPlayer, VideoView } from "expo-video";
import type { RecordingVideoProps } from "./RecordingVideo";
import { ui } from "./ConnectUI";
import { metrics } from "./mobileTheme";

export default function RecordingVideoPlayer({ uri, headers, name, autoPlay }: RecordingVideoProps) {
  const source = useMemo(() => ({ uri, headers, useCaching: false }), [uri, headers]);
  const player = useVideoPlayer(source, (instance) => {
    if (autoPlay) instance.play();
  });
  const { status } = useEvent(player, "statusChange", { status: player.status });
  if (status === "error")
    return <Text accessibilityRole="alert" style={ui.subtitle}>This video could not play here.</Text>;
  return (
    <VideoView
      player={player}
      accessibilityLabel={name}
      nativeControls
      fullscreenOptions={{ enable: true }}
      surfaceType="textureView"
      contentFit="contain"
      style={styles.video}
    />
  );
}

const styles = StyleSheet.create({
  video: { width: "100%", aspectRatio: 16 / 9, borderRadius: metrics.radius, backgroundColor: "#151515" },
});
