import { StyleSheet, Text, View } from "react-native";
import { TextButton, type TextButtonProps } from "../../ui/TextButton";
import { color, space, text } from "../../ui/theme";

export type HomeTitleProps = {
  title: string;
  link?: Pick<TextButtonProps, "label" | "onPress" | "testID">;
};

// The line above a part of Home. SectionTitle is smaller and closer than the titles in Main.html.
export function HomeTitle({ title, link }: HomeTitleProps) {
  return (
    <View style={styles.line}>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      {link ? <TextButton {...link} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  line: {
    paddingTop: space.block + space.xxs, // 26 in the design
    paddingBottom: space.near,
    paddingHorizontal: space.xl,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: space.md,
  },
  title: { ...text.sheetTitle, color: color.ink, flexShrink: 1 },
});
