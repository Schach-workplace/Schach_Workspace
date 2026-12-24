import { ScrollView, StyleSheet, View, type TextStyle } from "react-native";
import { RICH_FORMAT_ACTIONS, type RichFormat } from "../../../../../shared/communication/richText";
import { icons, type AppIcon } from "../../../ui/icons";
import { BarButton } from "./BarButton";

export type FormatRowProps = {
  onFormat: (kind: RichFormat) => void;
  onClose: () => void;
};

// Only Bold and Link have an icon in the design. The others show what they do with letters
const SIGN: Record<RichFormat, { icon?: AppIcon; sign?: string; style?: TextStyle }> = {
  bold: { icon: icons.bold },
  italic: { sign: "I", style: { fontStyle: "italic" } },
  strike: { sign: "S", style: { textDecorationLine: "line-through" } },
  code: { sign: "</>" },
  link: { icon: icons.guestLink },
  bullet: { sign: "\u2022 List" },
  numbered: { sign: "1. List" },
  quote: { sign: "\u201C Quote" },
  code_block: { sign: "Code" },
};

// One row above the message box with all formats, Bold first.
export function FormatRow({ onFormat, onClose }: FormatRowProps) {
  return (
    <View style={styles.row} testID="message-formats">
      <ScrollView
        horizontal
        accessibilityRole="toolbar"
        accessibilityLabel="Formats"
        keyboardShouldPersistTaps="always" // the chosen words stay chosen
        showsHorizontalScrollIndicator={false}
        style={styles.scroll}
        contentContainerStyle={styles.formats}
      >
        {RICH_FORMAT_ACTIONS.map(({ kind, label }) => (
          <BarButton
            key={kind}
            place="bar"
            label={label}
            icon={SIGN[kind].icon}
            sign={SIGN[kind].sign}
            signStyle={SIGN[kind].style}
            onPress={() => onFormat(kind)}
          />
        ))}
      </ScrollView>
      <BarButton place="bar" icon={icons.close} label="Close formats" onPress={onClose} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  scroll: { flex: 1 },
  formats: { alignItems: "center" },
});
