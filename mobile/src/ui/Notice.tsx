import { useEffect } from "react";
import { AccessibilityInfo, Platform, StyleSheet, Text, View } from "react-native";
import { icons, type AppIcon } from "./icons";
import { color, keepsSize, radius,size, space, stroke, text, tone } from "./theme";
import { TextButton } from "./TextButton";

export type NoticeKind = "grey" | "red" | "green";

const ICON: Record<NoticeKind, AppIcon> = { grey: icons.info, red: icons.missing, green: icons.done };

export type NoticeProps = {
  kind?: NoticeKind; // grey: good to know. red: something is wrong. green: it worked
  icon?: AppIcon;
  text: string; // "The photo did not upload. Check your connection, then try again."
  action?: { label: string; onPress: () => void; spokenLabel?: string };
};

// A soft box inside a page or a sheet. It stays, unlike a Message.
export function Notice({ kind = "grey", icon, text: words, action }: NoticeProps) {
  const [ink, fill] = tone[kind];
  const Icon = icon ?? ICON[kind];
  const wrong = kind === "red";
  useEffect(() => {
    // iOS has no live region
    if (wrong && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(words);
  }, [wrong, words]);
  return (
    <View
      role={wrong ? "alert" : undefined}
      accessibilityLiveRegion={wrong ? "assertive" : "polite"}
      style={[styles.box, { backgroundColor: fill }]}
    >
      <Icon size={size.fieldIcon} color={ink} strokeWidth={stroke.icon} style={keepsSize} />
      <View style={styles.words}>
        <Text style={[styles.text, { color: ink }]}>{words}</Text>
        {action ? (
          <TextButton label={action.label} spokenLabel={action.spokenLabel} onPress={action.onPress} />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.near,
    paddingVertical: space.md,
    paddingHorizontal: space.wide,
    borderRadius: radius.chip,
  },
  words: { flex: 1, alignItems: "flex-start" },
  text: { ...text.noteStrong, color: color.ink },
});
