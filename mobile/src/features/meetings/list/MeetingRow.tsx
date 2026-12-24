import { StyleSheet, Text, View } from "react-native";
import type { MeetingResponse } from "../../../../../shared/communication/meetings";
import { Button } from "../../../ui/Button";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { border, color, space, text } from "../../../ui/theme";
import { IconButton } from "../../../ui/TopBar";
import { answerChoices } from "../meetingWords";
import type { ListMeeting, MeetingFacts } from "./groupMeetings";

export type MeetingRowProps = {
  meeting: ListMeeting;
  facts: MeetingFacts;
  first: boolean;
  opensChat: boolean; // one to one: the row opens the chat with this person
  sending: MeetingResponse | null; // the answer that is on its way
  onOpen: () => void;
  onJoin: () => void;
  onShare?: () => void; // only for a person who may share the link
  onAnswer: (answer: MeetingResponse) => void;
};

const ANSWER_ICON = { accepted: icons.check, tentative: icons.question, declined: icons.close, needs_action: icons.question };
const BOX = 40; // smaller than in other lists: Join needs the room

// M9-T07.2 and .3: one meeting. Join is there only while the meeting is open, "Will you go?" until there is an answer.
export function MeetingRow({ meeting, facts, first, opensChat, sending, onOpen, onJoin, onShare, onAnswer }: MeetingRowProps) {
  const { title, second, oneToOne, join, asks } = facts;
  return (
    <View>
      <ListRow
        testID="meeting-row"
        first={first}
        lead={<IconBox box={BOX} icon={meeting.recurring ? icons.repeat : oneToOne ? icons.oneToOne : icons.people} />}
        title={title}
        second={second}
        spokenLabel={`${opensChat ? "Open chat" : "Details"}, ${title}, ${second}`}
        onPress={onOpen}
        end={
          join ? (
            <View style={styles.end}>
              {onShare ? (
                <IconButton
                  icon={icons.guestLink}
                  label={`Share meeting link, ${title}`}
                  tint={color.ink}
                  onPress={onShare}
                  testID="meeting-share"
                />
              ) : null}
              <Button label="Join" spokenLabel={`Join ${title}`} kind="dark" onPress={onJoin} style={styles.join} testID="meeting-join" />
            </View>
          ) : undefined
        }
      />
      {asks ? (
        <View role="group" accessibilityLabel="Will you go?" style={styles.question}>
          <Text style={styles.ask}>Will you go?</Text>
          <View style={styles.answers}>
            {answerChoices.map(({ answer, label }) => (
              <Button
                key={answer}
                label={label}
                spokenLabel={`${label}, ${title}`}
                icon={ANSWER_ICON[answer]}
                busy={sending === answer}
                onPress={() => onAnswer(answer)}
                testID={`meeting-answer-${answer}`}
              />
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  end: { flexDirection: "row", alignItems: "center", gap: space.xs },
  join: { alignSelf: "center" },
  question: {
    marginTop: -border.line, // lies over the line of the row: the question belongs to it
    paddingHorizontal: space.lg,
    paddingBottom: space.wide,
    gap: space.sm,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  ask: { ...text.label, color: color.ink },
  answers: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
