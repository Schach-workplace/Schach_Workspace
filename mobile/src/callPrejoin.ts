import { Platform } from "react-native";
import { requestRecordingPermissionsAsync } from "expo-audio";
import * as ImagePicker from "expo-image-picker";
import {
  evaluatePrejoin,
  type CallPlatform,
  type PrejoinPermission,
  type PrejoinResult,
  type ProbePeerConnection,
} from "../../shared/communication/callMedia";
import { askSystem } from "./features/shell/systemQuestion";

type Permission = { granted: boolean; canAskAgain?: boolean };

export interface NativePrejoinDeps {
  microphone: () => Promise<Permission>;
  camera: () => Promise<Permission>;
  /** Cameras known to WebRTC; null when it cannot tell. */
  videoInputs: () => Promise<number | null>;
  /** false only when the device is known to have no network. */
  online: () => Promise<boolean | null>;
  platform: () => CallPlatform;
}

async function videoInputs(): Promise<number | null> {
  try {
    // registerGlobals() installs react-native-webrtc's mediaDevices.
    const media = (globalThis as { navigator?: { mediaDevices?: { enumerateDevices?: () => Promise<unknown> } } })
      .navigator?.mediaDevices;
    const list = await media?.enumerateDevices?.();
    if (!Array.isArray(list)) return null;
    return list.filter((device) => (device as { kind?: string })?.kind === "videoinput").length;
  } catch {
    return null;
  }
}

async function online(): Promise<boolean | null> {
  try {
    const Network = await import("expo-network");
    const state = await Network.getNetworkStateAsync();
    return state.isConnected === false ? false : null;
  } catch {
    return null;
  }
}

const defaults: NativePrejoinDeps = {
  microphone: () => askSystem(requestRecordingPermissionsAsync),
  camera: () => askSystem(ImagePicker.requestCameraPermissionsAsync),
  videoInputs,
  online,
  platform: () => (Platform.OS === "ios" ? "ios" : "android"),
};

const state = (p: Permission): PrejoinPermission => (p.granted ? "granted" : "denied");

/**
 * Native prejoin check (T029.02), the same decision as the web client
 * (evaluatePrejoin): microphone permission (asked here), camera permission
 * and presence for video calls (a denied or missing camera joins audio
 * only), and the network state. Phones always have a microphone; WebRTC
 * does not list it reliably, so its count is not used.
 */
export async function nativePrejoin(kind: string, deps: NativePrejoinDeps = defaults): Promise<PrejoinResult> {
  const mic = await deps.microphone();
  // Declined at the prompt but still askable: ask again on the next tap
  // rather than sending the person to Settings.
  if (!mic.granted && mic.canAskAgain !== false)
    return { ok: false, blocking: "Microphone permission is required to join a call.", audioOnly: false, warning: "" };
  const microphone = state(mic);
  const camera: PrejoinPermission =
    kind === "video" && microphone === "granted" ? state(await deps.camera()) : "unknown";
  const [cameras, network] = await Promise.all([
    kind === "video" && camera === "granted" ? deps.videoInputs() : Promise.resolve(null),
    deps.online(),
  ]);
  return evaluatePrejoin({
    kind,
    platform: deps.platform(),
    microphone,
    camera,
    audioInputs: null,
    videoInputs: cameras,
    online: network,
  });
}

/** react-native-webrtc's RTCPeerConnection (installed by registerGlobals) for the ICE probe. */
export function nativePeerConnection() {
  const Peer = (globalThis as { RTCPeerConnection?: new (config: unknown) => unknown }).RTCPeerConnection;
  if (typeof Peer !== "function") return undefined;
  return (config: { iceServers: unknown[] }) => new Peer(config) as ProbePeerConnection;
}
