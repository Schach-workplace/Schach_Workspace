// No drawing: follows ChatOneInCall
// M8-T13.3: takes the place of the microphone button while push to talk is on. The microphone is open only
// while a finger is on it. Letting go, leaving the page and the background close it (pushToTalk.ts).
import { useEffect } from "react";
import { Pressable, Text, View } from "react-native";
import type { PushToTalkController } from "../../../../../shared/communication/huddles";
import { callControlStyles } from "../../../ui/CallControl";
import { icons } from "../../../ui/icons";
import { color, size, stroke } from "../../../ui/theme";

export type HoldToTalkProps = {
  /** useCallMedia().talk, while it is on. */
  talk: Pick<PushToTalkController, "talking" | "press" | "release">;
};

export function HoldToTalk({ talk }: HoldToTalkProps) {
  useEffect(() => () => void talk.release(), [talk]);
  const { talking } = talk;
  const Icon = talking ? icons.speaking : icons.micOff;
  return (
    <Pressable
      onPressIn={() => void talk.press()}
      onPressOut={() => void talk.release()}
      // The finger may move a little while it holds
      pressRetentionOffset={size.callButton}
      accessibilityRole="button"
      accessibilityLabel={talking ? "Talking. Let go to turn the microphone off" : "Mic off. Hold to talk"}
      testID="call-hold-to-talk"
      style={callControlStyles.control}
    >
      <View style={[callControlStyles.circle, { backgroundColor: talking ? color.answer : color.white }]}>
        <Icon size={size.callIcon} color={talking ? color.white : color.ink} strokeWidth={stroke.icon} />
      </View>
      <Text style={callControlStyles.word}>{talking ? "Talking" : "Hold to talk"}</Text>
    </Pressable>
  );
}
