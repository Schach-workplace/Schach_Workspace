// A section title inside a page that has its own 16 at the sides. The shared title brings the same 16, so without this
// it would stand 32 from the edge and not over its words.
import { StyleSheet, View } from "react-native";
import { SectionTitle, type SectionTitleProps } from "../../ui/SectionTitle";
import { space } from "../../ui/theme";

export function InsetTitle(props: SectionTitleProps) {
  return (
    <View style={styles.edge}>
      <SectionTitle {...props} />
    </View>
  );
}

const styles = StyleSheet.create({
  edge: { marginHorizontal: -space.lg },
});
