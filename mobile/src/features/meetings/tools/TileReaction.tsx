// No drawing: follows VideoCallNotice (the dark sign on a picture)
// M9-T13.3: the emoji over the tile of the person who sent it, for 5 seconds.
import { StyleSheet, Text, View } from "react-native";
import { meetingReactionName, type MeetingReaction } from "../../../../../shared/communication/meetingLive";
import { color, noticeShadow, radius, space, text } from "../../../ui/theme";

/** The newest reaction of one person. A guest has no user ID, only a name. */
export function reactionOf(
  reactions: readonly MeetingReaction[],
  person: { mine?: boolean; userId?: string; guestName?: string },
): MeetingReaction | undefined {
  return reactions.findLast((one) => {
    if (person.mine || one.mine) return one.mine && person.mine;
    return person.userId ? one.userId === person.userId : one.guest && one.name === person.guestName;
  });
}

export type TileReactionProps = { reaction: MeetingReaction | undefined };

/** Put it in the same View as the tile, after it. It leaves when the reaction leaves the list of useMeetingLive. */
export function TileReaction({ reaction }: TileReactionProps) {
  return (
    <View pointerEvents="none" accessibilityLiveRegion="polite" style={styles.place}>
      {reaction ? (
        <View
          accessible
          accessibilityLabel={`${reaction.mine ? "You" : reaction.name || "Someone"}: ${meetingReactionName(reaction.emoji)}`}
          testID="tile-reaction"
          style={styles.sign}
        >
          <Text style={text.emojiBig}>{reaction.emoji}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  place: { position: "absolute", top: space.md, right: space.md, zIndex: 5 },
  sign: { padding: space.snug, borderRadius: radius.pill, backgroundColor: color.notice, ...noticeShadow },
});
