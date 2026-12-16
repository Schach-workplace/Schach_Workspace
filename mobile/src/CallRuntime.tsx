import { lazy, Suspense, type ComponentType } from "react";
import { isRunningInExpoGo } from "expo";
import { Platform } from "react-native";
import { Text, Box } from "./GluestackUI";
import { EmptyState, ScreenHeading, StatusNotice } from "./MobileUI";
import { useWorkspace } from "./Workspace";
import type { CallKind } from "./Calls";

// Expo Go does not contain LiveKit's native WebRTC modules. Never evaluate
// either module there, including when the root active-call host is mounted.
type CallScreenProps = { focused?: boolean; initialConversation?: string; initialKind?: CallKind };
type NativeCallRuntime = {
  default: ComponentType<CallScreenProps>;
  ActiveCall: ComponentType;
  connectNativeCall?: typeof import("./Calls").connectNativeCall;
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

export async function answerNativeCall(
  company: string,
  device: string,
  id: string,
  kind: CallKind,
  // T030: the prejoin the caller already ran before /answer (never re-run after it).
  checked?: Parameters<NonNullable<NativeCallRuntime["connectNativeCall"]>>[4],
  isCurrent?: () => boolean,
) {
  const { connectNativeCall } = await loadNativeCalls();
  if (!connectNativeCall) throw new Error("This build could not start the call runtime.");
  return connectNativeCall(company, device, id, kind, checked, isCurrent);
}

export async function startChatCall(company: string, conversation: string, device: string, kind: CallKind, retryKey: string, isCurrent: () => boolean) {
  const { startNativeChatCall } = await loadNativeCalls();
  if (!startNativeChatCall) throw new Error("This build could not start the call runtime.");
  return startNativeChatCall(company, conversation, device, kind, retryKey, isCurrent);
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
