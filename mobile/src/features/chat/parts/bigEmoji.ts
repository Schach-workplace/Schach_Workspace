// One to three emoji alone are shown big and without a bubble.
//
// The ranges are written out: not every JavaScript engine of a phone knows \p{Extended_Pictographic},
// and an unknown name in a pattern stops the whole app.
const SKIN = "[\\u{1F3FB}-\\u{1F3FF}]";
const PICTURE =
  "[\\u{1F004}\\u{1F0CF}\\u{1F18E}\\u{1F191}-\\u{1F19A}\\u{1F201}-\\u{1F251}\\u{1F300}-\\u{1F64F}" +
  "\\u{1F680}-\\u{1F6FF}\\u{1F7E0}-\\u{1F7F0}\\u{1F900}-\\u{1F9FF}\\u{1FA70}-\\u{1FAFF}]";
// Older signs that phones draw as an emoji without being asked
const OLD_PICTURE =
  "[\\u231A\\u231B\\u23E9-\\u23EC\\u23F0\\u23F3\\u25FD\\u25FE\\u2614\\u2615\\u2648-\\u2653\\u267F\\u2693\\u26A1" +
  "\\u26AA\\u26AB\\u26BD\\u26BE\\u26C4\\u26C5\\u26CE\\u26D4\\u26EA\\u26F2\\u26F3\\u26F5\\u26FA\\u26FD\\u2705\\u270A" +
  "\\u270B\\u2728\\u274C\\u274E\\u2753-\\u2755\\u2757\\u2795-\\u2797\\u27B0\\u27BF\\u2B1B\\u2B1C\\u2B50\\u2B55]";
// All other old signs, such as a heart or a victory hand, are an emoji only with the picture mark or a skin colour
const SIGN = "[\\u00A9\\u00AE\\u203C\\u2049\\u2122\\u2139\\u2190-\\u2BFF\\u3030\\u303D\\u3297\\u3299\\u{1F170}-\\u{1F17F}]";

const FACE = `(?:(?:${PICTURE}|${OLD_PICTURE})\\uFE0F?${SKIN}?|${SIGN}(?:\\uFE0F${SKIN}?|${SKIN}))`;
// After the joining mark the picture mark may be missing
const JOINED = `(?:\\u200D(?:${FACE}|${SIGN}))*`;
const FLAG = "[\\u{1F1E6}-\\u{1F1FF}]{2}";
const LAND = "\\u{1F3F4}[\\u{E0020}-\\u{E007F}]+"; // England, Scotland, Wales
const KEY = "[0-9#*]\\uFE0F?\\u20E3";

const FEW = new RegExp(`^(?:\\s*(?:${LAND}|${FLAG}|${KEY}|${FACE}${JOINED})){1,3}\\s*$`, "u");
const LONGEST = 120; // three families with skin colours are shorter

export function isBigEmoji(body: string): boolean {
  return body.length <= LONGEST && FEW.test(body);
}
