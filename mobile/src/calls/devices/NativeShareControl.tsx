import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import * as ReactNative from "react-native";
import { Platform } from "react-native";
import { Box, Text } from "../../GluestackUI";
import { useLocalParticipant, useRoomContext } from "@livekit/react-native";
import { Track } from "livekit-client";
import { Action } from "../../ConnectUI";
import {
  createShareController,
  parsePublishGrant,
  screenShareCapability,
  screenShareSettings,
  sharerBanner,
  type ShareState,
} from "../../../../shared/communication/callScreenShare";
import { callMediaModule, callMediaCall, nativeCallMediaCapabilities, onCallMediaEvent } from "./nativeCallMedia";

/** How long the iOS broadcast picker may stay open before giving up. */
export const BROADCAST_START_TIMEOUT_MS = 60_000;

/**
 * T032.02/.03 on phones. Android: LiveKit's setScreenShareEnabled asks for
 * the MediaProjection consent and runs react-native-webrtc's foreground
 * service; an ongoing "Stop sharing" notice lets the sharer stop from any
 * app. iOS: the system broadcast picker starts the Workspace extension;
 * the screen is published only after the extension reports "started", and
 * stopping from Control Center or the red pill ends it. The share keeps
 * running in the background (the system shows that it is on), and a banner
 * with "Stop sharing" is always shown in the call.
 */
export function NativeShareControl(props: ShareProps) {
  const session = useContext(ShareSession);
  return session ? <ShareView share={session} /> : <OwnShare {...props} />;
}

export interface ShareProps {
  kind: string;
  publish?: unknown;
  connected: boolean;
}

export const ShareSession = createContext<NativeShare | null>(null);

/**
 * T041.01: keeps the share for the whole call, so it survives the call screen
 * being minimized (people share another screen of this app too). Around both
 * the call screen and the mini-player, inside the LiveKit room.
 */
export function NativeShareSession({ children, ...props }: ShareProps & { children: ReactNode }) {
  return <ShareSession.Provider value={useNativeShare(props)}>{children}</ShareSession.Provider>;
}

/** The sharer's banner with "Stop sharing", shown only while sharing (mini-player). */
export function NativeShareBanner() {
  const share = useContext(ShareSession);
  return share ? <ShareBanner share={share} /> : null;
}

function OwnShare(props: ShareProps) {
  return <ShareView share={useNativeShare(props)} />;
}

type NativeShare = ReturnType<typeof useNativeShare>;

function useNativeShare({ kind, publish, connected }: ShareProps) {
  const platform = Platform.OS === "ios" ? "ios" : "android";
  const room = useRoomContext() as unknown as {
    on?: (event: string, fn: (...args: any[]) => void) => void;
    off?: (event: string, fn: (...args: any[]) => void) => void;
  };
  const { localParticipant } = useLocalParticipant();
  const participant = useRef(localParticipant);
  participant.current = localParticipant;
  const [state, setState] = useState<ShareState>({ status: "idle", notice: "" });
  const [Picker, setPicker] = useState<ComponentType<any> | null>(null);
  const pickerRef = useRef<unknown>(null);
  const [pickerFailed, setPickerFailed] = useState(false);
  const pickerAvailable = platform !== "ios" ||
    typeof ReactNative.NativeModules?.ScreenCapturePickerViewManager?.show === "function";
  const broadcast = useRef<{ resolve: () => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> } | null>(null);
  // Read once per call screen (iOS looks into the app bundle).
  const [native] = useState(() => nativeCallMediaCapabilities());
  const capability = screenShareCapability({
    platform,
    kind,
    grant: parsePublishGrant(publish),
    // Android builds before T032 lack the module but already had LiveKit's
    // projection service (enableScreenShareService): only an explicit
    // "false" disables it. iOS needs the extension, so it must be reported.
    nativeCapture: platform === "android" ? native.screenShare !== false : native.screenShare === true,
  });
  const pickerReady = platform !== "ios" || (pickerAvailable && !!Picker && !pickerFailed);
  const allowed = useRef(false);
  allowed.current = connected && capability.supported && pickerReady;

  // iOS: the broadcast picker view (react-native-webrtc) is loaded lazily.
  useEffect(() => {
    if (platform !== "ios" || !capability.supported || !pickerAvailable) return;
    let live = true;
    void import("@livekit/react-native-webrtc")
      .then((module) => {
        if (!live) return;
        if (module.ScreenCapturePickerView) {
          setPickerFailed(false);
          setPicker(() => module.ScreenCapturePickerView as ComponentType<any>);
        }
        else setPickerFailed(true);
      })
      .catch(() => { if (live) setPickerFailed(true); });
    return () => {
      live = false;
    };
  }, [platform, capability.supported, pickerAvailable]);

  const controller = useMemo(() => {
    const settings = screenShareSettings(platform);
    const publishScreen = () => participant.current.setScreenShareEnabled(true, settings.capture, settings.publish);
    return createShareController(
      {
        start: async () => {
          if (platform !== "ios") {
            await publishScreen();
            return;
          }
          // The person chooses Workspace in the system picker; wait for the
          // extension to start before publishing anything.
          const manager = ReactNative.NativeModules?.ScreenCapturePickerViewManager;
          const tag = ReactNative.findNodeHandle?.(pickerRef.current as Parameters<typeof ReactNative.findNodeHandle>[0]);
          if (typeof manager?.show !== "function" || tag == null) {
            setPickerFailed(true);
            throw Error("The screen broadcast picker is unavailable.");
          }
          const started = new Promise<void>((resolve, reject) => {
            const timer = setTimeout(
              () => reject(new Error("The system broadcast did not start in time. Try again.")),
              BROADCAST_START_TIMEOUT_MS,
            );
            broadcast.current = { resolve, reject, timer };
          });
          try {
            await Promise.all([manager.show(tag), started]);
          } finally {
            if (broadcast.current) clearTimeout(broadcast.current.timer);
            broadcast.current = null;
          }
          if (allowed.current) await publishScreen();
        },
        stop: async () => {
          await participant.current.setScreenShareEnabled(false);
        },
      },
      { allowed: () => allowed.current, onState: setState },
    );
  }, [platform]);

  useEffect(() => {
    const unpublished = (publication: { source?: string } | undefined) => {
      if (publication?.source === Track.Source.ScreenShare) controller.ended("system");
    };
    room?.on?.("localTrackUnpublished", unpublished);
    const offStop = onCallMediaEvent("onShareStopRequested", () => void controller.stop());
    const offBroadcast = onCallMediaEvent("onBroadcast", (event: { state?: string }) => {
      if (event?.state === "started") broadcast.current?.resolve();
      else if (event?.state === "stopped") {
        broadcast.current?.reject(Object.assign(new Error("Screen sharing was cancelled."), { name: "AbortError" }));
        if (controller.state().status === "sharing") {
          void participant.current.setScreenShareEnabled(false).catch(() => undefined);
          controller.ended("system");
        }
      }
    });
    return () => {
      room?.off?.("localTrackUnpublished", unpublished);
      offStop();
      offBroadcast();
      // A picker still open: no 60 s timer left behind, nothing published later.
      const pending = broadcast.current;
      if (pending) {
        clearTimeout(pending.timer);
        pending.reject(Object.assign(new Error("Screen sharing was cancelled."), { name: "AbortError" }));
      }
      // Leaving the call, signing out or switching company ends the share.
      void controller.revoke();
      callMediaCall("hideShareNotice");
    };
  }, [room, controller]);

  useEffect(() => {
    if (!connected || !capability.supported) {
      broadcast.current?.reject(Object.assign(new Error("Sharing unavailable."), { name: "AbortError" }));
      void controller.revoke();
    }
  }, [connected, capability.supported, controller]);

  // Android: the ongoing notice with "Stop sharing" follows the share.
  useEffect(() => {
    if (platform !== "android") return;
    if (state.status === "sharing") callMediaCall("showShareNotice", "You are sharing your screen in a Workspace call");
    else if (state.status === "idle") callMediaCall("hideShareNotice");
  }, [platform, state.status]);

  const guidance = platform === "ios" && capability.supported && !pickerReady
    ? (pickerFailed || !pickerAvailable ? "Screen broadcast is unavailable. Update Workspace and try again." : "Preparing screen broadcast…")
    : platform === "android" && capability.supported && !callMediaModule()?.showShareNotice
      ? "To stop sharing, return to this call and tap Stop sharing."
      : "";
  return { capability, connected, controller, state, Picker, pickerRef, pickerReady, guidance, banner: sharerBanner(state.status, platform) };
}

function ShareBanner({ share: { banner, controller, state } }: { share: NativeShare }) {
  if (!banner) return null;
  return (
    <Box style={styles.banner} accessibilityLiveRegion="polite">
      <Text style={styles.bannerText}>{banner.text}</Text>
      <Action
        title={banner.stopLabel}
        disabled={state.status === "stopping"}
        onPress={() => void controller.stop()}
      />
    </Box>
  );
}

function ShareView({ share }: { share: NativeShare }) {
  const { capability, connected, controller, state, Picker, pickerRef, banner } = share;
  if (!capability.visible) return null;
  return (
    <Box style={styles.share}>
      {Picker && createElement(Picker, { ref: pickerRef, style: styles.picker })}
      {banner ? (
        <ShareBanner share={share} />
      ) : (
        <Action
          title={state.status === "requesting" ? "Waiting for permission…" : "Share screen"}
          disabled={!capability.supported || !share.pickerReady || !connected || state.status !== "idle"}
          onPress={() => void controller.start()}
        />
      )}
      {!!share.guidance && <Text style={styles.meta}>{share.guidance}</Text>}
      {!!capability.limitation && <Text style={styles.meta}>{capability.limitation}</Text>}
      {!!state.notice && (
        <Text style={styles.meta} accessibilityLiveRegion="polite">
          {state.notice}
        </Text>
      )}
    </Box>
  );
}

const styles = {
  share: { gap: 6 },
  picker: { width: 1, height: 1, opacity: 0, position: "absolute" },
  banner: { gap: 6, padding: 10, borderRadius: 10, backgroundColor: "#7F1D1D" },
  bannerText: { color: "#FFFFFF", textAlign: "center" },
  meta: { color: "#D7DFD9", textAlign: "center" },
} as const;
