// M9-T11.2: the shared screen above the small tiles. Notices float over the small tiles, never over this part.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { color, radius, size, space, stroke, text } from "../../../ui/theme";
import { IconButton } from "../../../ui/TopBar";
import { useTextSize } from "../../../ui/useMotion";
import { firstName } from "../../calls/parts/callTime";
import { VideoTrack, isTrackReference, type TrackReferenceOrPlaceholder } from "../../calls/parts/livePicture";
import { peopleCount } from "./meetingPeople";
import { nextZoom, ZoomArea } from "./ZoomArea";

export type PresentingLayerProps = {
  /** null: I present. */
  presenter: { name: string; trackRef?: TrackReferenceOrPlaceholder } | null;
  /** How many people see my screen. */
  watchers: number;
  onStop: () => void;
  stopping: boolean;
  /** Left out: this person or this server cannot take over. */
  onPresentInstead?: () => void;
  /** Only the picture, over the whole phone. */
  full: boolean;
  onFull: (full: boolean) => void;
};

export function PresentingLayer({
  presenter,
  watchers,
  onStop,
  stopping,
  onPresentInstead,
  full,
  onFull,
}: PresentingLayerProps) {
  const { top } = useSafeAreaInsets();
  const { large } = useTextSize();
  const [zoom, setZoom] = useState(1);

  if (!presenter) {
    return (
      <View testID="meeting-presenting-me" style={styles.layer}>
        <Line words={`You are presenting to ${peopleCount(watchers)}`} />
        {/* My own screen in here would show itself again and again */}
        <View style={[styles.picture, styles.mine, large && styles.pictureLarge]}>
          <icons.myScreen size={size.answerIcon} color={color.onBar} strokeWidth={stroke.icon} />
          <Text style={styles.mineWords}>The others see your whole phone screen. Open what you want to show.</Text>
        </View>
        <View style={[styles.tools, styles.onlyStop]}>
          <Button
            icon={icons.stopPresenting}
            label="Stop presenting"
            busyLabel="Stopping…"
            busy={stopping}
            onPress={onStop}
            testID="meeting-stop-presenting"
          />
        </View>
      </View>
    );
  }

  const { name, trackRef } = presenter;
  const live = trackRef && isTrackReference(trackRef) && trackRef.publication.track ? trackRef : null;
  const picture = (
    <ZoomArea
      zoom={zoom}
      onZoom={setZoom}
      label={`Screen of ${name}`}
      style={full ? styles.fullPicture : [styles.picture, styles.paper, large && styles.pictureLarge]}
    >
      {live ? (
        <VideoTrack key={live.publication.trackSid} trackRef={live} style={StyleSheet.absoluteFill} objectFit="contain" />
      ) : (
        <View style={styles.wait}>
          <Text accessibilityLiveRegion="polite" style={[styles.waitWords, full && styles.waitWordsFull]}>
            The screen is coming…
          </Text>
        </View>
      )}
    </ZoomArea>
  );
  if (full) {
    return (
      <View testID="meeting-full-screen" style={styles.full}>
        {picture}
        <View style={[styles.closeFull, { top: top + space.sm }]}>
          <IconButton icon={icons.minimise} label="Leave full screen" onPress={() => onFull(false)} testID="meeting-leave-full-screen" />
        </View>
      </View>
    );
  }
  return (
    <View testID="meeting-presenting-other" style={styles.layer}>
      <Line words={`${firstName(name)} is presenting`} />
      {picture}
      <View style={styles.tools}>
        <View style={styles.group}>
          <View style={styles.tool}>
            <IconButton icon={icons.zoomOut} label="Zoom out" onPress={() => setZoom(nextZoom(zoom, -1))} testID="meeting-zoom-out" />
          </View>
          <View style={styles.tool}>
            <IconButton icon={icons.zoomIn} label="Zoom in" onPress={() => setZoom(nextZoom(zoom, 1))} testID="meeting-zoom-in" />
          </View>
          <View style={styles.tool}>
            <IconButton icon={icons.fullScreen} label="Full screen" onPress={() => onFull(true)} testID="meeting-full" />
          </View>
        </View>
        {onPresentInstead ? (
          <Button
            kind="onDark"
            icon={icons.present}
            label="Present instead"
            onPress={onPresentInstead}
            style={styles.beside}
            testID="meeting-present-instead"
          />
        ) : null}
      </View>
    </View>
  );
}

function Line({ words }: { words: string }) {
  return (
    <View accessible accessibilityLiveRegion="polite" accessibilityLabel={words} style={styles.line}>
      <icons.present size={size.icon} color={color.onBar} strokeWidth={stroke.icon} />
      <Text style={styles.lineWords}>{words}</Text>
    </View>
  );
}

const PICTURE = 300;
const PICTURE_SMALLEST = 244;
const TOOL_WIDTH = 50;
const TOOL_HEIGHT = 48;

const styles = StyleSheet.create({
  layer: { flexShrink: 1, gap: space.near, paddingHorizontal: space.md, paddingBottom: space.near },
  line: { minHeight: 30, flexDirection: "row", alignItems: "center", gap: space.near },
  lineWords: { ...text.rowTitle, color: color.onBar, flex: 1 },
  picture: { flexShrink: 1, height: PICTURE, minHeight: PICTURE_SMALLEST, borderRadius: radius.tile },
  // Large words need the place
  pictureLarge: { minHeight: PICTURE_SMALLEST / 2 },
  paper: { backgroundColor: color.white },
  mine: {
    backgroundColor: color.barRaised,
    alignItems: "center",
    justifyContent: "center",
    gap: space.md,
    padding: space.lg,
  },
  mineWords: { ...text.longText, color: color.onBar, textAlign: "center" },
  wait: { flex: 1, alignItems: "center", justifyContent: "center", padding: space.lg },
  waitWords: { ...text.rowTitle, color: color.ink, textAlign: "center" },
  waitWordsFull: { color: color.onBar },
  tools: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  onlyStop: { justifyContent: "flex-end" },
  group: { flexDirection: "row", gap: space.xs, borderRadius: radius.tile, backgroundColor: color.barRaised },
  tool: { width: TOOL_WIDTH, height: TOOL_HEIGHT, alignItems: "center", justifyContent: "center" },
  beside: { alignSelf: "center" },
  full: { flex: 1 },
  fullPicture: { flex: 1, backgroundColor: color.photoStage },
  closeFull: { position: "absolute", right: space.md, borderRadius: radius.tile, backgroundColor: color.notice },
});
