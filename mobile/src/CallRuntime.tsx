import { lazy, Suspense, useSyncExternalStore, type ComponentType } from "react";
import { isRunningInExpoGo } from "expo";
import { Platform } from "react-native";
import { useWorkspace } from "./features/shell/WorkspaceProvider";
import type { CallKind } from "./features/calls/engine/callTypes";
import type { PrejoinResult } from "../../shared/communication/callMedia";
import type { RecordingConsentAsk } from "./callRecordingClient";

// Expo Go does not contain LiveKit's native WebRTC modules. Never evaluate
// a module that needs them there, including when the root active-call host is mounted.
type NativeCallRuntime = {
  ActiveCall: ComponentType;
  connectNativeCall?: typeof import("./features/calls/engine/connectCall").connectNativeCall;
  requestCallPermissions?: typeof import("./features/calls/engine/connectCall").requestCallPermissions;
  startNativeChatCall?: typeof import("./features/calls/one/startCall").startCallWithCard;
};
let nativeCalls: Promise<NativeCallRuntime> | undefined;
const waiting = new Set<() => void>();
const onLoad = (listener: () => void) => {
  waiting.add(listener);
  return () => void waiting.delete(listener);
};
const isLoaded = () => !!nativeCalls;

/** The call engine and the call pages. They load with the first call of this app start, not before. */
function loadNativeCalls(): Promise<NativeCallRuntime> {
  if (nativeCalls) return nativeCalls;
  nativeCalls = (async () => {
    try {
      const { registerGlobals } = await import("@livekit/react-native");
      registerGlobals();
      const [{ connectNativeCall, requestCallPermissions }, { CallHost }, { startCallWithCard }] = await Promise.all([
        import("./features/calls/engine/connectCall"),
        import("./features/calls/one/CallHost"),
        import("./features/calls/one/startCall"),
      ]);
      return { ActiveCall: CallHost, connectNativeCall, requestCallPermissions, startNativeChatCall: startCallWithCard };
    } catch {
      return { ActiveCall: () => null };
    }
  })();
  // Later, because the first one to ask may be a component that is being drawn
  void Promise.resolve().then(() => waiting.forEach((listener) => listener()));
  return nativeCalls;
}

function nativePlatform() {
  return Platform.OS === "android" || Platform.OS === "ios";
}
export function supportsNativeCalls() {
  return nativePlatform() && !isRunningInExpoGo();
}

/**
 * T029.02: the native prejoin check (permissions, camera, network) without
 * throwing, so a caller can run it before it takes the answer reservation.
 * Loads the call runtime first: registerGlobals installs the WebRTC device
 * list the camera check reads.
 */
export async function prejoinNativeCall(kind: CallKind): Promise<PrejoinResult> {
  const { requestCallPermissions } = await loadNativeCalls();
  if (!requestCallPermissions)
    return { ok: false, blocking: "This build could not start the call runtime.", audioOnly: false, warning: "" };
  try {
    return await requestCallPermissions(kind);
  } catch (error) {
    return { ok: false, blocking: error instanceof Error ? error.message : "Could not check the microphone.", audioOnly: false, warning: "" };
  }
}

/**
 * Joins an answered call; `checked` is the prejoin result already obtained
 * before /answer, so the person is not prompted twice (T029) and it never
 * re-runs after the answer (T030). `isCurrent` is the native answer's own
 * scope (T030): given, it replaces the read-generation check.
 */
export async function answerNativeCall(
  company: string,
  device: string,
  id: string,
  kind: CallKind,
  checked?: PrejoinResult,
  isCurrent?: () => boolean,
  /** T044: asks for recording consent when the token waits for it. */
  consent?: RecordingConsentAsk,
  via: "token" | "handoff" = "token",
) {
  const { connectNativeCall } = await loadNativeCalls();
  if (!connectNativeCall) throw new Error("This build could not start the call runtime.");
  return connectNativeCall(company, device, id, kind, checked ?? false, isCurrent, via, false, consent);
}

export async function startChatCall(company: string, conversation: string, device: string, kind: CallKind, retryKey: string, isCurrent: () => boolean, consent?: RecordingConsentAsk) {
  const { startNativeChatCall } = await loadNativeCalls();
  if (!startNativeChatCall) throw new Error("This build could not start the call runtime.");
  return startNativeChatCall(company, conversation, device, kind, retryKey, isCurrent, consent);
}
const NativeActiveCall = lazy(async () => ({
  default: (await loadNativeCalls()).ActiveCall,
}));

export function ActiveCall() {
  const { call } = useWorkspace();
  // The pages also draw the card after a call, and the one for a call that did not begin
  const loaded = useSyncExternalStore(onLoad, isLoaded);
  if ((!call && !loaded) || isRunningInExpoGo() || !nativePlatform()) return null;
  return (
    <Suspense fallback={null}>
      <NativeActiveCall />
    </Suspense>
  );
}
