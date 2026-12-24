// No drawing: follows ChatOneInCall
// M8-T13.1: the huddle, voice room or stage of a group chat, at the top of the chat. Joining rings nobody.
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { icons } from "../../../ui/icons";
import { color, size, space, stroke, text } from "../../../ui/theme";
import { roomWords, type RoomWordsInput } from "./roomWords";

export type VoiceRoomCardProps = RoomWordsInput & {
  busy: boolean; // this person is on the way in
  onJoin: () => void;
  onMoveHere: () => void;
};

export function VoiceRoomCard({ busy, onJoin, onMoveHere, ...input }: VoiceRoomCardProps) {
  const words = roomWords(input);
  if (!words) return null;
  const { title, text: who, note, action } = words;
  return (
    <Card style={styles.card} testID="voice-room">
      <View style={styles.row}>
        <icons.headset size={size.icon} color={color.ink} strokeWidth={stroke.icon} />
        <View style={styles.words}>
          <Text accessibilityRole="header" style={styles.title}>
            {title}
          </Text>
          <Text accessibilityLiveRegion="polite" style={styles.second}>
            {who}
          </Text>
          {note ? <Text style={styles.second}>{note}</Text> : null}
        </View>
        {action ? (
          <Button
            kind="dark"
            label={action}
            spokenLabel={`${action}, ${title}`}
            busy={busy}
            busyLabel="Joining…"
            onPress={action === "Move here" ? onMoveHere : onJoin}
            testID="voice-room-join"
          />
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: space.md, marginTop: space.sm },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.near, rowGap: space.sm },
  // 160 as in CallLine: with large text the button goes under the words
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  title: { ...text.rowTitle, color: color.ink },
  second: { ...text.meta, color: color.sub },
});
