import { StyleSheet, Text, View } from "react-native";
import { Avatar } from "../../../ui/Avatar";
import { icons } from "../../../ui/icons";
import { avatar, color, radius, stroke, text } from "../../../ui/theme";
import type { ChatPicture } from "./chatRows";

export type ChatMarkProps = { picture: ChatPicture; name: string };

const ICON_SIZE = 26;
// The circle does not grow with the text, so a sign in it stops before the edge
const LARGEST_SIGN = 1.3;

// The round picture of a chat (G-CHAT-D06). It only decorates: the name stands beside it.
export function ChatMark({ picture, name }: ChatMarkProps) {
  if (picture.type === "person") return <Avatar person={{ id: picture.id, name }} size={avatar.list} decorative />;
  const Icon = picture.type === "project" ? icons.place : icons.people;
  return (
    <View aria-hidden testID={`chat-mark-${picture.type}`} style={styles.circle}>
      {picture.type === "emoji" ? (
        <Text numberOfLines={1} maxFontSizeMultiplier={LARGEST_SIGN} style={styles.emoji}>
          {picture.emoji}
        </Text>
      ) : picture.type === "channel" ? (
        <Text maxFontSizeMultiplier={LARGEST_SIGN} style={styles.sign}>
          #
        </Text>
      ) : (
        <Icon size={ICON_SIZE} color={color.ink} strokeWidth={stroke.icon} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    width: avatar.list,
    height: avatar.list,
    borderRadius: radius.pill,
    backgroundColor: color.soft,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  sign: { ...text.detailName, color: color.ink },
  emoji: text.emojiReaction,
});
