// M9-T11.2: the people under a shared screen: two beside each other, more in a row that moves sideways.
import { ScrollView, StyleSheet, View } from "react-native";
import { space } from "../../../ui/theme";
import type { GroupTile } from "../../calls/group/groupModel";
import { MeetingTile, type TileSource } from "./MeetingTile";

export type SmallTilesProps = { tiles: readonly GroupTile[]; source: TileSource };

export function SmallTiles({ tiles, source }: SmallTilesProps) {
  if (tiles.length <= 2) {
    return (
      <View testID="meeting-small-tiles" style={[styles.row, styles.two]}>
        {tiles.map((tile) => (
          <MeetingTile key={tile.key} tile={tile} source={source} small style={styles.half} />
        ))}
      </View>
    );
  }
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      testID="meeting-small-tiles"
      style={styles.strip}
      contentContainerStyle={styles.row}
    >
      {tiles.map((tile) => (
        <MeetingTile key={tile.key} tile={tile} source={source} small style={styles.one} />
      ))}
    </ScrollView>
  );
}

const TILE_WIDTH = 124;
const TILE_HEIGHT = 182;
const HALF_HEIGHT = 190;

const styles = StyleSheet.create({
  strip: { flexGrow: 0, height: TILE_HEIGHT, maxHeight: "100%" },
  row: { flexDirection: "row", gap: space.sm, paddingHorizontal: space.md },
  two: { height: HALF_HEIGHT, maxHeight: "100%" },
  one: { width: TILE_WIDTH },
  half: { flex: 1 },
});
