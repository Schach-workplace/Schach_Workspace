// T038.01 on mobile: the prejoin device seam (shared PrejoinDevices) through
// the existing permission check, requestCallPermissions (Calls.tsx), which
// throws a person-readable message when the microphone (or, for video, the
// camera) is not allowed. T029/T032 make it return a PrejoinResult
// (nativePrejoin); at merge, check() becomes that call. There is no native
// preview here: the call screen shows the camera once joined.
import {
  PREJOIN_OK,
  prejoinFromFailure,
  type MeetingCallKind,
  type PrejoinDevices,
  type PrejoinResult,
} from "../../shared/communication/meetingLobby";

type Request = (kind: string) => Promise<void>;

const loadRequest: Request = async (kind) => (await import("./Calls")).requestCallPermissions(kind);

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export function nativePrejoinDevices(request: Request = loadRequest): PrejoinDevices {
  async function check(kind: MeetingCallKind): Promise<PrejoinResult> {
    try {
      await request("audio");
    } catch (e) {
      return prejoinFromFailure(kind, "microphone", message(e, "Microphone permission is required to join a call."));
    }
    if (kind !== "video") return PREJOIN_OK;
    try {
      await request("video");
      return PREJOIN_OK;
    } catch (e) {
      return prejoinFromFailure(kind, "camera", message(e, "Camera permission is off, so you will join with audio only."));
    }
  }
  return { check, release: () => undefined };
}
