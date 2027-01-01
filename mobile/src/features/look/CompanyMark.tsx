// The marks and logos of the companies, in the one form that stands on charcoal. The helmet is drawn
// (BrandMark.tsx); KaroTrip gave its logo as a picture, so its two parts are pictures.
import { Image, StyleSheet, Text, View } from "react-native";
import { color, text } from "../../ui/theme";
import { BrandMark } from "../home/BrandMark";
import { SchachLetters } from "./SchachLetters";
import KAROTRIP_LINE from "../../../assets/look/karotrip-line.png";
import KAROTRIP_MARK from "../../../assets/look/karotrip-mark.png";
import WORKSPACE from "../../../assets/look/splash-workspace.png";
import type { CompanyLook } from "./companyLook";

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

/**
 * The app's own mark and name: the first picture of the phone before a company is known, and no company in it
 * (owner, 1 January 2027). app.config.ts gives the phone the same file in the same size, so nothing jumps.
 */
export function AppMark({ onDrawn }: { onDrawn?: () => void }) {
  return <Image source={WORKSPACE} fadeDuration={0} onLoad={onDrawn} style={styles.appMark} testID="app-mark" />;
}

/** What the logo has besides its mark, in the frame of the whole logo. */
export function LogoLetters({ look, width }: { look: CompanyLook; width: number }) {
  if (look === "schach") return <SchachLetters width={width} />;
  return <Image source={KAROTRIP_LINE} fadeDuration={0} style={{ width, height: width / KAROTRIP_LOGO_RATIO }} />;
}

/** Before somebody signs in the app shows its own name and no company (owner, 1 January 2027). */
export function AppName() {
  return (
    <Text maxFontSizeMultiplier={APP_NAME_GROWS} style={styles.appName} testID="app-name">
      Workspace
    </Text>
  );
}

/** It stands like a logo and is large already: with 200% text the whole word must still fit in a phone of 360. */
const APP_NAME_GROWS = 1.4;

const styles = StyleSheet.create({
  appMark: { width: 160, height: 160 }, // imageWidth of the splash in app.config.ts
  appName: { ...text.appName, color: color.onBar, textAlign: "center" },
});
