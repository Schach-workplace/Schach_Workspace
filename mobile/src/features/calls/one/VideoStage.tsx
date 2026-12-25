// M8-T05.3: the middle of a video call: the other person large, my own picture small above it. When the other
// person presents, the large picture is the screen.
import { StyleSheet, Text, View } from "react-native";
import { qualityIndicator } from "../../../../../shared/communication/callVideo";
import type { useNativeStage } from "../../../calls/stage/useNativeStage";
import type { CallPerson } from "../../../ui/CallerCard";
import { icons } from "../../../ui/icons";
import { avatar, color, radius, size, space, stroke, text } from "../../../ui/theme";
import { IconButton } from "../../../ui/TopBar";
import { VideoTile } from "../../../ui/VideoTile";
import { firstName } from "../parts/callTime";
import { CallTile } from "../parts/CallTile";

export type VideoStageProps = {
  /** The other person, as the app knows them. */
  person: CallPerson;
  /** For the initials on my own tile. */
  myName?: string;
  /** useNativeStage() of this call. */
  stage: Pick<ReturnType<typeof useNativeStage>, "people" | "refs" | "video" | "signals">;
  /** false in the background: nothing is drawn. */
  foreground: boolean;
  facing: "user" | "environment";
  /** My own connection is lost and comes back. */
  reconnecting?: boolean;
  onOwnCamera: () => void;
  /** Opens the shared screen of the other person over the whole phone. */
  onFullScreen?: () => void;
};

export function VideoStage({ person, myName, stage, foreground, facing, reconnecting = false, onOwnCamera, onFullScreen }: VideoStageProps) {
  const people = [...stage.people.values()];
  const own = people.find((one) => one.local && one.source === "camera");
  const other = people.find((one) => !one.local && one.source === "camera");
  const screen = people.find((one) => !one.local && one.source === "screen_share" && one.hasVideo);
  const large = screen ?? other;
  const shown = (key: string) => foreground && stage.video.show.has(key);
  const cameraOff = !!other && !screen && !other.hasVideo;
  return (
    <View style={styles.stage} testID="video-stage">
      <View style={[styles.fill, reconnecting && styles.weak]}>
        {large ? (
          <CallTile
            person={large}
            face={person}
            trackRef={stage.refs.get(large.key)}
            shown={shown(large.key)}
            speaking={!!other && stage.signals.active === other.identity}
            weakNetwork={!!other && !!qualityIndicator(stage.signals.quality.get(other.identity))?.weak}
            style={styles.fill}
            testID="video-other"
          />
        ) : (
          <VideoTile person={person} style={styles.fill} testID="video-other" />
        )}
        {cameraOff ? (
          <View pointerEvents="none" style={styles.off}>
            <icons.cameraOff size={size.fieldIcon} color={color.white} strokeWidth={stroke.icon} />
            <Text style={styles.offWords}>{firstName(person.name)}’s camera is off</Text>
          </View>
        ) : null}
      </View>
      {screen && onFullScreen ? (
        <View style={styles.full}>
          <IconButton icon={icons.fullScreen} label="Full screen" onPress={onFullScreen} testID="video-full" />
        </View>
      ) : null}
      {own ? (
        <CallTile
          person={own}
          face={{ id: own.identity, name: myName || own.name }}
          trackRef={stage.refs.get(own.key)}
          shown={shown(own.key)}
          facing={facing}
          tileSize="own"
          above
          onPress={onOwnCamera}
          style={styles.own}
          testID="video-own"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, marginHorizontal: space.md },
  fill: { flex: 1 },
  weak: { opacity: 0.45 },
  own: { position: "absolute", top: space.md, right: space.md },
  full: { position: "absolute", top: space.md, left: space.md, borderRadius: radius.tile, backgroundColor: color.notice },
  // Under the initials, which stand in the middle of the tile
  off: {
    position: "absolute",
    left: space.lg,
    right: space.lg,
    top: "50%",
    marginTop: avatar.callTile / 2 + space.lg,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
  },
  offWords: { ...text.workTitle, flexShrink: 1, color: color.white },
});
