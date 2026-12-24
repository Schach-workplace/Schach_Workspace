// No drawing: follows MeetingRoom (the lines on charcoal)
// M9-T13.4: under the top bar of the meeting: the room of this person, the time left, the newest message, Go back.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { breakoutPaths, countdownText, parseBreakouts, type BreakoutView } from "../../../../../shared/communication/breakouts";
import { client } from "../../../client";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { groupErrorText } from "./groupWords";
import { useSecondsLeft, type CallBreakouts } from "./useBreakouts";

export type SmallGroupLineProps = {
  company: string;
  /** The page says `told` and `error` in its line of notices. */
  state: Pick<CallBreakouts, "view" | "moving" | "show">;
};

export function SmallGroupLine({ company, state }: SmallGroupLineProps) {
  const { view, moving, show } = state;
  const left = useSecondsLeft(view);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const open = view?.state === "open";
  if (!view || !(open || moving)) return null;

  async function goBack(from: BreakoutView) {
    if (busy) return;
    setBusy(true);
    setProblem("");
    try {
      const path = `/companies/${company}${breakoutPaths.base(from.meetingId, from.occurrenceId)}/return`;
      const next = parseBreakouts(await client.request<unknown>(path, "POST", { generation: from.me.generation }));
      if (next) show(next);
    } catch (e) {
      setProblem(groupErrorText(e, "You could not go back. Try again."));
    } finally {
      setBusy(false);
    }
  }

  const note = open ? view.announcements[0] : undefined;
  const place = view.me.place === "room" ? view.me.roomName : "Main room";
  return (
    <View testID="small-group-line" style={styles.line}>
      <View style={styles.words}>
        <Text accessibilityLiveRegion="polite" style={styles.place}>
          {moving || busy ? "You are being moved…" : place}
        </Text>
        {left !== null && open ? <Text style={styles.more}>{countdownText(left)}</Text> : null}
        {note ? (
          <Text accessibilityLiveRegion="polite" style={styles.more}>
            {note.authorName ? `${note.authorName}: ${note.text}` : note.text}
          </Text>
        ) : null}
        {problem ? (
          <Text accessibilityRole="alert" style={styles.place}>
            {problem}
          </Text>
        ) : null}
      </View>
      {open && view.me.canReturn && !moving && !busy ? (
        <TextButton
          onDark
          label="Go back"
          spokenLabel="Go back to the main room"
          testID="small-group-return"
          onPress={() => void goBack(view)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  line: {
    paddingVertical: space.snug,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space.md,
    backgroundColor: color.barRaised,
  },
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  place: { ...text.metaStrong, color: color.onBar },
  more: { ...text.meta, color: color.onBar },
});
