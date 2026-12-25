// M9-T09.1: the check before joining, with the name of what is blocked. The answer of the call engine only has
// a sentence, and the page must know whether the person can still join without the microphone.
import { getRecordingPermissionsAsync } from "expo-audio";
import { Camera } from "expo-camera";
import type { MeetingCallKind, PrejoinDevices, PrejoinResult } from "../../../../../shared/communication/meetingLobby";
import { nativePrejoinDevices } from "../../../prejoinDevices";
import { askSystem } from "../../shell/systemQuestion";

export interface JoinCheck extends PrejoinResult {
  /** The phone does not allow it. Joining without it is possible. */
  microphone?: "blocked";
  /** Off in the settings of the phone, or not there. */
  camera?: "blocked" | "missing";
}

export interface JoinDevices extends PrejoinDevices {
  check(kind: MeetingCallKind): Promise<JoinCheck>;
}

async function check(kind: MeetingCallKind): Promise<JoinCheck> {
  const result = await nativePrejoinDevices().check(kind);
  if (result.ok && !result.audioOnly) return result;
  try {
    if (result.ok) {
      const { granted } = await Camera.getCameraPermissionsAsync();
      return { ...result, camera: granted ? "missing" : "blocked" };
    }
    // Something else stops the person, for example no internet
    if ((await getRecordingPermissionsAsync()).granted) return result;
    if (kind === "audio") return { ...result, microphone: "blocked" };
    // The engine asks for the camera only after the microphone was allowed
    const { granted } = await askSystem(() => Camera.requestCameraPermissionsAsync());
    return { ...result, microphone: "blocked", audioOnly: !granted, ...(granted ? {} : { camera: "blocked" }) };
  } catch {
    return result;
  }
}

export const joinDevices: JoinDevices = { check, release: () => undefined };

/** What the call engine gets, or null when the person cannot join like this. */
export function joinWith(found: JoinCheck | null, withoutMicrophone: boolean): PrejoinResult | null {
  if (!found) return null;
  const { ok, audioOnly, warning, startMuted } = found;
  if (ok) return { ok, blocking: "", audioOnly, warning, ...(startMuted ? { startMuted } : {}) };
  if (!withoutMicrophone || found.microphone !== "blocked") return null;
  return { ok: true, blocking: "", audioOnly, warning, startMuted: true };
}
