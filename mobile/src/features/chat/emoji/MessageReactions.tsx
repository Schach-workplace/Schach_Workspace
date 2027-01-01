// M7-T07.5: reacting to one chosen message. The quick signs float over the message, as in WhatsApp (owner, 1 January
// 2027). The plus opens the drawer for any other emoji in the place of the keyboard.
// Keep these parts on the page until the answer is there: they tell a failure with the message card.
import { useEffect, useEffectEvent, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { COMMUNICATION_REACTIONS, type ReactionSummary } from "../../../../../shared/communication/reactions";
import { icons } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { border, color, floatingShadow, radius, size, space, stroke, text } from "../../../ui/theme";
import { splitSentence } from "../../shell/messages";
import { useMessageReactions } from "../logic/useMessageActions";
import { EmojiDrawer } from "./EmojiDrawer";
import { emojiName } from "./emojiData";

export type MessageReactionsProps = {
  root: string; // /companies/{company}/conversations/{chat}
  message: { id: string; revision: number; reactions?: readonly ReactionSummary[] };
  onDone: () => void; // the server has it
};

export const QUICK = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
const ALLOWED: readonly string[] = COMMUNICATION_REACTIONS.map(({ emoji }) => emoji);

// Away as soon as one is chosen. A refusal brings it back and says why
function useReacting({ root, message, onDone }: MessageReactionsProps) {
  const say = useMessage();
  const { reactions, react, problem } = useMessageReactions(root, message);
  const [sent, setSent] = useState(false);
  const known = reactions ?? message.reactions;

  const tell = useEffectEvent((words: string) => say({ kind: "failed", ...splitSentence(words) }));
  useEffect(() => {
    if (problem) tell(problem);
  }, [problem]);

  return {
    sent,
    isMine: (emoji: string) => !!known?.find((one) => one.emoji === emoji)?.reacted,
    toggle(emoji: string) {
      if (sent) return;
      setSent(true);
      void react(known?.find((one) => one.emoji === emoji) ?? { emoji, count: 0, reacted: false }).then(
        (taken) => (taken ? onDone() : setSent(false)),
      );
    },
  };
}

export function MessageReactions({
  anyEmoji = true,
  onMore,
  ...props
}: MessageReactionsProps & {
  anyEmoji?: boolean; // false: an older server, only its own seven work and there is no plus
  onMore: () => void;
}) {
  const { sent, isMine, toggle } = useReacting(props);
  const Plus = icons.add;
  if (sent) return null;
  return (
    <View testID="message-reactions" accessibilityLabel="React" style={styles.bubble}>
      {(anyEmoji ? QUICK : ALLOWED).map((emoji) => {
        const mine = isMine(emoji);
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
          onPress={onMore}
          accessibilityRole="button"
          accessibilityLabel="More emoji"
          testID="reaction-more"
          style={({ pressed }) => [styles.key, styles.more, pressed && styles.pressed]}
        >
          <Plus size={size.icon} color={color.ink} strokeWidth={stroke.icon} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Any other emoji. */
export function ReactionDrawer({ onClose, ...props }: MessageReactionsProps & { onClose: () => void }) {
  const { sent, toggle } = useReacting(props);
  return sent ? null : <EmojiDrawer mode="react" onEmoji={toggle} onClose={onClose} />;
}

const styles = StyleSheet.create({
  bubble: {
    flexDirection: "row",
    flexWrap: "wrap",
    padding: space.xs,
    borderWidth: border.line,
    borderColor: color.line,
    borderRadius: radius.pill,
    backgroundColor: color.card,
    ...floatingShadow,
  },
  key: {
    minWidth: size.touch,
    minHeight: size.touch,
    borderWidth: border.control,
    borderColor: color.card,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  mine: { borderColor: color.ink, backgroundColor: color.soft },
  more: { backgroundColor: color.soft },
  pressed: { backgroundColor: color.track },
});
