// M9-T10.1: the pictures of a meeting. Two people: the other one large, me small above. More: two beside each
// other, six on a page. The group call has the same pages (GroupStage.tsx), but no raised hand on a tile.
import { useEffect, useRef } from "react";
import { ScrollView, StyleSheet, Text, View, useWindowDimensions, type ScrollViewInstance } from "react-native";
import { icons } from "../../../ui/icons";
import { color, size, space, text } from "../../../ui/theme";
import { IconButton } from "../../../ui/TopBar";
import { useReduceMotion } from "../../../ui/useMotion";
import { pagesOf, type GroupTile } from "../../calls/group/groupModel";
import { MeetingTile, type TileSource } from "./MeetingTile";

export type MeetingStageProps = {
  tiles: readonly GroupTile[]; // in their order, all pages
  source: TileSource;
  page: number;
  onPage: (page: number) => void;
};

export function MeetingStage({ tiles, source, page, onPage }: MeetingStageProps) {
  const { width } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const scroll = useRef<ScrollViewInstance>(null);
  const pages = pagesOf(tiles);
  const now = Math.min(page, pages.length - 1);
  useEffect(() => {
    scroll.current?.scrollTo({ x: now * width, animated: !reduceMotion });
  }, [now, width, reduceMotion]);

  const mine = tiles.find(({ person }) => person.local);
  const other = tiles.find(({ person }) => !person.local);
  if (tiles.length === 2 && mine && other) {
    return (
      <View testID="meeting-one-to-one" style={styles.two}>
        <MeetingTile tile={other} source={source} style={styles.fill} />
        <MeetingTile tile={mine} source={source} own style={styles.mine} />
      </View>
    );
  }

  const drawn = pages.map((some, index) => (
    <View key={index} testID={`meeting-page-${index + 1}`} style={[styles.page, { width }]}>
      {pagesOf(some, some.length > 2 ? 2 : 1).map((row) => (
        <View key={row[0]?.key ?? "empty"} style={styles.row}>
          {row.map((tile) => (
            <MeetingTile key={tile.key} tile={tile} source={source} style={styles.fill} />
          ))}
          {/* The last of an odd number keeps the size of the others */}
          {some.length > 2 && row.length === 1 ? <View style={styles.fill} /> : null}
        </View>
      ))}
    </View>
  ));
  if (pages.length === 1) return <View style={styles.fill}>{drawn}</View>;
  return (
    <View style={styles.fill}>
      <ScrollView
        ref={scroll}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        style={styles.fill}
        onMomentumScrollEnd={(event) => onPage(Math.round(event.nativeEvent.contentOffset.x / width))}
      >
        {drawn}
      </ScrollView>
      <View style={styles.pager}>
        <View style={styles.turn}>
          {now > 0 ? <IconButton icon={icons.previous} label="Previous page" onPress={() => onPage(now - 1)} /> : null}
        </View>
        <Text accessibilityLiveRegion="polite" style={styles.pageWords}>{`Page ${now + 1} of ${pages.length}`}</Text>
        <View style={styles.turn}>
          {now < pages.length - 1 ? <IconButton icon={icons.open} label="Next page" onPress={() => onPage(now + 1)} /> : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  two: { flex: 1, paddingHorizontal: space.md },
  mine: { position: "absolute", top: space.md, right: space.md * 2 },
  page: { flex: 1, paddingHorizontal: space.md, gap: space.sm },
  row: { flex: 1, flexDirection: "row", gap: space.sm },
  pager: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.md },
  turn: { width: size.topBarAction, minHeight: size.topBar },
  pageWords: { ...text.metaStrong, color: color.white, flexShrink: 1, textAlign: "center" },
});
