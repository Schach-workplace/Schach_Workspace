// T031: the typed contract of the local Expo module "SchachCallKit"
// (mobile/modules/schach-callkit/ios/SchachCallKitModule.swift). iOS only;
// every other platform, Expo Go and the test runner get undefined.
import { Platform } from "react-native";
import * as Expo from "expo";
import type { CxEndedReason } from "./iosCallKitPolicy";

export type IosCallKitEventName =
  | "voipToken"
  | "voipTokenInvalidated"
  | "incomingPush"
  | "cancelPush"
  | "answer"
  | "end"
  | "mute"
  | "audioActivated"
  | "audioDeactivated"
  | "reportFailed";

export interface IosCallKitPendingEvent {
  name: IosCallKitEventName;
  body: Record<string, unknown>;
}

export interface IosCallKitNative {
  /** Events emitted before JavaScript listened (cold launch by a VoIP push). */
  takePendingEvents(): IosCallKitPendingEvent[];
  /** Turns PushKit on (after sign-in); the token arrives as "voipToken". */
  enableVoIP(): void;
  isVoIPEnabled(): boolean;
  voipRegistration(): { token: string; environment: string } | null;
  /** Reports a ring the app found itself (no push yet) to CallKit. */
  reportIncomingCall(invitation: Record<string, unknown>): Promise<void>;
  /** The call ended for a reason outside this device's UI. */
  reportEnded(callId: string, reason: CxEndedReason): void;
  /** The app ended the call: CallKit ends its UI and audio session. */
  requestEnd(callId: string): void;
  fulfillAnswer(callId: string): void;
  failAnswer(callId: string, reason: CxEndedReason): void;
  startOutgoingCall(callId: string, kind: string, displayName: string): void;
  reportOutgoingConnected(callId: string): void;
  setMuted(callId: string, muted: boolean): void;
  /** CallKit owns the audio session for a call (LiveKit must not toggle it). */
  managesAudio(): boolean;
  /** Ends every CallKit call and stops VoIP pushes (sign-out). */
  signOut(): void;
  addListener(event: IosCallKitEventName, listener: (body: Record<string, unknown>) => void): { remove(): void };
}

let override: IosCallKitNative | null | undefined;
let loaded: IosCallKitNative | null | undefined;

/** Tests (and only tests) replace the native module. */
export function setIosCallKitNativeForTests(native: IosCallKitNative | null | undefined) {
  override = native;
}

export function iosCallKitNative(): IosCallKitNative | undefined {
  if (override !== undefined) return override ?? undefined;
  if (Platform.OS !== "ios") return undefined;
  if (loaded === undefined) {
    try {
      if (Expo.isRunningInExpoGo()) loaded = null;
      else loaded = (Expo.requireOptionalNativeModule?.("SchachCallKit") as IosCallKitNative | null) ?? null;
    } catch {
      loaded = null;
    }
  }
  return loaded ?? undefined;
}
