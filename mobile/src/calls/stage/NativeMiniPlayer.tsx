import { useMemo, useState, type ReactNode } from "react";
import { Modal, PanResponder, useWindowDimensions } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalParticipant } from "@livekit/react-native";
import { Box, Pressable, Text } from "../../GluestackUI";
import { CallIconButton } from "../../ConnectPresentation";
import { PersonAvatar } from "../../ConnectUI";
import { colors, metrics, space } from "../../mobileTheme";
import { NativeShareBanner, NativeShareSession, type ShareProps } from "../devices/NativeShareControl";
import { NativeStageVideo } from "./NativeStageTile";
import { nextCorner, snapCorner, type Corner } from "./miniPlayerCorner";
import { useNativeStage, type NativeStageState } from "./useNativeStage";
import micIcon from "../../../assets/tabs/mic.png";
import micOffIcon from "../../../assets/tabs/mic-off.png";
import leaveIcon from "../../../assets/tabs/phone-off.png";

/**
 * The call screen, or the in-app mini-player while the call is minimized
 * (T041.01). Both live inside the LiveKit room, so switching never touches
 * the connection, and the screen share outlives the switch. The system back
 * gesture minimizes; only Leave leaves.
 */
export function NativeCallSurface({
  minimized,
  onMinimize,
  share,
  mini,
  style,
  children,
}: {
  minimized: boolean;
  onMinimize: () => void;
  share: ShareProps;
  mini: ReactNode;
  style: object;
  children: ReactNode;
}) {
  return (
    <NativeShareSession {...share}>
      {minimized ? (
        mini
      ) : (
        <Modal visible animationType="none" presentationStyle="fullScreen" onRequestClose={onMinimize}>
          <SafeAreaView style={style} accessibilityViewIsModal>
            {children}
          </SafeAreaView>
        </Modal>
      )}
    </NativeShareSession>
  );
}

export function MinimizeCallButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Minimize call" hitSlop={8} onPress={onPress} style={styles.minimize}>
      <Text style={styles.text}>Minimize</Text>
    </Pressable>
  );
}

/** Whoever is on the stage: the pinned person, the shared screen or the active speaker. */
function MiniVideo({ facing, ...stage }: NativeStageState & { facing: "user" | "environment" }) {
  const { layout, people, refs, video } = useNativeStage({ ...stage, stageOnly: true });
  const key = layout.stage;
  if (!key) return null;
  return (
    <Box style={styles.video}>
      <NativeStageVideo person={people.get(key)!} trackRef={refs.get(key)!} showVideo={video.show.has(key)} facing={facing} layered />
    </Box>
  );
}

/**
 * A small card over the app while the person uses other screens: who is on
 * the stage, the call status, mute, return and leave, and the sharer's banner.
 * It is dragged to a corner, or moved there with the screen reader action
 * "Move to another corner"; nothing animates.
 */
export function NativeMiniPlayer({
  name,
  status,
  video,
  facing,
  stage,
  onToggleMicrophone,
  onReturn,
  onLeave,
}: {
  name: string;
  status: string;
  /** A video call in the foreground. */
  video: boolean;
  facing: "user" | "environment";
  stage: NativeStageState;
  /** Told before the microphone is toggled (T032.04 interruptions). */
  onToggleMicrophone?: () => void;
  onReturn: () => void;
  onLeave: () => void;
}) {
  const { localParticipant, isMicrophoneEnabled } = useLocalParticipant();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // Top right by default: the message box and the tabs are at the bottom.
  const [corner, setCorner] = useState<Corner>("top-right");
  const [problem, setProblem] = useState("");
  const pan = useMemo(
    () =>
      PanResponder.create({
        // Taps go to the buttons; a drag moves the card.
        onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dx) + Math.abs(gesture.dy) > 12,
        onPanResponderRelease: (_event, gesture) => setCorner(snapCorner(gesture.moveX, gesture.moveY, width, height)),
      }),
    [width, height],
  );
  const edge = corner.startsWith("top") ? { top: insets.top + 56 } : { bottom: insets.bottom + 72 };
  const side = corner.endsWith("left") ? { left: space.md } : { right: space.md };
  const toggle = async () => {
    setProblem("");
    onToggleMicrophone?.();
    try {
      await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
    } catch {
      setProblem("Could not change the microphone.");
    }
  };
  return (
    <Box {...pan.panHandlers} accessibilityLabel="Minimized call" style={[styles.card, edge, side]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Return to the call with ${name}`}
        accessibilityActions={[{ name: "activate" }, { name: "move", label: "Move to another corner" }]}
        onAccessibilityAction={(event: { nativeEvent: { actionName: string } }) => {
          if (event.nativeEvent.actionName === "move") setCorner(nextCorner);
          else onReturn();
        }}
        onPress={onReturn}
      >
        {video ? (
          <MiniVideo facing={facing} {...stage} />
        ) : (
          <Box style={styles.avatar} accessible={false}>
            <PersonAvatar name={name} />
          </Box>
        )}
        <Text numberOfLines={1} style={styles.text}>
          {name}
        </Text>
      </Pressable>
      <Text numberOfLines={3} style={styles.status} accessibilityLiveRegion="polite">
        {problem || status}
      </Text>
      <NativeShareBanner />
      <Box style={styles.controls}>
        <CallIconButton
          label={isMicrophoneEnabled ? "Mute microphone" : "Unmute microphone"}
          icon={isMicrophoneEnabled ? micIcon : micOffIcon}
          tone={isMicrophoneEnabled ? "inCall" : "off"}
          onPress={() => void toggle()}
        />
        <CallIconButton label="Leave call" icon={leaveIcon} tone="danger" onPress={onLeave} />
      </Box>
    </Box>
  );
}

const styles = {
  card: {
    position: "absolute",
    zIndex: 50,
    elevation: 12,
    width: 148,
    gap: space.xs,
    padding: space.sm,
    borderRadius: metrics.panelRadius,
    backgroundColor: colors.text,
  },
  video: { width: "100%", aspectRatio: 4 / 3, borderRadius: metrics.radius, overflow: "hidden", backgroundColor: "#111914" },
  avatar: { alignItems: "center", paddingVertical: space.sm },
  text: { color: colors.onAccent, fontSize: 13 },
  status: { color: "#D7DFD9", fontSize: 12 },
  controls: { flexDirection: "row", justifyContent: "space-between" },
  minimize: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start", paddingHorizontal: space.sm },
} as const;
