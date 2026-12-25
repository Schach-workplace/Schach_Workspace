// No drawing: follows VoiceCall
// M8-T10.2: how the small window of a running call looks and moves. CallMini.tsx gives it the call. LiveKit is not used
// here, so the developer page /ui-gallery can show it.
import { useMemo, useState, type ReactNode } from "react";
// eslint-disable-next-line no-restricted-imports -- the whole small window is one touch area that also moves with the finger.
import { Animated, PanResponder, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { nextCorner, snapCorner } from "../../../calls/stage/miniPlayerCorner";
import { Avatar } from "../../../ui/Avatar";
import { CallControl } from "../../../ui/CallControl";
import type { CallPerson } from "../../../ui/CallerCard";
import { EndCall } from "../../../ui/EndCall";
import { icons } from "../../../ui/icons";
import { avatar, border, color, noticeShadow, radius, size, space, stroke, text } from "../../../ui/theme";
import { useTextSize } from "../../../ui/useMotion";
import type { CallRoomState } from "../engine/callRoomContext";
import type { MiniState } from "./miniState";

const WIDTH = 184;
const DRAG_START = 12; // a finger that taps also moves a little
const UNDER_TOP_BAR = size.topBar + size.topBarBottom + space.sm;
// Over the tab bar and over the floating button of a list
const ABOVE_BUTTONS = size.tabBar + space.lg + size.floating + space.md;

export type CallMiniCardProps = Pick<CallRoomState["window"], "corner" | "setCorner"> & {
  person: CallPerson; // or the group
  state: MiniState;
  picture?: ReactNode; // video call: who is on the stage
  cameraPaused?: boolean;
  /** Left out: this person only listens. */
  microphone?: { on: boolean; onPress: () => void };
  /** While I present. */
  presenting?: { stopping: boolean; onStop: () => void };
  group: boolean; // the others go on without me: Leave instead of End
  onOpen: () => void;
  onLeave: () => void;
};

export function CallMiniCard({
  corner, setCorner, person, state, picture, cameraPaused = false, microphone, presenting, group, onOpen, onLeave,
}: CallMiniCardProps) {
  const { top, bottom } = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { large } = useTextSize();
  const [drag] = useState(() => new Animated.ValueXY());
  const pan = useMemo(
    () =>
      PanResponder.create({
        // Taps go to the buttons; a drag moves the window
        onMoveShouldSetPanResponder: (_event, { dx, dy }) => Math.abs(dx) + Math.abs(dy) > DRAG_START,
        onPanResponderMove: (_event, { dx, dy }) => drag.setValue({ x: dx, y: dy }),
        onPanResponderRelease: (_event, { moveX, moveY }) => {
          drag.setValue({ x: 0, y: 0 });
          setCorner(() => snapCorner(moveX, moveY, width, height));
        },
        onPanResponderTerminate: () => drag.setValue({ x: 0, y: 0 }),
      }),
    [drag, width, height, setCorner],
  );

  const spoken = [`Open the call with ${person.name}`, state.text, presenting && "You are presenting"].filter(Boolean).join(". ");
  const sideways = corner.endsWith("left") ? { left: space.md } : { right: space.md };
  const upright = corner.startsWith("top") ? { top: top + UNDER_TOP_BAR } : { bottom: bottom + ABOVE_BUTTONS };
  return (
    <Animated.View
      {...pan.panHandlers}
      testID="call-mini"
      style={[styles.card, large && styles.cardLarge, sideways, upright, { transform: drag.getTranslateTransform() }]}
    >
      <Pressable
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={spoken}
        accessibilityActions={[{ name: "activate" }, { name: "move", label: "Move to another corner" }]}
        onAccessibilityAction={({ nativeEvent }) => (nativeEvent.actionName === "move" ? setCorner(nextCorner) : onOpen())}
        testID="call-mini-open"
        style={styles.open}
      >
        {picture}
        <View style={styles.person}>
          {picture ? null : <Avatar person={person} size={avatar.list} on="call" decorative />}
          <View style={styles.words}>
            <Text numberOfLines={2} style={styles.name}>
              {person.name}
            </Text>
            <View style={styles.state}>
              {state.weak ? <icons.offline size={size.metaIcon} color={color.onBar} strokeWidth={stroke.icon} /> : null}
              <Text accessibilityLiveRegion={state.told ? "polite" : "none"} style={styles.second}>
                {state.text}
              </Text>
            </View>
          </View>
        </View>
        {cameraPaused ? <Text style={styles.second}>Camera is paused</Text> : null}
        {presenting ? <Text style={styles.presents}>You are presenting</Text> : null}
      </Pressable>
      <View style={styles.controls}>
        {microphone ? (
          <CallControl
            icon={microphone.on ? icons.micOn : icons.micOff}
            label={microphone.on ? "Mic on" : "Mic off"}
            spokenLabel={microphone.on ? "Turn microphone off" : "Turn microphone on"}
            off={!microphone.on}
            onPress={microphone.onPress}
            testID="call-mini-microphone"
          />
        ) : null}
        {presenting ? (
          <CallControl
            icon={icons.stopPresenting}
            label="Stop"
            spokenLabel="Stop presenting"
            off
            busy={presenting.stopping}
            onPress={presenting.onStop}
            testID="call-mini-stop"
          />
        ) : null}
        <EndCall group={group} onPress={onLeave} testID="call-mini-end" />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    ...noticeShadow,
    position: "absolute",
    zIndex: 50,
    width: WIDTH,
    padding: space.near,
    gap: space.near,
    borderRadius: radius.card,
    borderWidth: border.line,
    borderColor: color.barRaised,
    backgroundColor: color.bar,
  },
  cardLarge: { width: WIDTH * 1.4 },
  open: { gap: space.snug, minHeight: size.touch },
  person: { flexDirection: "row", alignItems: "center", gap: space.near },
  words: { flex: 1, gap: space.xxs },
  name: { ...text.label, color: color.onBar },
  state: { flexDirection: "row", alignItems: "center", gap: space.xs },
  second: { ...text.time, color: color.onBarSub, flexShrink: 1 },
  presents: { ...text.callLabel, color: color.onBar },
  controls: { flexDirection: "row", justifyContent: "space-around" },
});
