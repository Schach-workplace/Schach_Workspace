// M8-T02.2: holds the one connection of the running call and everything that works without being seen.
// It stands around the call screen, never inside it: making the call small or changing the page keeps
// the call. Screens inside read the call with useCallRoom().
import { useEffect, useRef, type ReactNode } from "react";
import { Platform } from "react-native";
import { LiveKitRoom, useRoomContext } from "@livekit/react-native";
import { bindCallLifecycleRoom, type CallReporter } from "../../../../../shared/communication/callLifecycle";
import { trackCallMediaIntent, type CallMediaIntent } from "../../../../../shared/communication/callReconnect";
import { NativeCallMediaMonitor } from "../../../CallMedia";
import { NativeCallInterruptions } from "../../../calls/devices/NativeCallInterruptions";
import { IosCallKitRoomBridge } from "../../../callsNative/IosCallKitRoomBridge";
import { NativeCallSession } from "../../../callsNative/NativeCallSession";
import { LocalCallMedia, useCallBreakouts } from "../../meetings/tools/useBreakouts";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { CallRoomContext } from "./callRoomContext";
import { useActiveCall, type ActiveCallOptions } from "./useActiveCall";

/** Remembers what this phone sends, so a renewed connection sends the same (T033). */
function MediaIntent({ intent }: { intent: CallMediaIntent }) {
  const room = useRoomContext();
  useEffect(() => (room ? trackCallMediaIntent(room as never, intent) : undefined), [room, intent]);
  return null;
}

/** Binds the LiveKit room of this call to the shared lifecycle reporter. */
function LifecycleEvents({ reporter }: { reporter: CallReporter }) {
  const room = useRoomContext();
  useEffect(() => bindCallLifecycleRoom(room, reporter), [room, reporter]);
  return null;
}

/** Nothing without a running call. */
export function CallRoom({ children }: { children: ReactNode }) {
  const w = useWorkspace();
  const { call } = w;
  // T042: the call follows its person between a meeting's rooms. The place
  // outlives each room's screen (a move remounts it), so the microphone and
  // camera are kept across a move and a move never unmutes anyone.
  const over = useRef<() => void>(() => w.setCall(null));
  const breakouts = useCallBreakouts({
    company: call?.companyId || w.company,
    device: call?.deviceId || w.device,
    connection: call,
    onMove: (next) => {
      const from = w.call;
      w.setCall({ ...next, deviceId: next.deviceId ?? from?.deviceId, prejoin: from?.prejoin, companyId: from?.companyId });
    },
    onOver: () => over.current(),
    onRefused: (e) => w.setError(e instanceof Error ? e.message : String(e)),
  });
  if (!call) return null;
  // Each place is its own room: its own reservation (main) or grant (room). A
  // call answered from the OS while another call is on screen, or after one
  // moved to another device, starts fresh too.
  const place = call.place ? `:${call.place.place}:${call.place.roomId}:${call.place.place === "room" ? call.token : ""}` : "";
  return (
    <ConnectedRoom
      key={`${call.call.id}:${call.participant?.reservationId ?? ""}${place}`}
      connection={call}
      breakouts={breakouts}
      setPlaceLost={(lost) => {
        over.current = lost;
      }}
    >
      {children}
    </ConnectedRoom>
  );
}

function ConnectedRoom({ children, ...options }: ActiveCallOptions & { children: ReactNode }) {
  const w = useWorkspace();
  const { state, room, helpers } = useActiveCall(options);
  const { connection, breakouts, minimized } = state;
  const { id, kind } = connection.call;
  return (
    <LiveKitRoom {...room}>
      <NativeCallMediaMonitor
        kind={kind}
        audioOnly={helpers.audioOnly}
        rtc={helpers.rtc}
        reporter={helpers.reporter}
        onState={helpers.onMediaState}
        control={helpers.mediaControl}
      />
      {/* T032.04: phone calls, Siri, audio focus, background and rotation. */}
      <NativeCallInterruptions
        kind={state.video ? "video" : kind}
        foreground={w.foreground}
        minimized={minimized}
        reporter={helpers.reporter}
        controller={helpers.interruptions}
        onState={helpers.setInterruption}
        pushToTalk={helpers.keepMicrophoneOff}
      />
      {helpers.reporter && <LifecycleEvents reporter={helpers.reporter} />}
      {helpers.joined && breakouts.remember && <LocalCallMedia onChange={breakouts.remember} />}
      <MediaIntent intent={helpers.mediaIntent} />
      <NativeCallSession callId={id} onHangUp={helpers.hangUp} />
      {Platform.OS === "ios" && <IosCallKitRoomBridge callId={id} />}
      <CallRoomContext.Provider value={state}>{children}</CallRoomContext.Provider>
    </LiveKitRoom>
  );
}
