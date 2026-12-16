import { useEffect, useMemo, type MutableRefObject } from "react";
import { Platform } from "react-native";
import { useRoomContext } from "@livekit/react-native";
import type { CallReporter } from "../../shared/communication/callLifecycle";
import {
  callConnectOptions,
  callRoomOptions,
  parseCallRtc,
  type CallRtcGrant,
} from "../../shared/communication/callMedia";
import {
  startCallMedia,
  type CallMediaSession,
  type CallMediaState,
  type MediaRoomLike,
} from "../../shared/communication/callMediaSession";
import { nativePeerConnection } from "./callPrejoin";

/**
 * LiveKit room and connect options for one native call (T029.01/.03), the
 * same rules as the web client: adaptive stream, dynacast, simulcast, codec
 * per platform (H.264 on iOS, VP8 on Android), 540p capture and the
 * grant's ICE routes. Stable for the connection.
 */
export function useNativeCallRoomSetup(kind: string, rawRtc: unknown) {
  return useMemo(() => {
    const rtc = parseCallRtc(rawRtc);
    return {
      rtc,
      options: callRoomOptions(kind, Platform.OS === "ios" ? "ios" : "android"),
      connectOptions: callConnectOptions(rtc),
    };
  }, [kind, rawRtc]);
}

/**
 * Supervises the call's media inside LiveKitRoom (T029.03/.04): mirrors the
 * web CallMediaMonitor through the shared session.
 */
export function NativeCallMediaMonitor({
  kind,
  audioOnly,
  rtc,
  reporter,
  onState,
  control,
}: {
  kind: string;
  audioOnly: boolean;
  rtc: CallRtcGrant;
  reporter?: CallReporter;
  onState: (state: CallMediaState) => void;
  control: MutableRefObject<CallMediaSession | undefined>;
}) {
  const room = useRoomContext();
  useEffect(() => {
    if (!room) return;
    const session = startCallMedia(room as unknown as MediaRoomLike, {
      kind,
      audioOnly,
      rtc,
      reporter,
      onState,
      createPeerConnection: nativePeerConnection(),
    });
    control.current = session;
    return () => {
      session.stop();
      if (control.current === session) control.current = undefined;
    };
    // onState is a state setter; the session lives as long as the room and reporter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, reporter, kind, audioOnly, rtc]);
  return null;
}
