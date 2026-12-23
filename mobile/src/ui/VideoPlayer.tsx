import { useEvent } from "expo";
import { useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Loading } from "./Loading";
import { Notice } from "./Notice";
import { color, radius } from "./theme";

export type VideoPlayerProps = {
  uri: string;
  headers?: Record<string, string>;
  name: string; // spoken: "Recording of Podium drawings review"
  autoPlay?: boolean;
};

type VideoModule = typeof import("expo-video");

// Plays a saved video or recording with the controls of the phone.
export function VideoPlayer(props: VideoPlayerProps) {
  // Loaded only when a video opens: an older build of the app has no video player and must not stop there
  const [video, setVideo] = useState<VideoModule | "missing" | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    import("expo-video").then(
      (loaded) => {
        if (live) setVideo(loaded);
      },
      () => {
        if (live) setVideo("missing");
      },
    );
    return () => {
      live = false;
    };
  }, []);

  if (video === "missing")
    return <Notice kind="red" text="This version of the app cannot play videos. Update the app, then try again." />;
  if (!video)
    return (
      <View style={styles.wait}>
        <Loading label="Loading video" />
      </View>
    );
  return <Player key={`${attempt} ${props.uri}`} {...props} video={video} onRetry={() => setAttempt(attempt + 1)} />;
}

type PlayerProps = VideoPlayerProps & { video: VideoModule; onRetry: () => void };

function Player({ uri, headers, name, autoPlay = false, video, onRetry }: PlayerProps) {
  const { useVideoPlayer, VideoView } = video;
  // The same headers in a new object must not start the video again
  const headerText = headers ? JSON.stringify(headers) : "";
  const source = useMemo(
    () => ({
      uri,
      headers: headerText ? (JSON.parse(headerText) as Record<string, string>) : undefined,
      useCaching: false,
    }),
    [uri, headerText],
  );
  const player = useVideoPlayer(source, (instance) => {
    if (autoPlay) instance.play();
  });
  const { status } = useEvent(player, "statusChange", { status: player.status });
  if (status === "error")
    return (
      <Notice
        kind="red"
        text="The video did not play. Check your connection, then try again."
        action={{ label: "Try again", onPress: onRetry }}
      />
    );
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
  video: { width: "100%", aspectRatio: 16 / 9, borderRadius: radius.card, backgroundColor: color.photoStage },
  wait: { width: "100%", minHeight: 160 },
});
