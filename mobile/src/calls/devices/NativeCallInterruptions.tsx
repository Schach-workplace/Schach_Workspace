import { useEffect, useRef, useState } from "react";
import { useLocalParticipant, useRoomContext, useTracks } from "@livekit/react-native";
import { Track } from "livekit-client";
import type { CallReporter } from "../../../../shared/communication/callLifecycle";
import {
  callMayRotate,
  createInterruptionController,
  type InterruptionEvent,
  type InterruptionState,
} from "../../../../shared/communication/callInterruptions";
import { callMediaCall, onCallMediaEvent } from "./nativeCallMedia";

/**
 * T032.04 on phones: a phone call, Siri or another app taking the audio
 * pauses the microphone and restores it afterwards; the camera pauses in
 * the background and comes back in the foreground; the call screen may
 * rotate while it shows video or a shared screen. Replaces the earlier
 * camera-off-in-background rule (the camera now also comes back).
 */
export function NativeCallInterruptions({
  kind,
  foreground,
  reporter,
  onState,
}: {
  kind: string;
  foreground: boolean;
  reporter?: CallReporter;
  onState: (state: InterruptionState) => void;
}) {
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const room = useRoomContext() as unknown as { state?: string };
  const live = useRef({ localParticipant, isMicrophoneEnabled, isCameraEnabled, room });
  live.current = { localParticipant, isMicrophoneEnabled, isCameraEnabled, room };
  const stateRef = useRef(onState);
  stateRef.current = onState;
  // The reporter of the current reservation (T028), read at report time.
  const reporterRef = useRef(reporter);
  reporterRef.current = reporter;
  const remoteShare = useTracks([Track.Source.ScreenShare]).some(
    (track) => track.source === Track.Source.ScreenShare && !track.participant.isLocal,
  );
  const [controller] = useState(() =>
    createInterruptionController(
      {
        microphoneEnabled: () => live.current.isMicrophoneEnabled,
        cameraEnabled: () => live.current.isCameraEnabled,
        setMicrophoneEnabled: (on) => live.current.localParticipant.setMicrophoneEnabled(on),
        setCameraEnabled: (on) => live.current.localParticipant.setCameraEnabled(on),
        connected: () => (live.current.room?.state ?? "connected") === "connected",
      },
      {
        reporter: {
          get closed() {
            return reporterRef.current?.closed ?? true;
          },
          stop: () => reporterRef.current?.stop(),
          report: (...args) => reporterRef.current?.report(...args) ?? Promise.resolve(),
        },
        onState: (state) => stateRef.current(state),
      },
    ),
  );

  useEffect(
    () => onCallMediaEvent("onInterruption", (event: InterruptionEvent) => void controller.handle(event)),
    [controller],
  );
  useEffect(() => {
    void controller.foreground(foreground);
  }, [controller, foreground]);

  const rotate = callMayRotate({ kind, remoteShare });
  useEffect(() => {
    callMediaCall("allowRotation", rotate);
    return () => callMediaCall("allowRotation", false);
  }, [rotate]);
  return null;
}
