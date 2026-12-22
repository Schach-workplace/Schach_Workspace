import { useContext, useMemo, useState, type ReactNode } from "react";
import { Modal, PanResponder, useWindowDimensions } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { RoomContext, useLocalParticipant, useRoomContext } from "@livekit/react-native";
import { Box, Pressable, Text } from "../../GluestackUI";
import { CallIconButton } from "../../ConnectPresentation";
import { PersonAvatar } from "../../ConnectUI";
import { mediaColors, metrics, space } from "../../mobileTheme";
import { NativeShareBanner, NativeShareSession, ShareSession, type ShareProps } from "../devices/NativeShareControl";
import { CallOutletContent } from "./callOutlet";
import { NativeStageVideo } from "./NativeStageTile";
import { nextCorner, snapCorner, type Corner } from "./miniPlayerCorner";
import { useNativeStage, type NativeStageState } from "./useNativeStage";
import micIcon from "../../../assets/tabs/mic.png";
import micOffIcon from "../../../assets/tabs/mic-off.png";
import videoIcon from "../../../assets/tabs/video.png";
import videoOffIcon from "../../../assets/tabs/video-off.png";
import leaveIcon from "../../../assets/tabs/phone-off.png";

/**
 * The call screen, or the in-app mini-player while the call is minimized
 * (T041.01). Both live inside the LiveKit room, so switching never touches
 * the connection, and the screen share outlives the switch. They are drawn in
 * the topmost window (see callOutlet.tsx), so a sheet never covers them. The
 * system back gesture minimizes; only Leave leaves.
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
      <Outside full={!minimized}>
        {minimized ? (
          mini
        ) : (
          <Modal visible animationType="none" presentationStyle="fullScreen" onRequestClose={onMinimize}>
            <SafeAreaView style={style} accessibilityViewIsModal>
              {children}
            </SafeAreaView>
          </Modal>
        )}
      </Outside>
    </NativeShareSession>
  );
}

/** Draws in the call outlet with the room and the share of this call. */
function Outside({ full, children }: { full: boolean; children: ReactNode }) {
  const room = useRoomContext();
  const share = useContext(ShareSession);
  return (
    <CallOutletContent full={full}>
      <RoomContext.Provider value={room}>
        <ShareSession.Provider value={share}>{children}</ShareSession.Provider>
      </RoomContext.Provider>
    </CallOutletContent>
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
 * the stage, the call status, one's own camera, mute, return and leave, and the
 * sharer's banner. Minimizing pauses the camera; it is only on here when the
 * person turns it on here, and the card says so.
 * It is dragged to a corner, or moved there with the screen reader action
 * "Move to another corner"; nothing animates.
 */
export function NativeMiniPlayer({
  name,
  status,
  video,
  facing,
  stage,
  hasCamera,
  cameraPaused,
  corner,
  onCorner,
  onUserChanged,
  onReturn,
  onLeave,
}: {
  name: string;
  status: string;
  /** A video call in the foreground. */
  video: boolean;
  facing: "user" | "environment";
  stage: NativeStageState;
  /** A video call: shows the camera state and its button. */
  hasCamera: boolean;
  /** The camera was on and comes back with the full call screen. */
  cameraPaused: boolean;
  corner: Corner;
  onCorner: (change: (corner: Corner) => Corner) => void;
  /** Told before a device is toggled here (T032.04 interruptions). */
  onUserChanged?: (device: "microphone" | "camera") => void;
  onReturn: () => void;
  onLeave: () => void;
}) {
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [problem, setProblem] = useState("");
  const pan = useMemo(
    () =>
      PanResponder.create({
        // Taps go to the buttons; a drag moves the card.
        onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dx) + Math.abs(gesture.dy) > 12,
        onPanResponderRelease: (_event, gesture) => onCorner(() => snapCorner(gesture.moveX, gesture.moveY, width, height)),
      }),
    [width, height, onCorner],
  );
  const edge = corner.startsWith("top") ? { top: insets.top + 56 } : { bottom: insets.bottom + 72 };
  const side = corner.endsWith("left") ? { left: space.md } : { right: space.md };
  const toggle = async (device: "microphone" | "camera") => {
    setProblem("");
    onUserChanged?.(device);
    try {
      if (device === "microphone") await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
      else await localParticipant.setCameraEnabled(!isCameraEnabled, { facingMode: facing });
    } catch {
      setProblem(`Could not change the ${device}.`);
    }
  };
  return (
    <Box {...pan.panHandlers} accessibilityLabel="Minimized call" style={[styles.card, edge, side]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Return to the call with ${name}`}
        accessibilityActions={[{ name: "activate" }, { name: "move", label: "Move to another corner" }]}
        onAccessibilityAction={(event: { nativeEvent: { actionName: string } }) => {
          if (event.nativeEvent.actionName === "move") onCorner(nextCorner);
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
      {hasCamera && (
        <Text style={[styles.status, isCameraEnabled && styles.live]} accessibilityLiveRegion="polite">
          {isCameraEnabled ? "Your camera is on" : cameraPaused ? "Camera paused while minimized" : "Your camera is off"}
        </Text>
      )}
      <NativeShareBanner />
      <Box style={styles.controls}>
        <CallIconButton
          label={isMicrophoneEnabled ? "Mute microphone" : "Unmute microphone"}
          icon={isMicrophoneEnabled ? micIcon : micOffIcon}
          tone={isMicrophoneEnabled ? "inCall" : "off"}
          onPress={() => void toggle("microphone")}
        />
        {hasCamera && (
          <CallIconButton
            label={isCameraEnabled ? "Stop camera" : "Start camera"}
            icon={isCameraEnabled ? videoIcon : videoOffIcon}
            tone={isCameraEnabled ? "inCall" : "off"}
            onPress={() => void toggle("camera")}
          />
        )}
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
    width: 184,
    gap: space.xs,
    padding: space.sm,
    borderRadius: metrics.panelRadius,
    backgroundColor: mediaColors.stage,
  },
  video: { width: "100%", aspectRatio: 4 / 3, borderRadius: metrics.radius, overflow: "hidden", backgroundColor: mediaColors.stage },
  avatar: { alignItems: "center", paddingVertical: space.sm },
  text: { color: mediaColors.label, fontSize: 13 },
  status: { color: mediaColors.muted, fontSize: 12 },
  live: { color: "#FFB4A6", fontWeight: "600" },
  controls: { flexDirection: "row", justifyContent: "space-between" },
  minimize: { minHeight: metrics.touch, minWidth: metrics.touch, justifyContent: "center", alignSelf: "flex-start", paddingHorizontal: space.sm },
} as const;
