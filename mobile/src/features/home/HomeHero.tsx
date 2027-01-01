// M3-T01.2 and .3: the number of the month on charcoal, with the building beside it. The number leads to
// the KPIs. The pictures are silent: a screen reader reads the number and the words.
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { icons } from "../../ui/icons";
import { border, color, radius, size, space, stroke, text } from "../../ui/theme";
import { useTextSize } from "../../ui/useMotion";
import type { CompanyLook } from "../look/companyLook";
import { HomePress } from "./HomePress";
import { piecesOf, type MonthNumber } from "./monthNumber";
import { PICTURE, PictureScene, pictureView, ProductLayer, smallPictureView } from "./ProductPicture";
import { usePictures } from "./usePictures";

/** From this text size on there is no room beside the building: the picture goes under the number. */
export const STACK_FROM = 1.2;
const FADE_MS = 500;

export type HomeHeroProps = {
  /** null: the phone cannot count, because it does not have all tasks. */
  number: MonthNumber | null;
  period: string;
  userId: string;
  visible: boolean;
  look?: CompanyLook;
  onOpenKpis: () => void;
};

export function HomeHero({ number, period, userId, visible, look = "schach", onOpenKpis }: HomeHeroProps) {
  const { width } = useWindowDimensions();
  const { scale } = useTextSize();
  const { product, changed, paused, canPause, toggle } = usePictures(userId, visible, look);
  const stacked = scale >= STACK_FROM;
  const view = stacked ? smallPictureView(width, look) : pictureView(width);
  const wide = Math.max(1, scale);

  const picture = (
    <View aria-hidden testID="home-picture" style={[styles.picture, { width, height: view.height }]}>
      <PictureScene view={view} look={look} />
      <Animated.View
        key={product.id}
        entering={changed ? FadeIn.duration(FADE_MS) : undefined}
        exiting={FadeOut.duration(FADE_MS)}
        style={StyleSheet.absoluteFill}
      >
        <ProductLayer product={product.id} pieces={piecesOf(number)} view={view} />
      </Animated.View>
    </View>
  );
  const words = (
    <View style={stacked ? styles.wordsAbove : styles.words}>
      <Text style={styles.period}>{period}</Text>
      {number ? (
        <>
          <Text style={styles.number}>
            {number.done}
            <Text style={styles.of}>{` of ${number.total}`}</Text>
          </Text>
          <Text style={[styles.what, stacked ? null : { width: WHAT_WIDTH * wide }]}>tasks finished this month</Text>
        </>
      ) : (
        <Text style={[styles.what, styles.unknown]}>The number of this month needs internet</Text>
      )}
      <View style={styles.link}>
        <Text style={styles.linkWord}>See all KPIs</Text>
        {stacked ? null : <icons.next size={size.buttonIcon} color={color.onBar} strokeWidth={stroke.icon} />}
      </View>
    </View>
  );
  const PauseIcon = paused ? icons.play : icons.pause;
  const label = number
    ? `${number.done} of ${number.total} tasks finished this month, ${period}. See all KPIs`
    : `${period}. The number of this month needs internet. See all KPIs`;

  return (
    <View style={styles.hero}>
      {stacked ? null : <View style={styles.behind}>{picture}</View>}
      <HomePress label={label} onPress={onOpenKpis} testID="home-number" style={stacked ? null : styles.area}>
        {words}
        {stacked ? picture : null}
      </HomePress>
      <View style={stacked ? styles.nameUnder : [styles.nameOver, { width: NAME_WIDTH * wide }]}>
        {canPause ? (
          <HomePress
            label={paused ? "Play the pictures" : "Pause the pictures"}
            onPress={toggle}
            testID="home-pictures"
            style={styles.pause}
          >
            <PauseIcon size={size.buttonIcon} color={color.onBar} strokeWidth={stroke.icon} />
          </HomePress>
        ) : null}
        <Text aria-hidden style={styles.name}>
          {product.name}
        </Text>
      </View>
    </View>
  );
}

const WHAT_WIDTH = 125;
const NAME_WIDTH = 142;

const styles = StyleSheet.create({
  hero: { backgroundColor: color.bar, overflow: "hidden" },
  behind: { position: "absolute", left: 0, top: 0 },
  picture: { overflow: "hidden", pointerEvents: "none" },
  area: { minHeight: PICTURE.height },
  words: { paddingLeft: space.xl, paddingTop: space.snug, maxWidth: "65%", alignItems: "flex-start" },
  wordsAbove: {
    paddingTop: space.lg + space.xxs, // 18 in the design
    paddingHorizontal: space.xl,
    paddingBottom: space.snug,
    alignItems: "flex-start",
  },
  period: { ...text.note, color: color.onBarSub },
  // The design sets this line 6 lower than the number is high. The theme has it whole, so the space is less
  number: { ...text.bigNumber, color: color.onBar, marginTop: 3, marginBottom: -1 },
  of: { ...text.numberOf, letterSpacing: 0 },
  what: { ...text.rowTitle, color: color.onBar },
  unknown: { maxWidth: 160, marginTop: space.snug },
  link: { marginTop: space.md, flexDirection: "row", alignItems: "center", gap: space.snug },
  linkWord: { ...text.label, color: color.onBar, textDecorationLine: "underline", flexShrink: 1 },
  nameOver: {
    position: "absolute",
    left: space.md,
    bottom: space.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  nameUnder: {
    paddingLeft: space.wide,
    paddingRight: space.xl,
    paddingBottom: space.lg + space.xxs,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  pause: {
    width: size.touch,
    height: size.touch,
    borderRadius: radius.pill,
    borderWidth: border.control,
    borderColor: color.photoEdge,
    backgroundColor: color.bar,
    alignItems: "center",
    justifyContent: "center",
  },
  // In the design the lines of the name are 19 apart
  name: { ...text.label, lineHeight: 19, color: color.onBar, flex: 1 },
});
