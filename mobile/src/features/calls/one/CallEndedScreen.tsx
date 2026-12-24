// M8-T07.1: the page after a call: who, how it ended, and what the person can do now.
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "../../../ui/Button";
import { CallerCard, type CallPerson } from "../../../ui/CallerCard";
import { icons } from "../../../ui/icons";
import { space } from "../../../ui/theme";
import type { CallEnding } from "../engine/callEnding";
import { firstName } from "../parts/callTime";
import { callResult } from "./callResult";

export type CallEndedScreenProps = {
  person: CallPerson;
  ending: CallEnding;
  /** "4:12". "" when nobody talked or the time is not known. */
  talked: string;
  /** Left out: this person may not call here. */
  onCallAgain?: () => void;
  /** The new call is on its way. */
  starting?: boolean;
  /** Left out: this person may not write here. */
  onMessage?: () => void;
  onClose: () => void;
};

export function CallEndedScreen({ person, ending, talked, onCallAgain, starting = false, onMessage, onClose }: CallEndedScreenProps) {
  const { bottom } = useSafeAreaInsets();
  const result = callResult(ending, firstName(person.name), talked);
  const message = result.message ? onMessage : undefined;
  return (
    <ScrollView testID="call-ended" contentContainerStyle={[styles.page, { paddingBottom: Math.max(bottom, space.xxl) }]}>
      <CallerCard
        kind="ended"
        person={person}
        icon={result.icon}
        problem={result.problem}
        state={result.title}
        detail={result.sentence || undefined}
      />
      <View style={styles.space} />
      <View style={styles.buttons}>
        {result.again && onCallAgain ? (
          <Button
            kind="primary"
            icon={icons.call}
            label="Call again"
            busy={starting}
            busyLabel="Calling…"
            onPress={onCallAgain}
            testID="call-again"
          />
        ) : null}
        {message ? (
          <Button kind="onDark" icon={icons.chat} label="Send a message" onPress={message} testID="call-message" />
        ) : (
          <Button kind="onDark" icon={icons.close} label="Close" onPress={onClose} testID="call-close" />
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, paddingTop: space.xxl * 4 + space.lg, paddingHorizontal: space.block },
  space: { flexGrow: 1, minHeight: space.block },
  buttons: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: space.near },
});
