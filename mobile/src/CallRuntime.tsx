import { lazy, Suspense, type ComponentType } from "react";
import { isRunningInExpoGo } from "expo";
import { Platform, Text } from "react-native";
import { copy as copyStyle } from "./copy";
import { useWorkspace } from "./Workspace";

// Expo Go does not contain LiveKit's native WebRTC modules. Never evaluate
// either module there, including when the root active-call host is mounted.
type NativeCallRuntime = {
  default: ComponentType<{ focused?: boolean }>;
  ActiveCall: ComponentType;
};
let nativeCalls: Promise<NativeCallRuntime> | undefined;
function loadNativeCalls() {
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
    <Text style={copyStyle.text} accessibilityRole="alert">
      This build could not start the call runtime. Install a Workspace Android
      or iOS build with calling support.
    </Text>
  );
}

function nativePlatform() {
  return Platform.OS === "android" || Platform.OS === "ios";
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

export default function Calls(props: { focused?: boolean }) {
  if (isRunningInExpoGo())
    return (
      <Text style={copyStyle.text}>
        Calls are unavailable in Expo Go. You can test tasks, finance and chat
        here. Audio and video calls require a Workspace development or release
        build.
      </Text>
    );
  if (!nativePlatform()) return <MissingNativeCalls />;
  return (
    <Suspense fallback={<Text>Loading calls…</Text>}>
      <NativeCalls {...props} />
    </Suspense>
  );
}
