import { StyleSheet, Text, View } from "react-native";
import { StatusBox, statusLook, type StatusName } from "../../ui/StatusBox";
import { StatusWord } from "../../ui/StatusWord";
import { icons } from "../../ui/icons";
import { border, color, messageBadge, radius, size, space, stroke, text, tone } from "../../ui/theme";
import { Part, State } from "./Show";

type Pair = { name: string; ink: string; fill: string; edge?: string };

// The pairs of docs/mobile-design/screens/Colours.html. The numbers are worked out from the theme
const PAIRS: readonly Pair[] = [
  { name: "Main button", ink: color.onOrange, fill: color.orange },
  { name: "Selected tab", ink: color.orange, fill: color.bar },
  { name: "Header text", ink: color.onBar, fill: color.bar },
  { name: "Body text", ink: color.ink, fill: color.card, edge: color.line },
  { name: "Support text", ink: color.sub, fill: color.card, edge: color.line },
  { name: "Text on page", ink: color.sub, fill: color.page, edge: color.line },
  { name: "Field borders", ink: color.control, fill: color.card, edge: color.line },
];
const STATUSES: readonly StatusName[] = ["todo", "inProgress", "review", "approval", "done", "blocked", "late"];

const linear = (part: number) => {
  const share = part / 255;
  return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
};
const light = (hex: string) => {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => linear(parseInt(hex.slice(at, at + 2), 16)));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};
// Contrast of two colours after WCAG: "15.4:1"
const contrast = (one: string, other: string) => {
  const [low = 0, high = 0] = [light(one), light(other)].sort((a, b) => a - b);
  return `${((high + 0.05) / (low + 0.05)).toFixed(1)}:1`;
};

export function ColoursGroup() {
  return (
    <>
      <State id="colours-main" label="Colours" wide>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.headerWords}>
            Orange sits on charcoal and always means you can act
          </Text>
          <View style={styles.main}>
            <Main name="Orange" fill={color.orange} ink={color.onOrange} />
            <Main name="White" fill={color.white} ink={color.ink} />
            <Main name="Charcoal" fill={color.bar} ink={color.onBar} />
          </View>
        </View>
      </State>
      <Part name="Safe pairs">
        <State id="colours-pairs" label="Contrast of words and background" row>
          {PAIRS.map(({ name, ink, fill, edge = fill }) => (
            <View key={name} style={[styles.pair, { backgroundColor: fill, borderColor: edge }]}>
              <Text style={[styles.pairName, { color: ink }]}>{name}</Text>
              <Text style={[text.body, { color: ink }]}>{contrast(ink, fill)}</Text>
            </View>
          ))}
          <View style={[styles.pair, styles.never]}>
            <View style={styles.neverLine}>
              <icons.close size={size.icon} color={color.danger} strokeWidth={stroke.strong} />
              <Text style={[styles.pairName, styles.neverWords]}>Never use</Text>
            </View>
            <Text style={[text.body, styles.neverWords]}>
              {`White and orange together: ${contrast(color.white, color.orange)}`}
            </Text>
          </View>
        </State>
      </Part>
      <Part name="Status">
        <State id="colours-status" label="Shape, colour and word">
          {STATUSES.map((name) => {
            const [ink, fill] = tone[statusLook[name].tone];
            return (
              <View key={name} style={styles.line}>
                <StatusBox of={name} box={size.fileBox} />
                <View style={styles.words}>
                  <StatusWord of={name} large />
                </View>
                <Text style={styles.quiet}>{contrast(ink, fill)}</Text>
              </View>
            );
          })}
        </State>
      </Part>
      <Part name="All colours of the theme">
        <State id="colours-all" label="Name in the theme and value">
          {Object.entries(color).map(([name, value]) => (
            <Swatch key={name} name={name} value={value} />
          ))}
        </State>
        <State id="colours-tone" label="Tones: words and background">
          {Object.entries(tone).map(([name, [ink, fill]]) => (
            <View key={name} style={[styles.tone, { backgroundColor: fill }]}>
              <Text style={[text.rowTitle, { color: ink }]}>{`${name}, ${ink} on ${fill}`}</Text>
            </View>
          ))}
        </State>
        <State id="colours-badge" label="Badge of the message card">
          {Object.entries(messageBadge).map(([name, value]) => (
            <Swatch key={name} name={name} value={value} />
          ))}
        </State>
      </Part>
    </>
  );
}

function Main({ name, fill, ink }: { name: string; fill: string; ink: string }) {
  return (
    <View style={[styles.mainColour, { backgroundColor: fill }]}>
      <Text style={[styles.pairName, { color: ink }]}>{name}</Text>
      <Text style={[text.body, { color: ink }]}>{fill}</Text>
    </View>
  );
}

function Swatch({ name, value }: { name: string; value: string }) {
  return (
    <View style={styles.line}>
      <View style={[styles.swatch, { backgroundColor: value }]} />
      <View style={styles.words}>
        <Text style={styles.name}>{name}</Text>
        <Text style={styles.quiet}>{value}</Text>
      </View>
    </View>
  );
}

const PAIR = 160; // two beside each other on a phone, one with large text

const styles = StyleSheet.create({
  header: { backgroundColor: color.bar, padding: space.lg, gap: space.xl },
  headerWords: { ...text.stateTitle, color: color.onBar },
  main: { borderWidth: border.control, borderColor: color.onBarSub, borderRadius: radius.card, overflow: "hidden" },
  mainColour: { padding: space.xl },
  pair: {
    flexGrow: 1,
    flexBasis: PAIR,
    alignSelf: "stretch",
    gap: space.xs,
    padding: space.lg,
    borderWidth: border.control,
    borderRadius: radius.tile,
  },
  pairName: { ...text.sheetTitle },
  never: { borderColor: color.danger, backgroundColor: color.card },
  neverLine: { flexDirection: "row", alignItems: "center", gap: space.sm },
  neverWords: { color: color.danger, flexShrink: 1 },
  line: { flexDirection: "row", alignItems: "center", gap: space.wide },
  words: { flex: 1 },
  name: { ...text.rowTitle, color: color.ink },
  quiet: { ...text.note, color: color.sub },
  swatch: {
    width: size.fileBox,
    height: size.fileBox,
    borderRadius: radius.field,
    borderWidth: border.line,
    borderColor: color.control,
  },
  tone: { padding: space.lg, borderRadius: radius.field },
});
