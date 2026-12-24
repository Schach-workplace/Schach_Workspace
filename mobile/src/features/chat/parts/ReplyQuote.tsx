import { Pressable, StyleSheet, Text, View } from "react-native";
import { usePressOnce } from "../../../ui/Button";
import { border, color, radius, size, space, text } from "../../../ui/theme";

export type ReplyQuoteProps = {
  name: string; // who wrote the first message
  words: string; // its words in one line, "Photo", or "Message removed"
  own?: boolean; // the quote stands in my own bubble
  onPress?: () => void; // jumps to the first message
  // The whole bubble is one button: it says the quote and offers the jump as an action. A finger can still press here
  silent?: boolean;
};

const nothing = () => undefined;

// The first message in short, on top of the answer. No drawing shows it: it follows G-CHAT-D03
export function ReplyQuote({ name, words, own = false, onPress, silent = false }: ReplyQuoteProps) {
  const jump = usePressOnce(onPress ?? nothing);
  const look = [styles.quote, own && styles.quoteOwn];
  const inside = (
    <>
      <Text style={[styles.name, own && styles.inkOwn]}>{name}</Text>
      <Text numberOfLines={2} style={[styles.words, own && styles.wordsOwn]}>
        {words}
      </Text>
    </>
  );
  if (!onPress) return <View style={look}>{inside}</View>;
  return (
    <Pressable
      onPress={jump}
      {...(silent
        ? { accessible: false, focusable: false }
        : {
            accessibilityRole: "button" as const,
            accessibilityLabel: `Answer to ${name}: ${words}`,
            accessibilityHint: "Goes to that message",
          })}
      testID="reply-quote"
      style={({ pressed }) => [look, pressed && styles.pressed]}
    >
      {inside}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  quote: {
    minHeight: size.touch,
    justifyContent: "center",
    marginVertical: space.xs,
    paddingVertical: space.xs,
    paddingHorizontal: space.near,
    borderLeftWidth: border.callTile,
    borderLeftColor: color.control,
    borderRadius: radius.bubbleCorner,
    backgroundColor: color.page,
  },
  quoteOwn: { backgroundColor: color.barRaised, borderLeftColor: color.onBarSub },
  pressed: { opacity: 0.7 },
  name: { ...text.metaStrong, color: color.ink },
  words: { ...text.meta, color: color.sub },
  inkOwn: { color: color.onBar },
  wordsOwn: { color: color.messageDetail },
});
