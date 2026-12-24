import { StyleSheet, Text, View } from "react-native";
import { Avatar } from "../../../ui/Avatar";
import { icons } from "../../../ui/icons";
import { avatar, color, radius, size, stroke, text } from "../../../ui/theme";
import type { ChatPicture } from "./chatPicture";

export type ChatMarkProps = {
  picture: ChatPicture;
  name: string;
  onBar?: boolean; // in the charcoal top bar of a chat
};

const LIST_SIZE = avatar.request; // 48 in Chats.html. avatar.list of the theme is 52
const ICON_SIZE = 26;
// The circle does not grow with the text, so a sign in it stops before the edge
const LARGEST_SIGN = 1.3;

// The round picture of a chat (G-CHAT-D06). It only decorates: the name stands beside it.
export function ChatMark({ picture, name, onBar = false }: ChatMarkProps) {
  if (picture.type === "person")
    return (
      <Avatar
        person={{ id: picture.id, name }}
        size={onBar ? avatar.bar : LIST_SIZE}
        on={onBar ? "bar" : undefined}
        decorative
      />
    );
  const Icon = picture.type === "project" ? icons.place : icons.people;
  return (
    <View aria-hidden testID={`chat-mark-${picture.type}`} style={[styles.circle, onBar && styles.circleOnBar]}>
      {picture.type === "emoji" ? (
        <Text numberOfLines={1} maxFontSizeMultiplier={LARGEST_SIGN} style={styles.emoji}>
          {picture.emoji}
        </Text>
      ) : picture.type === "channel" ? (
        <Text maxFontSizeMultiplier={LARGEST_SIGN} style={[styles.sign, onBar && styles.signOnBar]}>
          #
        </Text>
      ) : (
        <Icon
          size={onBar ? size.fieldIcon : ICON_SIZE}
          color={onBar ? color.onBar : color.ink}
          strokeWidth={stroke.icon}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    width: LIST_SIZE,
    height: LIST_SIZE,
    borderRadius: radius.pill,
    backgroundColor: color.soft,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  circleOnBar: { width: avatar.bar, height: avatar.bar, backgroundColor: color.barRaised },
  sign: { ...text.detailName, color: color.ink },
  signOnBar: { color: color.onBar },
  emoji: text.emojiReaction,
});
