// M11-T26.2: the status of a request from chat: shape, colour and word. It takes the shapes that the app has already.
import { StyleSheet, Text, View } from "react-native";
import { statusLook, type StatusName } from "../../ui/StatusBox";
import { size, space, stroke, text, tone } from "../../ui/theme";

type Look = { of: StatusName; word: string };
const LOOK: Record<string, Look | undefined> = {
  open: { of: "waiting", word: "Open" },
  assigned: { of: "inProgress", word: "With a person" },
  resolved: { of: "done", word: "Done" },
  cancelled: { of: "cancelled", word: "Cancelled" },
};
const NOT_KNOWN: Look = { of: "backlog", word: "Not known" };
const lookOf = (state: string) => LOOK[state] ?? NOT_KNOWN;
export const chatStatusWord = (state: string) => lookOf(state).word;

export function ChatRequestStatus({ state }: { state: string }) {
  const { of, word } = lookOf(state);
  const { icon: Icon, tone: name } = statusLook[of];
  const [ink] = tone[name];
  return (
    <View style={styles.pair}>
      <View aria-hidden>
        <Icon size={size.metaIcon} color={ink} strokeWidth={stroke.icon} />
      </View>
      <Text style={[styles.word, { color: ink }]}>{word}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: "row", alignItems: "center", gap: space.snug, flexShrink: 1 },
  word: { ...text.metaStrong, flexShrink: 1 },
});
