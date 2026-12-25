// M9-T10.1: one person on the stage of a meeting, with the raised hand and "connecting" in the corner above.
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import type { TrackReferenceOrPlaceholder } from "@livekit/react-native";
import type { MeetingReaction } from "../../../../../shared/communication/meetingLive";
import { icons } from "../../../ui/icons";
import { color, radius, size, space, stroke, text } from "../../../ui/theme";
import { STATE_WORD, type GroupTile } from "../../calls/group/groupModel";
import { CallTile } from "../../calls/parts/CallTile";
import { TileReaction } from "../tools/TileReaction";

/** What every tile of the meeting needs, from the room. */
export type TileSource = {
  trackOf: (key: string) => TrackReferenceOrPlaceholder | undefined;
  shown: ReadonlySet<string>;
  facing: "user" | "environment";
  /** For the initials on my own tile. */
  myName?: string;
  /** Tiles of people with a raised hand. */
  hands: ReadonlySet<string>;
  /** Left out for a tile that does nothing. */
  onPressOf: (tile: GroupTile) => (() => void) | undefined;
  /** What this person sent in the last seconds. */
  reactionOf?: (tile: GroupTile) => MeetingReaction | undefined;
};

export type MeetingTileProps = {
  tile: GroupTile;
  source: TileSource;
  /** My own picture over the picture of the other person. */
  own?: boolean;
  small?: boolean;
  style?: StyleProp<ViewStyle>;
};

export function MeetingTile({ tile, source, own = false, small = false, style }: MeetingTileProps) {
  const { person, state, key } = tile;
  const word = STATE_WORD[state];
  const hand = source.hands.has(key);
  const id = tile.userId || person.identity;
  return (
    <View style={style}>
      <CallTile
        person={person}
        trackRef={source.trackOf(key)}
        shown={source.shown.has(key)}
        face={{ id, name: (person.local && source.myName) || person.name }}
        facing={source.facing}
        speaking={tile.speaking}
        pinned={tile.pinned}
        weakNetwork={tile.weak}
        tileSize={own ? "own" : small ? "small" : "full"}
        above={own}
        onPress={source.onPressOf(tile)}
        style={own ? undefined : styles.fill}
        testID={person.local ? "meeting-tile-me" : "meeting-tile"}
      />
      {word || hand ? (
        <View pointerEvents="none" style={styles.corner}>
          {hand ? (
            <View accessible accessibilityLabel={`${person.local ? "You" : person.name}, hand raised`} testID="meeting-hand" style={styles.hand}>
              <icons.raiseHand size={size.fieldIcon} color={color.onOrange} strokeWidth={stroke.icon} />
            </View>
          ) : null}
          {word ? <Text style={styles.word}>{word}</Text> : null}
        </View>
      ) : null}
      <TileReaction reaction={source.reactionOf?.(tile)} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  corner: {
    position: "absolute",
    top: space.md,
    left: space.md,
    maxWidth: "85%",
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.xs,
  },
  hand: { padding: space.snug, borderRadius: radius.chip, backgroundColor: color.orange },
  // The same look as the name on the tile
  word: {
    ...text.metaStrong,
    color: color.white,
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
    borderRadius: radius.chip,
    backgroundColor: color.notice,
    overflow: "hidden",
  },
});
