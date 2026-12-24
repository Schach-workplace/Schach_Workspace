import { StyleSheet, View } from "react-native";
import { TextButton } from "../../../ui/TextButton";
import { space } from "../../../ui/theme";
import { answersWords } from "./threadWords";

export type ThreadLineProps = { count: number; own: boolean; onOpen: () => void };

// Under a message that has answers: "3 answers". It opens the thread
export function ThreadLine({ count, own, onOpen }: ThreadLineProps) {
  if (count < 1) return null;
  return (
    <View style={[styles.line, own && styles.own]}>
      <TextButton label={answersWords(count)} onPress={onOpen} />
    </View>
  );
}

const styles = StyleSheet.create({
  line: { alignSelf: "flex-start", paddingHorizontal: space.lg },
  own: { alignSelf: "flex-end" },
});
