// The pinned person in the full place above the controls, and over the whole phone with "Full screen". My own picture
// stays small above it, as with two people. A meeting and a group call show the same.
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { color, radius, space, text } from "../../../ui/theme";
import { IconButton } from "../../../ui/TopBar";
import type { GroupTile } from "../../calls/group/groupModel";
import { MeetingTile, type TileSource } from "./MeetingTile";

/** The person this phone pinned. A shared screen has its own large place (PresentingLayer). */
export const pinnedPerson = (tiles: readonly GroupTile[]): GroupTile | undefined =>
  tiles.find(({ pinned, person }) => pinned && !person.local && person.source === "camera");

export type PinnedLayerProps = {
  tile: GroupTile;
  mine?: GroupTile;
  source: TileSource;
  /** Only the picture, over the whole phone. */
  full: boolean;
  onFull: (full: boolean) => void;
  onUnpin: () => void;
};

export function PinnedLayer({ tile, mine, source, full, onFull, onUnpin }: PinnedLayerProps) {
  const { top } = useSafeAreaInsets();
  return (
    <View testID={full ? "call-pinned-full" : "call-pinned"} style={[styles.fill, !full && styles.layer]}>
      {full ? null : (
        <View style={styles.tools}>
          <Text accessibilityLiveRegion="polite" style={styles.words}>
            Pinned, only for you
          </Text>
          <IconButton icon={icons.fullScreen} label="Full screen" onPress={() => onFull(true)} testID="call-pinned-open-full" />
          <Button kind="onDark" label="Unpin" onPress={onUnpin} testID="call-unpin" />
        </View>
      )}
      <View style={styles.fill}>
        <MeetingTile tile={tile} source={source} style={styles.fill} />
        {mine && !full ? <MeetingTile tile={mine} source={source} own style={styles.mine} /> : null}
      </View>
      {full ? (
        <View style={[styles.close, { top: top + space.sm }]}>
          <IconButton icon={icons.minimise} label="Leave full screen" onPress={() => onFull(false)} testID="call-pinned-leave-full" />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  layer: { gap: space.xs, paddingHorizontal: space.md },
  tools: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: space.xs },
  words: { ...text.rowTitle, color: color.onBar, flexGrow: 1, flexShrink: 1 },
  mine: { position: "absolute", top: space.md, right: space.md },
  close: { position: "absolute", right: space.md, borderRadius: radius.tile, backgroundColor: color.notice },
});
