import { StyleSheet, View } from "react-native";
import type { AppIcon } from "./icons";
import { size, stroke, tone } from "./theme";

export type Tone = keyof typeof tone;

export type IconBoxProps = {
  icon: AppIcon;
  of?: Tone;
  box?: number; // 40, 44, 48 or 52
};

// Icon in a soft square. It only decorates: the words beside it say the same.
export function IconBox({ icon: Icon, of = "grey", box = size.iconBox }: IconBoxProps) {
  const [ink, fill] = tone[of];
  return (
    <View aria-hidden style={[styles.box, { width: box, height: box, borderRadius: box / 4, backgroundColor: fill }]}>
      {/* 0.56 gives the 22, 25, 27 and 29 of the design */}
      <Icon size={Math.round(box * 0.56)} color={ink} strokeWidth={stroke.icon} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexShrink: 0, alignItems: "center", justifyContent: "center" },
});
