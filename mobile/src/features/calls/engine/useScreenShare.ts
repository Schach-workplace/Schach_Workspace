// M8-T05.1: sharing the screen of this phone, without any button. The old button (NativeShareControl.tsx)
// and the new Present button use it.
/* eslint-disable react-hooks/refs, react-hooks/preserve-manual-memoization --
   the controller of a share reads its refs only after a tap or an event of the phone, never while drawing */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { findNodeHandle, NativeModules, Platform } from "react-native";
import { useLocalParticipant, useRoomContext } from "@livekit/react-native";
import { Track } from "livekit-client";
import {
  createShareController,
  parsePublishGrant,
  screenShareCapability,
  screenShareSettings,
  sharerBanner,
  type ShareState,
} from "../../../../../shared/communication/callScreenShare";
import {
  callMediaCall,
  callMediaModule,
  nativeCallMediaCapabilities,
  onCallMediaEvent,
} from "../../../calls/devices/nativeCallMedia";

/** How long the iOS broadcast picker may stay open before giving up. */
export const BROADCAST_START_TIMEOUT_MS = 60_000;

export interface ScreenShareOptions {
  kind: string;
  /** What this person may send. Left out by older servers. */
  publish?: unknown;
  connected: boolean;
}

export type ScreenShare = ReturnType<typeof useScreenShare>;

const cancelled = (words: string) => Object.assign(new Error(words), { name: "AbortError" });

/**
 * T032.02/.03 on phones. Android: LiveKit's setScreenShareEnabled asks for
 * the MediaProjection consent and runs react-native-webrtc's foreground
 * service; an ongoing "Stop sharing" notice lets the sharer stop from any
 * app. iOS: the system broadcast picker starts the Workspace extension;
 * the screen is published only after the extension reports "started", and
 * stopping from Control Center or the red pill ends it. The share keeps
 * running in the background (the system shows that it is on).
 *
 * The screen draws `Picker` with `ref={pickerRef}` somewhere (1 x 1, invisible)
 * when it is there: the iPhone opens its question from that view.
 */
export function useScreenShare({ kind, publish, connected }: ScreenShareOptions) {
  const platform = Platform.OS === "ios" ? "ios" : "android";
  const room = useRoomContext() as unknown as {
    on?: (event: string, fn: (...args: any[]) => void) => void;
    off?: (event: string, fn: (...args: any[]) => void) => void;
  };
  const { localParticipant } = useLocalParticipant();
  const participant = useRef(localParticipant);
  const [state, setState] = useState<ShareState>({ status: "idle", notice: "" });
  const [Picker, setPicker] = useState<ComponentType<any> | null>(null);
  const pickerRef = useRef<unknown>(null);
  const [pickerFailed, setPickerFailed] = useState(false);
  const pickerAvailable = platform !== "ios" ||
    typeof NativeModules?.ScreenCapturePickerViewManager?.show === "function";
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
  const mayShare = connected && capability.supported && pickerReady;
  const allowed = useRef(false);
  // Set before any effect or event reads them.
  useLayoutEffect(() => {
    participant.current = localParticipant;
    allowed.current = mayShare;
  });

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
        } else setPickerFailed(true);
      })
      .catch(() => {
        if (live) setPickerFailed(true);
      });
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
          const manager = NativeModules?.ScreenCapturePickerViewManager;
          const tag = findNodeHandle?.(pickerRef.current as Parameters<typeof findNodeHandle>[0]);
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
    // A connection that is built again comes back without the screen, also when the sharing had only begun
    const cut = () => controller.ended("system");
    room?.on?.("localTrackUnpublished", unpublished);
    room?.on?.("disconnected", cut);
    const offStop = onCallMediaEvent("onShareStopRequested", () => void controller.stop());
    const offBroadcast = onCallMediaEvent("onBroadcast", (event: { state?: string }) => {
      if (event?.state === "started") broadcast.current?.resolve();
      else if (event?.state === "stopped") {
        broadcast.current?.reject(cancelled("Screen sharing was cancelled."));
        if (controller.state().status === "sharing") {
          void participant.current.setScreenShareEnabled(false).catch(() => undefined);
          controller.ended("system");
        }
      }
    });
    return () => {
      room?.off?.("localTrackUnpublished", unpublished);
      room?.off?.("disconnected", cut);
      offStop();
      offBroadcast();
      // A picker still open: no 60 s timer left behind, nothing published later.
      const pending = broadcast.current;
      if (pending) {
        clearTimeout(pending.timer);
        pending.reject(cancelled("Screen sharing was cancelled."));
      }
      // Leaving the call, signing out or switching company ends the share.
      void controller.revoke();
      callMediaCall("hideShareNotice");
    };
  }, [room, controller]);

  useEffect(() => {
    if (!connected || !capability.supported) {
      broadcast.current?.reject(cancelled("Sharing unavailable."));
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
