// T038.01 on mobile: the prejoin device seam (shared PrejoinDevices) on
// T029's native prejoin check (prejoinNativeCall: microphone and camera
// permission, cameras, network). A blocked microphone blocks the join; a
// blocked or missing camera joins with audio only. There is no native preview
// here: the call screen shows the camera once joined.
import {
  prejoinFromFailure,
  type MeetingCallKind,
  type PrejoinDevices,
  type PrejoinResult,
} from "../../shared/communication/meetingLobby";

type Prejoin = (kind: MeetingCallKind) => Promise<PrejoinResult>;

// Loaded on demand, through the call runtime: Expo Go has no WebRTC module.
const loadPrejoin: Prejoin = async (kind) => (await import("./CallRuntime")).prejoinNativeCall(kind);

export function nativePrejoinDevices(prejoin: Prejoin = loadPrejoin): PrejoinDevices {
  async function check(kind: MeetingCallKind): Promise<PrejoinResult> {
    try {
      return await prejoin(kind);
    } catch (e) {
      return prejoinFromFailure(kind, "microphone", e instanceof Error && e.message ? e.message : "Could not check the microphone.");
    }
  }
  return { check, release: () => undefined };
}
