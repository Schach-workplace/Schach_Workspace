import { useEffect, useState, type ComponentType } from "react";
import { Text } from "./GluestackUI";
import { ui } from "./ConnectUI";

export type RecordingVideoProps = {
  uri: string;
  headers?: Record<string, string>;
  name: string;
  autoPlay?: boolean;
};

// Load only when a video is opened. Older development binaries can still open
// the chat and download the attachment until they are rebuilt with expo-video.
export default function RecordingVideo(props: RecordingVideoProps) {
  const [Player, setPlayer] = useState<ComponentType<RecordingVideoProps>>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    void import("./RecordingVideoPlayer").then(
      ({ default: loaded }) => { if (current) setPlayer(() => loaded); },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, []);
  if (Player) return <Player {...props} />;
  return (
    <Text accessibilityLiveRegion="polite" style={ui.subtitle}>
      {failed ? "Video player unavailable. Download the video or update Workspace." : "Loading video…"}
    </Text>
  );
}
