import { useEffect, useMemo } from "react";
import { Platform } from "react-native";
import { useRoomContext } from "@livekit/react-native";
import { callRoomSetup } from "../../shared/communication/callMedia";
import { mountCallMedia, type CallMediaMonitorProps } from "../../shared/communication/callMediaSession";
import { nativePeerConnection } from "./callPrejoin";

/**
 * LiveKit room and connect options for one native call (T029.01/.03), the
 * same shared callRoomSetup as the web client (540p capture; H.264 on iOS
 * only when the server enables the codec preference). Stable for the
 * connection.
 */
export function useNativeCallRoomSetup(kind: string, rawRtc: unknown) {
  return useMemo(() => callRoomSetup(kind, rawRtc, Platform.OS === "ios" ? "ios" : "android"), [kind, rawRtc]);
}

/** Supervises the call's media inside LiveKitRoom: the shared session, as on the web. */
export function NativeCallMediaMonitor(props: CallMediaMonitorProps) {
  const room = useRoomContext();
  const { kind, audioOnly, rtc, reporter } = props;
  useEffect(
    () => (room ? mountCallMedia(room, props, nativePeerConnection()) : undefined),
    // onState is a state setter and control a ref; the session lives as long as the room and reporter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [room, reporter, kind, audioOnly, rtc],
  );
  return null;
}
