// The marks and logos of the companies, in the one form that stands on charcoal. The helmet is drawn
// (BrandMark.tsx); KaroTrip gave its logo as a picture, so its two parts are pictures.
import { Image, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { border, color, space } from "../../ui/theme";
import { BrandMark } from "../home/BrandMark";
import { ENGINEERS, NAME, NAME_ROUND, NAME_WIDTH, SchachLetters } from "./SchachLetters";
import KAROTRIP_LINE from "../../../assets/look/karotrip-line.png";
import KAROTRIP_MARK from "../../../assets/look/karotrip-mark.png";
import { LOOK_NAMES, type CompanyLook } from "./companyLook";

const HELMET_RATIO = 293 / 435;
/** Karo and Trip together (owner: never only "Trip"). It is wide, so it is lower than a helmet of the same weight. */
const KAROTRIP_RATIO = 2.0624;
const KAROTRIP_WIDER = 64 / 46;
/** The whole logo with "dare to dream". The mark is its upper part, over the full width. */
export const KAROTRIP_LOGO_RATIO = 1.5772;

/** The size of a mark that has the weight of a helmet of this height. */
export function markBox(look: CompanyLook, helmet: number): { width: number; height: number } {
  if (look === "schach") return { width: helmet * HELMET_RATIO, height: helmet };
  const width = helmet * KAROTRIP_WIDER;
  return { width, height: width / KAROTRIP_RATIO };
}

/** Silent: the place that shows it says the name. */
export function CompanyMark({ look, onDrawn, ...size }: {
  look: CompanyLook;
  /** A picture from a file is there a moment later than its place. */
  onDrawn?: () => void;
} & ({ height: number } | { width: number })) {
  // With a height both companies get the weight of a helmet of that height; with a width exactly that width.
  const box =
    "height" in size
      ? markBox(look, size.height)
      : { width: size.width, height: size.width / (look === "schach" ? HELMET_RATIO : KAROTRIP_RATIO) };
  if (look === "schach")
    return (
      <View onLayout={onDrawn}>
        <BrandMark height={box.height} />
      </View>
    );
  return <Image source={KAROTRIP_MARK} style={box} fadeDuration={0} onLoad={onDrawn} testID="mark-karotrip" />;
}

/** Both marks side by side: the first picture of the phone before a company is known (splash-both.png). */
export const BOTH_MARKS = { helmet: 40, karotrip: 96, gap: 16 } as const;
export function BothMarks({ onDrawn }: { onDrawn?: () => void }) {
  return (
    <View style={styles.marks} testID="both-marks">
      <BrandMark height={BOTH_MARKS.helmet / HELMET_RATIO} />
      <Image
        source={KAROTRIP_MARK}
        fadeDuration={0}
        onLoad={onDrawn}
        style={{ width: BOTH_MARKS.karotrip, height: BOTH_MARKS.karotrip / KAROTRIP_RATIO }}
      />
    </View>
  );
}

/** What the logo has besides its mark, in the frame of the whole logo. */
export function LogoLetters({ look, width }: { look: CompanyLook; width: number }) {
  if (look === "schach") return <SchachLetters width={width} />;
  return <Image source={KAROTRIP_LINE} fadeDuration={0} style={{ width, height: width / KAROTRIP_LOGO_RATIO }} />;
}

/** Sign in belongs to both companies. */
export function BothLogos() {
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`${LOOK_NAMES.schach} and ${LOOK_NAMES.karotrip}`}
      style={styles.logos}
      testID="both-logos"
    >
      <Svg width={BOTH_LOGOS.schach} height={(BOTH_LOGOS.schach * 435) / 1500} viewBox="0 0 1500 435">
        <Path d={BrandMark.shape} fill={color.orange} />
        <Path d={NAME} fill={color.onBar} fillRule="evenodd" />
        <Path d={NAME_ROUND} fill="none" stroke={color.onBar} strokeWidth={NAME_WIDTH} />
        <Path d="M355 253h1130v9.5h-1130z" fill={color.onBar} />
        <Path d={ENGINEERS} transform="scale(5)" fill={color.onBar} fillRule="evenodd" />
      </Svg>
      <View style={styles.between} />
      <View>
        <LogoLetters look="karotrip" width={BOTH_LOGOS.karotrip} />
        <Image
          source={KAROTRIP_MARK}
          fadeDuration={0}
          style={[styles.over, { width: BOTH_LOGOS.karotrip, height: BOTH_LOGOS.karotrip / KAROTRIP_RATIO }]}
        />
      </View>
    </View>
  );
}

/** As high as the one logo was (78), so that nothing under it moves. */
export const BOTH_LOGOS = { schach: 156, karotrip: 116, height: 78 } as const;

const styles = StyleSheet.create({
  over: { position: "absolute", left: 0, top: 0 },
  marks: { flexDirection: "row", alignItems: "center", gap: BOTH_MARKS.gap },
  logos: { height: BOTH_LOGOS.height, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.lg },
  between: { width: border.line, height: 44, backgroundColor: color.onBarSub },
});
