// M9-T05.3: the own answer, for one date or for all dates of a series (G-MEET-C09).
import { useState } from "react";
import { View } from "react-native";
import type { MeetingResponse } from "../../../../shared/communication/meetings";
import { icons } from "../../ui/icons";
import { MenuRow } from "../../ui/MenuRow";
import { RadioRow } from "../../ui/RadioRow";
import { Sheet } from "../../ui/Sheet";
import { answerChoices, answerWords } from "./meetingWords";

export type AnswerSheetProps = {
  answer: MeetingResponse;
  when: string; // of this date: "Today, 4:30 to 5:00 pm"
  recurring: boolean;
  busy: boolean;
  onAnswer: (answer: MeetingResponse, allDates: boolean) => void;
  onClose: () => void;
};

/** Mounted only while it is open. */
export function AnswerSheet({ answer, when, recurring, busy, onAnswer, onClose }: AnswerSheetProps) {
  const [chosen, setChosen] = useState<MeetingResponse | null>(null);
  if (chosen && recurring)
    return (
      <Sheet open title="Which dates?" busy={busy} onClose={onClose}>
        <MenuRow
          icon={icons.date}
          label="Only this date"
          detail={when}
          testID="meeting-answer-one"
          onPress={() => onAnswer(chosen, false)}
        />
        <MenuRow
          icon={icons.repeat}
          label="All dates"
          detail="Every date of this meeting"
          testID="meeting-answer-all"
          onPress={() => onAnswer(chosen, true)}
        />
      </Sheet>
    );
  return (
    <Sheet open title="Will you go?" busy={busy} onClose={onClose}>
      <View accessibilityRole="radiogroup" accessibilityLabel="Will you go?">
        {answerChoices.map((one) => (
          <RadioRow
            key={one.answer}
            label={one.label}
            detail={answerWords[one.answer] === one.label ? undefined : answerWords[one.answer]}
            selected={(chosen ?? answer) === one.answer}
            onPress={() => {
              setChosen(one.answer);
              if (!recurring) onAnswer(one.answer, false);
            }}
          />
        ))}
      </View>
    </Sheet>
  );
}
