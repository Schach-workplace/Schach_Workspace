// M8-T02.3: the microphone, camera and push to talk of the running call. The caller gives the room from
// useCallRoom(), because the controls are drawn outside <CallRoom> (see callRoomContext.ts).
import { useEffect, useMemo, useState } from "react";
import { useLocalParticipant } from "@livekit/react-native";
import { Track } from "livekit-client";
import { callDevicePreferences } from "../../../../../shared/communication/callDevices";
import { nativeMicrophoneSwitch } from "../../../calls/devices/microphoneSwitch";
import { usePushToTalk } from "../../../pushToTalk";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { CallRoomState } from "./callRoomContext";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function useCallMedia({
  video,
  facing,
  setFacing,
  deviceScope,
  userChanged,
  pushToTalk,
  setPushToTalkOn,
}: Pick<CallRoomState, "video" | "facing" | "setFacing" | "deviceScope" | "userChanged" | "pushToTalk" | "setPushToTalkOn">) {
  const w = useWorkspace();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled, lastMicrophoneError, lastCameraError } = useLocalParticipant();
  const [changing, setChanging] = useState<"" | "microphone" | "camera" | "switch">("");
  const [problem, setProblem] = useState("");
  // T032 + T034 (batch 2): one microphone switch for the button and
  // push-to-talk; with push-to-talk on, the hold button replaces the
  // microphone button (one microphone control at a time).
  const microphone = useMemo(
    () => nativeMicrophoneSwitch(localParticipant, () => userChanged("microphone")),
    [localParticipant, userChanged],
  );
  const talk = usePushToTalk(microphone, pushToTalk);
  const talkOn = !!talk?.enabled;
  useEffect(() => setPushToTalkOn(talkOn), [talkOn, setPushToTalkOn]);
  useEffect(() => () => setPushToTalkOn(false), [setPushToTalkOn]);

  function failed(text: string) {
    setProblem(text);
    w.setError(text);
  }
  async function toggle(device: "microphone" | "camera") {
    setChanging(device);
    setProblem("");
    try {
      if (device === "microphone") await microphone.setMicrophoneEnabled(!isMicrophoneEnabled);
      else {
        userChanged(device);
        await localParticipant.setCameraEnabled(!isCameraEnabled, { facingMode: facing });
      }
    } catch (e) {
      failed(`Could not change the ${device}: ${message(e)}`);
    } finally {
      setChanging("");
    }
  }
  const camera = video ? localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack : undefined;
  async function switchCamera() {
    if (!camera || !isCameraEnabled || changing) return;
    const next = facing === "user" ? "environment" : "user";
    setChanging("switch");
    setProblem("");
    try {
      await camera.restartTrack({ facingMode: next });
      setFacing(next);
      // T032.01: the chosen camera is remembered for the next call.
      if (deviceScope) callDevicePreferences.set(deviceScope, { facing: next });
    } catch (e) {
      failed(`Could not switch cameras: ${message(e)}`);
    } finally {
      setChanging("");
    }
  }
  return {
    microphoneOn: isMicrophoneEnabled,
    cameraOn: isCameraEnabled,
    /** A change is under way: its buttons wait. */
    changing: !!changing,
    canSwitchCamera: !!camera && isCameraEnabled && !changing,
    toggleMicrophone: () => toggle("microphone"),
    toggleCamera: () => toggle("camera"),
    switchCamera,
    /** null when this call or phone has no push to talk. */
    talk,
    talkOn,
    problem:
      problem ||
      (lastMicrophoneError && `Microphone: ${lastMicrophoneError.message}`) ||
      (lastCameraError && `Camera: ${lastCameraError.message}`) ||
      "",
  };
}
