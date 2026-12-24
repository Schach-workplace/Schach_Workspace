// M9-T14.2: somebody asks to join: who it is, Reject and Approve. It lies over the meeting under the top bar. While
// a screen is shared it is smaller and lies at the bottom, so that the shared screen stays free.
// Put it last into the View under the top bar of the meeting.
import { useEffect, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { Avatar } from "../../../ui/Avatar";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { TextButton } from "../../../ui/TextButton";
import { avatar, color, motion, panelShadow, radius, space, text } from "../../../ui/theme";
import { useReduceMotion, useTextSize } from "../../../ui/useMotion";
import { lobbyWords } from "../meetingWords";
import type { useKnocks } from "./useKnocks";

export type KnockCardProps = {
  asking: ReturnType<typeof useKnocks>;
  presenting?: boolean; // a screen is shared, by anybody
  onSeats: () => void; // the meeting is full: the row with the number of seats
  onSeeAll: () => void; // everybody who waits: the sheet People
};

export function KnockCard({ asking, presenting = false, onSeats, onSeeAll }: KnockCardProps) {
  const { knocks, open, problem, sending, approve, reject, turnOffCaptions } = asking;
  const { large } = useTextSize();
  const reduceMotion = useReduceMotion();
  const [first] = knocks;
  // While an answer is on its way the card stays with that person
  const knock = knocks.find(({ key }) => key === (sending?.key ?? problem?.key)) ?? first;
  const shown = open && knock ? knock.key : "";
  const words = knock ? `${knock.name} wants to join` : "";
  const more = knocks.length - 1;

  // iPhones know no live region
  useEffect(() => {
    if (shown && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(words);
  }, [shown, words]);

  if (!open || !knock) return null;
  const about = problem?.key === knock.key ? problem : null;
  const busy = sending?.key === knock.key ? sending.answer : undefined;
  const side = large ? styles.wide : styles.approve;
  return (
    <Arriving key={knock.key} still={reduceMotion} style={[styles.card, presenting ? styles.low : styles.high]}>
      <View role="alert" accessibilityLiveRegion="assertive" style={styles.who}>
        {presenting ? null : (
          <Avatar person={{ id: knock.entry.id, name: knock.name }} size={avatar.request} decorative />
        )}
        <View style={styles.words}>
          <Text style={styles.name}>{words}</Text>
          <Text style={styles.second}>{about ? about.text : knock.second}</Text>
        </View>
      </View>
      <View style={[styles.buttons, large && styles.stacked]}>
        <Button
          label={lobbyWords.refuse}
          spokenLabel={`${lobbyWords.refuse} ${knock.name}`}
          icon={icons.rejectPerson}
          busy={busy === "reject"}
          onPress={() => reject(knock)}
          style={large ? styles.wide : styles.reject}
          testID="knock-reject"
        />
        {about?.next === "captions" ? (
          <Button
            kind="dark"
            label="Turn off and approve"
            spokenLabel={`Turn off captions and approve ${knock.name}`}
            busy={busy === "admit"}
            onPress={() => turnOffCaptions(knock)}
            style={side}
            testID="knock-captions-off"
          />
        ) : about?.next === "seats" ? (
          <Button kind="dark" label="Add seats" icon={icons.people} onPress={onSeats} style={side} testID="knock-seats" />
        ) : (
          <Button
            kind="dark"
            label={lobbyWords.letIn}
            spokenLabel={`${lobbyWords.letIn} ${knock.name}`}
            icon={icons.reviewer}
            busy={busy === "admit"}
            onPress={() => approve(knock)}
            style={side}
            testID="knock-approve"
          />
        )}
      </View>
      {more > 0 ? (
        <TextButton
          label={`${more} more ${more === 1 ? "person is" : "people are"} waiting`}
          onPress={onSeeAll}
          style={styles.more}
          testID="knock-more"
        />
      ) : null}
    </Arriving>
  );
}

type ArrivingProps = { still: boolean; style: StyleProp<ViewStyle>; children: ReactNode };

/** The movement of a message card. */
function Arriving({ still, style, children }: ArrivingProps) {
  const [arrived] = useState(() => new Animated.Value(still ? 1 : 0));
  useEffect(() => {
    if (still) {
      arrived.setValue(1);
      return;
    }
    const come = Animated.timing(arrived, {
      toValue: 1,
      duration: motion.message,
      easing: Easing.bezier(...motion.arrive),
      useNativeDriver: true,
    });
    come.start();
    return () => come.stop();
  }, [arrived, still]);
  const between = (from: number, to: number) => arrived.interpolate({ inputRange: [0, 1], outputRange: [from, to] });
  return (
    <Animated.View
      testID="knock-card"
      style={[
        style,
        { opacity: arrived, transform: [{ translateY: between(motion.messageFrom, 0) }, { scale: between(motion.messageScale, 1) }] },
      ]}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    position: "absolute",
    zIndex: 24,
    left: space.md,
    right: space.md,
    padding: space.wide,
    borderRadius: radius.panel,
    backgroundColor: color.card,
    ...panelShadow,
  },
  high: { top: space.xs },
  low: { bottom: space.md, paddingVertical: space.near },
  who: { flexDirection: "row", alignItems: "center", gap: space.md },
  words: { flex: 1, minWidth: 0 },
  name: { ...text.workTitle, color: color.ink },
  second: { ...text.note, color: color.sub },
  buttons: { flexDirection: "row", gap: space.near, marginTop: space.wide },
  stacked: { flexDirection: "column" },
  // 1 to 1.25 in the design
  reject: { flex: 1 },
  approve: { flex: 1.25 },
  wide: { alignSelf: "stretch" },
  more: { alignSelf: "center", marginTop: space.xs },
});
