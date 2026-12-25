// M8-T08.1 and .2: the people of a group call as tiles, two beside each other, six on a page.
import { useEffect, useRef } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
} from "react-native";
import type { TrackReferenceOrPlaceholder } from "@livekit/react-native";
import { icons } from "../../../ui/icons";
import { color, radius, size, space, text } from "../../../ui/theme";
import { IconButton } from "../../../ui/TopBar";
import { useReduceMotion } from "../../../ui/useMotion";
import { VideoTile } from "../../../ui/VideoTile";
import { CallTile } from "../parts/CallTile";
import { pagesOf, STATE_WORD, type GroupTile } from "./groupModel";

export type GroupStageProps = {
  tiles: readonly GroupTile[]; // in their order, all pages
  page: number;
  onPage: (page: number) => void;
  onTile: (tile: GroupTile) => void;
  onOwnTile?: () => void; // turns the camera on or off. Left out in a voice call
  trackOf?: (key: string) => TrackReferenceOrPlaceholder | undefined;
  shown?: ReadonlySet<string>; // the pictures that are received now
  facing?: "user" | "environment";
  myName?: string; // for the initials on my own tile
};

export function GroupStage({ tiles, page, onPage, onTile, onOwnTile, trackOf, shown, facing, myName }: GroupStageProps) {
  const { width } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const scroll = useRef<ScrollViewInstance>(null);
  const pages = pagesOf(tiles);
  const now = Math.min(page, pages.length - 1);

  useEffect(() => {
    scroll.current?.scrollTo({ x: now * width, animated: !reduceMotion });
  }, [now, width, reduceMotion]);

  const drawn = pages.map((some, index) => (
    <View key={index} testID={`group-page-${index + 1}`} style={[styles.page, { width }]}>
      {pagesOf(some, some.length > 2 ? 2 : 1).map((row) => (
        <View key={row[0]?.key ?? "empty"} style={styles.row}>
          {row.map((tile) => (
            <Tile
              key={tile.key}
              tile={tile}
              myName={myName}
              trackRef={trackOf?.(tile.key)}
              shown={!!shown?.has(tile.key)}
              facing={facing}
              onPress={tile.person.local ? onOwnTile : () => onTile(tile)}
            />
          ))}
          {/* The last of an odd number keeps the size of the others */}
          {some.length > 2 && row.length === 1 ? <View style={styles.tile} /> : null}
        </View>
      ))}
    </View>
  ));
  if (pages.length === 1) return <View style={styles.stage}>{drawn}</View>;

  return (
    <View style={styles.stage}>
      <ScrollView
        ref={scroll}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        style={styles.stage}
        onMomentumScrollEnd={(event) => onPage(Math.round(event.nativeEvent.contentOffset.x / width))}
      >
        {drawn}
      </ScrollView>
      <View style={styles.pager}>
        <View style={styles.turn}>
          {now > 0 ? <IconButton icon={icons.previous} label="Previous page" onPress={() => onPage(now - 1)} /> : null}
        </View>
        <Text accessibilityLiveRegion="polite" style={styles.pageWords}>
          {`Page ${now + 1} of ${pages.length}`}
        </Text>
        <View style={styles.turn}>
          {now < pages.length - 1 ? <IconButton icon={icons.open} label="Next page" onPress={() => onPage(now + 1)} /> : null}
        </View>
      </View>
    </View>
  );
}

type TileProps = {
  tile: GroupTile;
  myName?: string;
  trackRef?: TrackReferenceOrPlaceholder;
  shown: boolean;
  facing?: "user" | "environment";
  onPress?: () => void;
};

function Tile({ tile, myName, trackRef, shown, facing, onPress }: TileProps) {
  const { person, state } = tile;
  // The shared tile can say "ringing" by itself. Every other word stands in the corner above
  const word = state === "ringing" ? "" : STATE_WORD[state];
  const id = `group-tile-${tile.userId || person.identity}`;
  return (
    <View style={styles.tile}>
      {state === "ringing" ? (
        <VideoTile person={{ id: tile.userId, name: person.name }} ringing onPress={onPress} style={styles.tile} testID={id} />
      ) : (
        <CallTile
          person={person}
          trackRef={trackRef}
          shown={shown}
          face={{ id: tile.userId || person.identity, name: person.source === "screen_share" ? person.label : (person.local && myName) || person.name }}
          facing={facing}
          speaking={tile.speaking}
          pinned={tile.pinned}
          weakNetwork={tile.weak}
          onPress={onPress}
          style={styles.tile}
          testID={id}
        />
      )}
      {word ? (
        <View pointerEvents="none" style={styles.word}>
          <Text accessibilityLabel={`${person.name}, ${word}`} style={styles.wordText}>
            {word}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1 },
  page: { flex: 1, paddingHorizontal: space.md, gap: space.sm },
  row: { flex: 1, flexDirection: "row", gap: space.sm },
  tile: { flex: 1 },
  // The same look as the name on the tile
  word: {
    position: "absolute",
    top: space.md,
    left: space.md,
    maxWidth: "85%",
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
    borderRadius: radius.chip,
    backgroundColor: color.notice,
  },
  wordText: { ...text.metaStrong, color: color.white },
  pager: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.md },
  turn: { width: size.topBarAction, minHeight: size.topBar },
  pageWords: { ...text.metaStrong, color: color.white, flexShrink: 1, textAlign: "center" },
});
