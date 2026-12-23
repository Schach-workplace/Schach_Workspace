import { StyleSheet, Text, View } from "react-native";
import { Button } from "./Button";
import { IconBox } from "./IconBox";
import { icons, type AppIcon } from "./icons";
import { border, color, radius, size, space, text } from "./theme";

export type PermissionCardProps = {
  icon: AppIcon; // the thing that is off: icons.micOff
  title: string; // "Microphone is off for this app"
  detail: string; // "Turn it on in Settings to speak in calls."
  onOpenSettings: () => void;
};

// The phone does not allow something, and only its settings can change that.
export function PermissionCard({ icon, title, detail, onOpenSettings }: PermissionCardProps) {
  return (
    <View style={styles.card}>
      <IconBox icon={icon} of="red" box={size.receiptBox} />
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      <Text style={styles.detail}>{detail}</Text>
      <Button kind="dark" label="Open Settings" icon={icons.settings} onPress={onOpenSettings} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    alignItems: "flex-start",
    gap: space.md,
    padding: space.xl,
    borderWidth: border.control,
    borderColor: color.line,
    borderRadius: radius.card,
    backgroundColor: color.card,
  },
  title: { ...text.sheetTitle, color: color.ink },
  detail: { ...text.longText, color: color.sub },
});
