// M8-T01.2: starts and joins a call on this phone, without any screen. The order of the steps matters:
// permission, seat, audio. A step that fails gives back what the ones before it took.
import { NativeModules, Platform } from "react-native";
import { AudioSession } from "@livekit/react-native";
import type { PrejoinResult } from "../../../../../shared/communication/callMedia";
import { holdCallAudio, releaseCallAudio } from "../../../callAudio";
import { joinNativePlace } from "../../../callPlace";
import { nativePrejoin } from "../../../callPrejoin";
import { withRecordingConsent, type RecordingConsentAsk } from "../../../callRecordingClient";
import { beginNativeCallAudio, endNativeCallAudio, nativeCallOwnsAudio } from "../../../callsNative/activeCall";
import { iosCallKitOwnsAudio } from "../../../callsNative/iosCallKitState";
import { client } from "../../../client";
import type { CallConnection } from "../../shell/workspaceTypes";
import type { CallKind } from "./callTypes";
import { createPendingCall } from "./pendingCall";

export function stopNativeCall(callId?: string) {
  // T030: ends the Android Telecom call this app owns (a no-op elsewhere).
  // Named, it ends that call only: another call the person answered from the
  // OS meanwhile keeps its Telecom call (T033 batch 2b).
  if (callId === undefined || nativeCallOwnsAudio(callId)) endNativeCallAudio();
  // T031: CallKit deactivates the audio session of a call it answered itself;
  // every other call (and a start the server refused) stops it here.
  // T041: voice notes get the audio back once the call's session stopped,
  // on every path.
  releaseCallAudio(iosCallKitOwnsAudio(callId) ? Promise.resolve() : Promise.resolve(AudioSession.stopAudioSession()));
  if (Platform.OS === "android") NativeModules.SchachCallService?.stop();
}

/**
 * T029.02: the native prejoin check (microphone and camera permission,
 * camera presence, network); a blocking result throws its explanation. A
 * denied or missing camera does not throw: the call joins audio only with a
 * warning.
 */
export async function requestCallPermissions(kind: string) {
  const check = await nativePrejoin(kind);
  if (!check.ok) throw new Error(check.blocking);
  return check;
}

export async function connectNativeCall(
  company: string,
  deviceId: string,
  id: string,
  kind: string,
  // true: the caller already checked (older call sites); or the check itself.
  checked: boolean | PrejoinResult = false,
  // T030: the native answer's own scope (company and person still current).
  // Given, a read-generation change (the app backgrounded) does not abort
  // the join; without it the generation decides, as before.
  isCurrent?: () => boolean,
  // T033.03: "handoff" moves the person's live call to this device.
  via: "token" | "handoff" = "token",
  // T043: the session is a stage; this build joins it muted.
  stage = false,
  // T044: shows the consent sheet when the token waits for this person's
  // recording consent; without it such a join is refused with an explanation.
  consent?: RecordingConsentAsk,
) {
  const { token, endpoint } = client;
  // The system permission prompt can background the app and invalidate the
  // read generation while keeping the same authenticated account.
  let prejoin: PrejoinResult =
    checked === true ? { ok: true, blocking: "", audioOnly: false, warning: "" } : checked || (await requestCallPermissions(kind));
  if (!token || token !== client.token || endpoint !== client.endpoint)
    throw new Error("The account changed during call setup.");
  const generation = client.generation;
  const check = () => {
    const current = isCurrent ? isCurrent() : generation === client.generation;
    if (!current || token !== client.token || endpoint !== client.endpoint)
      throw new Error("Company or session changed during call setup.");
  };
  let moved: CallConnection | undefined;
  try {
    // T030: a call request (contextual 403/404, not cancelled by the read
    // generation, bounded by its own timeout). A 403/404 here throws to the
    // caller (the catch below stops the native call first); it is not a
    // change of company access, so no global scope reset runs.
    // T042: a meeting's call is joined where the server has the person (the
    // main room or a breakout room); a stage is never a meeting's call.
    // T044: a recording waiting for this person's consent is answered (the
    // consent sheet) before the token or the handoff is retried once (only
    // the main room is recorded; a breakout room never asks).
    const current = () => {
      try {
        check();
        return true;
      } catch {
        return false;
      }
    };
    const connection = await withRecordingConsent(company, id, () =>
      via === "token" && !stage
        ? joinNativePlace(company, deviceId, id, current, { lifecycleReports: true })
        : client.requestCall<CallConnection>(
            `/companies/${company}/calls/${id}/${via}`, "POST",
            via === "token"
              ? { deviceId, lifecycleReports: true, stage: true }
              // T043: this build joins a stage muted (an older one is refused).
              : { deviceId, stage: true },
          ), consent);
    moved = connection;
    // T030: a check passed in ran before /answer and never runs again after
    // it; a call that turns out to be video then joins audio only.
    if (connection.call.kind !== kind)
      prejoin = typeof checked === "object" ? { ...prejoin, audioOnly: true } : await requestCallPermissions(connection.call.kind);
    check();
    // T041: voice notes stop first: they share the phone's one audio session
    // (Telecom's or this app's).
    await holdCallAudio();
    // T030.03: Android Telecom owns audio focus and routing when it accepts
    // the call; otherwise the previous foreground service and AudioSession.
    const telecom = Platform.OS === "android" &&
      (await beginNativeCallAudio(company, id, connection.call.kind, !!connection.call.createdBy && connection.call.createdBy === client.userId));
    if (Platform.OS === "android" && !telecom) {
      if (!NativeModules.SchachCallService)
        throw new Error("Install the current native development build to use calling.");
      await NativeModules.SchachCallService.start();
    }
    if (!telecom) {
      await AudioSession.configureAudio({ ios: { defaultOutput: "earpiece" } });
      await AudioSession.startAudioSession();
    }
    check();
    // The token took this device's answer reservation (T028); reports name it.
    return { ...connection, deviceId, prejoin: { audioOnly: prejoin.audioOnly, warning: prejoin.warning, ...(prejoin.startMuted ? { startMuted: true } : {}) } };
  } catch (e) {
    stopNativeCall();
    // A token or handoff may have reserved a seat before audio setup failed.
    // Release this reservation instead of holding the call for nobody.
    const reservationId = moved?.participant?.reservationId;
    if (reservationId)
      void client
        .request(`/companies/${company}/calls/${id}/participant`, "POST", { deviceId, reservationId, seq: 1, event: "left", reason: "error" })
        .catch(() => {});
    throw e;
  }
}

export async function startNativeChatCall(company: string, conversation: string, device: string, kind: CallKind, retryKey: string, isCurrent: () => boolean, consent?: RecordingConsentAsk) {
  const { token, endpoint } = client;
  if (Platform.OS === "android" && !NativeModules.SchachCallService)
    throw new Error("Install the current native development build to use calling.");
  const check = await requestCallPermissions(kind);
  if (!isCurrent() || !token || token !== client.token || endpoint !== client.endpoint)
    throw new Error("The account changed during call setup.");
  const attempt = createPendingCall("", company, conversation, kind, retryKey);
  const { id } = await client.request<{ id: string }>(attempt.path, "POST", attempt.body);
  if (!isCurrent()) throw new Error("The conversation changed during call setup.");
  return connectNativeCall(company, device, id, kind, check, isCurrent, "token", false, consent);
}
