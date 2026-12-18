import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { useLocalParticipant, useRoomContext, useTracks } from "@livekit/react-native";
import { Track } from "livekit-client";
import {
  callMayRotate,
  createInterruptionController,
  type InterruptionController,
  type InterruptionEvent,
  type InterruptionReporter,
  type InterruptionState,
} from "../../../../shared/communication/callInterruptions";
import { callMediaCall, onCallMediaEvent } from "./nativeCallMedia";

/**
 * T032.04 on phones: a phone call, Siri or another app taking the audio
 * pauses the microphone and restores it afterwards; the camera pauses in
 * the background and comes back in the foreground; the call screen may
 * rotate while it shows video or a shared screen. Replaces the earlier
 * camera-off-in-background rule (the camera now also comes back). A camera
 * that comes on while the app is in the background (a delayed camera start)
 * is turned off again and comes back in the foreground.
 *
 * The reporter is injected as is (T028's reporter for the current
 * reservation) and read when reporting. `controller` receives the
 * controller so the mute and camera buttons can call `userChanged`.
 */
export function NativeCallInterruptions({
  kind,
  foreground,
  minimized = false,
  reporter,
  pushToTalk = false,
  controller: controllerOut,
  onState,
}: {
  kind: string;
  foreground: boolean;
  /** T041.01: the call is in the mini-player (the camera pauses). */
  minimized?: boolean;
  reporter?: InterruptionReporter;
  /** Push to talk: an interruption ends with the microphone still off. */
  pushToTalk?: boolean;
  controller?: MutableRefObject<InterruptionController | null>;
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
  const pttRef = useRef(pushToTalk);
  pttRef.current = pushToTalk;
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
        reporter: () => reporterRef.current,
        pushToTalk: () => pttRef.current,
        onState: (state) => stateRef.current(state),
      },
    ),
  );

  useEffect(
    () => onCallMediaEvent("onInterruption", (event: InterruptionEvent) => void controller.handle(event)),
    [controller],
  );
  useEffect(() => {
    if (!controllerOut) return;
    controllerOut.current = controller;
    return () => {
      if (controllerOut.current === controller) controllerOut.current = null;
    };
  }, [controller, controllerOut]);
  useEffect(() => {
    void controller.foreground(foreground);
  }, [controller, foreground]);
  useEffect(() => {
    void controller.minimized(minimized);
  }, [controller, minimized]);
  // A camera that comes on by itself while paused goes off again (the controller decides).
  const cameraWas = useRef(isCameraEnabled);
  useEffect(() => {
    const was = cameraWas.current;
    cameraWas.current = isCameraEnabled;
    if (isCameraEnabled && !was) void controller.cameraChanged();
  }, [controller, isCameraEnabled]);

  const rotate = callMayRotate({ kind, remoteShare });
  useEffect(() => {
    callMediaCall("allowRotation", rotate);
    return () => callMediaCall("allowRotation", false);
  }, [rotate]);
  return null;
}
