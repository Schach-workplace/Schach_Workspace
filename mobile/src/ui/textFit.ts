// Text in a box that does not grow: a circle with letters, the word of a tab, the number in a badge.
import { Platform } from "react-native";

// A phone stops the text by itself with maxFontSizeMultiplier. A browser does not know that rule and
// always draws the text as large as the person chose. There the font size is made smaller by this much.
export function browserFit(scale: number, largest: number): number {
  return Platform.OS === "web" && scale > largest ? largest / scale : 1;
}
