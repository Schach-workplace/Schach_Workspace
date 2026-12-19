import { lazy, Suspense, type ComponentType } from "react";
import { isRunningInExpoGo } from "expo";
import { Platform } from "react-native";
import { Text, Box } from "./GluestackUI";
import { EmptyState, ScreenHeading, StatusNotice } from "./MobileUI";
import { useWorkspace } from "./Workspace";
import type { CallKind } from "./Calls";
import type { PrejoinResult } from "../../shared/communication/callMedia";
import type { RecordingConsentAsk } from "./callRecordingClient";

// Expo Go does not contain LiveKit's native WebRTC modules. Never evaluate
// either module there, including when the root active-call host is mounted.
type CallScreenProps = { focused?: boolean; initialConversation?: string; initialKind?: CallKind };
type NativeCallRuntime = {
  default: ComponentType<CallScreenProps>;
  ActiveCall: ComponentType;
  connectNativeCall?: typeof import("./Calls").connectNativeCall;
  requestCallPermissions?: typeof import("./Calls").requestCallPermissions;
  startNativeChatCall?: typeof import("./Calls").startNativeChatCall;
};
let nativeCalls: Promise<NativeCallRuntime> | undefined;
function loadNativeCalls(): Promise<NativeCallRuntime> {
  return (nativeCalls ??= (async () => {
    try {
      const { registerGlobals } = await import("@livekit/react-native");
      registerGlobals();
      return await import("./Calls");
    } catch {
      return { default: MissingNativeCalls, ActiveCall: () => null };
    }
  })());
}

function MissingNativeCalls() {
  return (
    <Box>
      <ScreenHeading title="Calls" />
      <StatusNotice tone="error">
        This build could not start the call runtime. Install a Workspace Android
        or iOS build with calling support.
      </StatusNotice>
    </Box>
  );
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
const NativeCalls = lazy(loadNativeCalls);
const NativeActiveCall = lazy(async () => ({
  default: (await loadNativeCalls()).ActiveCall,
}));

export function ActiveCall() {
  const { call } = useWorkspace();
  if (!call || isRunningInExpoGo() || !nativePlatform()) return null;
  return (
    <Suspense fallback={null}>
      <NativeActiveCall />
    </Suspense>
  );
}

export default function Calls(props: CallScreenProps) {
  if (isRunningInExpoGo())
    return (
      <Box>
        <ScreenHeading title={props.initialKind === "audio" ? "Audio call" : props.initialKind === "video" ? "Video call" : "Calls"} />
        <EmptyState
          title="Calls are unavailable in Expo Go"
          description="Audio and video calls require a Workspace development or release build."
        />
      </Box>
    );
  if (!nativePlatform()) return <MissingNativeCalls />;
  return (
    <Suspense fallback={<Text>Loading calls…</Text>}>
      <NativeCalls {...props} />
    </Suspense>
  );
}
