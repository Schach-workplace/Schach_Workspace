import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../../ui/Button";
import { icons, type AppIcon } from "../../../ui/icons";
import { color, size, space, stroke, text } from "../../../ui/theme";
import { BarButton } from "./BarButton";

export type ReplyLineProps = {
  icon: AppIcon;
  title: string; // "Answer to Aditi Rao", "Change your message", "Not sent"
  words?: string;
  closeLabel?: string; // spoken name of the X
  onClose?: () => void;
  action?: { label: string; onPress: () => void }; // a button with words, instead of the X
};

// The line above the message box: which message is answered or changed, or that the last one is not sent.
export function ReplyLine({ icon: Icon, title, words, closeLabel = "Close", onClose, action }: ReplyLineProps) {
  return (
    <View style={styles.line} testID="message-line">
      <Icon size={size.buttonIcon} color={color.onBarSub} strokeWidth={stroke.icon} />
      <View accessible accessibilityLabel={[title, words].filter(Boolean).join(". ")} style={styles.words}>
        <Text style={styles.title}>{title}</Text>
        {words ? (
          <Text numberOfLines={2} style={styles.detail}>
            {words}
          </Text>
        ) : null}
      </View>
      {action ? (
        <Button kind="onDark" label={action.label} onPress={action.onPress} />
      ) : onClose ? (
        <BarButton place="bar" icon={icons.close} label={closeLabel} onPress={onClose} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  line: {
    minHeight: size.composer,
    paddingLeft: space.md,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.near,
  },
  // 160: with large text the button goes under the words
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 160, minWidth: 0 },
  title: { ...text.metaStrong, color: color.onBar },
  detail: { ...text.meta, color: color.messageDetail },
});
