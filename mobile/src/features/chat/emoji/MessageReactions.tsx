// M7-T07.5: the reactions of one chosen message: how many there are, the quick row, and the drawer for any other emoji.
// A change shows at once and goes back when the server refuses it (useMessageReactions). Keep this part on the
// page until the answer is there: it tells a failure with the message card.
import { useEffect, useEffectEvent, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { COMMUNICATION_REACTIONS } from "../../../../../shared/communication/reactions";
import { icons } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { border, color, radius, size, space, stroke, text } from "../../../ui/theme";
import { splitSentence } from "../../shell/messages";
import { useMessageReactions } from "../logic/useMessageActions";
import { ReactionSign } from "../parts/ReactionSign";
import { EmojiDrawer } from "./EmojiDrawer";
import { emojiName } from "./emojiData";

export type MessageReactionsProps = {
  root: string; // /companies/{company}/conversations/{chat}
  message: { id: string; revision: number };
  anyEmoji?: boolean; // false: an older server, only its own seven work and there is no plus
};

const QUICK = ["👍", "🙏", "👏", "✅", "❤️", "😂"];
const ALLOWED: readonly string[] = COMMUNICATION_REACTIONS.map(({ emoji }) => emoji);

export function MessageReactions({ root, message, anyEmoji = true }: MessageReactionsProps) {
  const say = useMessage();
  const { reactions, busy, react, loadError, retryLoad, problem } = useMessageReactions(root, message);
  const [all, setAll] = useState(false);
  const Plus = icons.add;

  const tell = useEffectEvent((words: string) => say({ kind: "failed", ...splitSentence(words) }));
  useEffect(() => {
    if (problem) tell(problem);
  }, [problem]);

  function toggle(emoji: string) {
    setAll(false);
    if (busy) return;
    void react(reactions?.find((one) => one.emoji === emoji) ?? { emoji, count: 0, reacted: false });
  }

  if (all) return <EmojiDrawer mode="react" onEmoji={toggle} onClose={() => setAll(false)} />;
  return (
    <View testID="message-reactions" style={styles.box}>
      {loadError ? (
        <Notice kind="red" text={loadError} action={{ label: "Try again", onPress: retryLoad }} />
      ) : reactions?.some(({ count }) => count > 0) ? (
        <View style={styles.now}>
          <ReactionSign reactions={reactions.map(({ emoji, count, reacted }) => ({ emoji, count, mine: reacted }))} />
        </View>
      ) : null}
      <View accessibilityLabel="React" style={styles.row}>
        {(anyEmoji ? QUICK : ALLOWED).map((emoji) => {
          const mine = !!reactions?.find((one) => one.emoji === emoji)?.reacted;
          return (
            <Pressable
              key={emoji}
              onPress={() => toggle(emoji)}
              accessibilityRole="button"
              accessibilityLabel={mine ? `Take away your ${emojiName(emoji)}` : `React with ${emojiName(emoji)}`}
              aria-selected={mine}
              style={({ pressed }) => [styles.key, mine && styles.mine, pressed && styles.pressed]}
            >
              <Text style={text.emojiReaction}>{emoji}</Text>
            </Pressable>
          );
        })}
        {anyEmoji ? (
          <Pressable
            onPress={() => setAll(true)}
            accessibilityRole="button"
            accessibilityLabel="More emoji"
            testID="reaction-more"
            style={({ pressed }) => [styles.key, pressed && styles.pressed]}
          >
            <Plus size={size.icon} color={color.ink} strokeWidth={stroke.icon} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const KEY_WIDTH = 44; // 48 in the design; seven of them must fit on 360

const styles = StyleSheet.create({
  box: {
    paddingVertical: space.snug,
    paddingHorizontal: space.md,
    gap: space.sm,
    borderTopWidth: border.line,
    borderTopColor: color.line,
    backgroundColor: color.card,
  },
  now: { paddingTop: space.md, alignItems: "flex-start" },
  row: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: space.snug },
  key: {
    minWidth: KEY_WIDTH,
    minHeight: size.floating,
    borderWidth: border.control,
    borderColor: color.soft,
    borderRadius: radius.pill,
    backgroundColor: color.soft,
    alignItems: "center",
    justifyContent: "center",
  },
  mine: { borderColor: color.ink },
  pressed: { backgroundColor: color.track },
});
