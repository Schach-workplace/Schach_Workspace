// M9-T09.4: takes the place of the own picture: the person waits, was not let in, or joining is over.
import { StyleSheet, Text, View } from "react-native";
import { CallCircles } from "../../../ui/CallerCard";
import type { AppIcon } from "../../../ui/icons";
import { color, motion, radius, size, space, stroke, text } from "../../../ui/theme";

export type WaitingPartProps = {
  icon: AppIcon;
  title: string; // "Waiting for Rohan to let you in"
  detail: string;
  moving?: boolean; // circles while somebody has to answer
};

export function WaitingPart({ icon: Icon, title, detail, moving = false }: WaitingPartProps) {
  return (
    <View style={styles.part}>
      <View aria-hidden>
        {moving ? <CallCircles box={size.stateCircle} count={3} time={motion.ring} /> : null}
        <View style={styles.circle}>
          <Icon size={size.receiptBox} color={color.white} strokeWidth={stroke.icon} />
        </View>
      </View>
      <View accessibilityLiveRegion="polite" style={styles.words}>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        <Text style={styles.detail}>{detail}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  part: {
    paddingTop: space.xxl * 2,
    paddingBottom: space.xxl,
    paddingHorizontal: space.lg,
    borderRadius: radius.callTile,
    backgroundColor: color.bar,
    alignItems: "center",
    gap: space.xxl,
    overflow: "hidden",
  },
  circle: {
    width: size.stateCircle,
    height: size.stateCircle,
    borderRadius: size.stateCircle / 2,
    backgroundColor: color.sub,
    alignItems: "center",
    justifyContent: "center",
  },
  words: { alignItems: "center", gap: space.sm },
  title: { ...text.stateTitle, color: color.white, textAlign: "center" },
  detail: { ...text.lead, color: color.onBarSub, textAlign: "center" },
});
