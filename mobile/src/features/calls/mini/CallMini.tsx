// No drawing: follows VoiceCall
// M8-T10.2: the small window of a running call, on every page but the chat of the call. A tap opens the call. It is
// dragged to a corner, or moved there with the screen reader action "Move to another corner".
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { Animated, PanResponder, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { nextCorner, snapCorner } from "../../../calls/stage/miniPlayerCorner";
import { Avatar } from "../../../ui/Avatar";
import { CallControl } from "../../../ui/CallControl";
import { EndCall } from "../../../ui/EndCall";
import { icons } from "../../../ui/icons";
import { avatar, border, color, noticeShadow, radius, size, space, stroke, text } from "../../../ui/theme";
import { useTextSize } from "../../../ui/useMotion";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useCallRoom } from "../engine/callRoomContext";
import { useCallFacts } from "../engine/useCallFacts";
import { useCallMedia } from "../engine/useCallMedia";
import type { ScreenShare } from "../engine/useScreenShare";
import { useCallClock } from "../parts/callTime";
import { onOpenCall, useCallLineShown } from "./callView";
import { MiniPicture } from "./MiniPicture";
import { miniState } from "./miniState";

const WIDTH = 184;
const DRAG_START = 12; // a finger that taps also moves a little
const UNDER_TOP_BAR = size.topBar + size.topBarBottom + space.sm;
// Over the tab bar and over the floating button of a list
const ABOVE_BUTTONS = size.tabBar + space.lg + size.floating + space.md;

export type CallMiniProps = {
  /** useScreenShare() of this call. */
  share: Pick<ScreenShare, "banner" | "state" | "controller">;
  onLeave: () => void;
};

export function CallMini({ share, onLeave }: CallMiniProps) {
  const w = useWorkspace();
  const room = useCallRoom();
  const { window: place, name, session, interruption } = room;
  const { id, conversationId } = room.connection.call;
  const { facts } = useCallFacts({ company: room.company, callId: id, conversationId });
  const clock = useCallClock(facts?.answeredAt);
  // The hold button exists only on the full page
  const media = useCallMedia({ ...room, pushToTalk: false });
  const { top, bottom } = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { large } = useTextSize();
  const [drag] = useState(() => new Animated.ValueXY());
  const hidden = useCallLineShown(id);

  const open = () => place.setMinimized(false);
  const openEvent = useEffectEvent(open);
  useEffect(() => onOpenCall(() => openEvent()), []);

  const { setCorner } = place;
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

  if (hidden) return null;
  const state = miniState({ ...room, word: facts?.word, clock, problem: media.problem });
  const video = room.video && w.foreground;
  // In a group the others go on without me: Leave instead of End
  const group = session || w.conversations.find((chat) => chat.id === conversationId)?.kind !== "dm";
  const presents = !!share.banner;
  const maySpeak = !room.listening && (!room.publish || room.publish.sources.includes("microphone"));
  const spoken = [`Open the call with ${name}`, state.text, presents && "You are presenting"].filter(Boolean).join(". ");
  const sideways = place.corner.endsWith("left") ? { left: space.md } : { right: space.md };
  const upright = place.corner.startsWith("top") ? { top: top + UNDER_TOP_BAR } : { bottom: bottom + ABOVE_BUTTONS };
  return (
    <Animated.View
      {...pan.panHandlers}
      testID="call-mini"
      style={[styles.card, large && styles.cardLarge, sideways, upright, { transform: drag.getTranslateTransform() }]}
    >
      <Pressable
        onPress={open}
        accessibilityRole="button"
        accessibilityLabel={spoken}
        accessibilityActions={[{ name: "activate" }, { name: "move", label: "Move to another corner" }]}
        onAccessibilityAction={({ nativeEvent }) => (nativeEvent.actionName === "move" ? setCorner(nextCorner) : open())}
        testID="call-mini-open"
        style={styles.open}
      >
        {video ? <MiniPicture /> : null}
        <View style={styles.person}>
          {video ? null : <Avatar person={{ id: conversationId ?? id, name }} size={avatar.list} on="call" decorative />}
          <View style={styles.words}>
            <Text numberOfLines={2} style={styles.name}>
              {name}
            </Text>
            <View style={styles.state}>
              {state.weak ? <icons.offline size={size.metaIcon} color={color.onBar} strokeWidth={stroke.icon} /> : null}
              <Text accessibilityLiveRegion={state.told ? "polite" : "none"} style={styles.second}>
                {state.text}
              </Text>
            </View>
          </View>
        </View>
        {interruption.cameraPaused ? <Text style={styles.second}>Camera is paused</Text> : null}
        {presents ? <Text style={styles.presents}>You are presenting</Text> : null}
      </Pressable>
      <View style={styles.controls}>
        {maySpeak ? (
          <CallControl
            icon={media.microphoneOn ? icons.micOn : icons.micOff}
            label={media.microphoneOn ? "Mic on" : "Mic off"}
            spokenLabel={media.microphoneOn ? "Turn microphone off" : "Turn microphone on"}
            off={!media.microphoneOn}
            onPress={() => void media.toggleMicrophone()}
            testID="call-mini-microphone"
          />
        ) : null}
        {presents ? (
          <CallControl
            icon={icons.stopPresenting}
            label="Stop"
            spokenLabel="Stop presenting"
            off
            busy={share.state.status === "stopping"}
            onPress={() => void share.controller.stop()}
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
