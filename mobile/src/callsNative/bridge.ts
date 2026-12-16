// T030: the JS side of the Android native call bridge (SchachNativeCalls,
// generated into the Android project by plugins/withNativeCalls.js).
//
// The native layer rings through Android Telecom (androidx.core:core-telecom)
// with a CallStyle notification, a full-screen incoming-call activity and a
// phoneCall foreground service. It never decides a call outcome: it mirrors
// what this module tells it after the server (T028) was asked. Every method
// is optional at runtime: an older development build, iOS, web and Expo Go
// have no module and keep the in-app ringing (IncomingCall).
import { NativeEventEmitter, NativeModules, Platform } from "react-native";
import { setNativeCallSurface, type NativeDismissReason } from "../../../shared/communication/nativeCallMirror";

/** The capability this build declares when it registers its device. */
export const ANDROID_TELECOM_DELIVERY = "android_telecom_v1";

/** The headless JS task the native layer starts (validate, decline). */
export const NATIVE_CALL_TASK = "SchachNativeCall";

/** Audio endpoints as Telecom reports them (CallEndpointCompat types). */
export type NativeAudioRoute = "earpiece" | "speaker" | "bluetooth" | "wired_headset" | "streaming";

export interface NativeAudioState {
  /** True while a Telecom call owns audio focus and routing for this app. */
  owned: boolean;
  current: NativeAudioRoute | "";
  available: NativeAudioRoute[];
  /** The OS (a headset button, a car, Telecom) muted the call. */
  muted: boolean;
}

/** An action taken on the native surface, delivered once. */
export interface NativeCallAction {
  action: "answer" | "decline" | "validate" | "hangup" | "dismissed";
  callId: string;
  companyId: string;
  eventId?: string;
  kind?: "audio" | "video";
  expiresAt?: number;
  reason?: string;
}

export interface SchachNativeCallsModule {
  /** "android_telecom_v1" when this device can ring natively now, else "". */
  capability(): Promise<string>;
  /** Allows invitation pushes to ring (after the device registered the capability). */
  arm(): Promise<void>;
  /** Sign-out: disarms, ends every native call, stops ringing and drops queued actions. */
  reset(reason: string): Promise<void>;
  /** A denial that keeps the session: stops ringing only (stays armed; active calls untouched). */
  dismissRinging(reason: string): Promise<void>;
  /** The server confirmed the invitation: show the caller and keep ringing. False when no longer ringing. */
  confirmIncoming(callId: string, callerName: string, conversationName: string, kind: string): Promise<boolean>;
  /** Stops ringing for a call that is gone (answered elsewhere, cancelled, ...). */
  dismissIncoming(callId: string, reason: string): Promise<void>;
  /** The native state of a call ("provisional", "ringing", "answering", "connecting", "active"), "" when gone. */
  callState(callId: string): Promise<string>;
  /** The server reservation was taken on this device: Telecom answers the call. */
  markAnswered(callId: string): Promise<void>;
  /** Registers (or adopts) the call with Telecom for media; true when Telecom owns audio. */
  startCall(callId: string, companyId: string, kind: string, displayName: string, outgoing: boolean): Promise<boolean>;
  /** Media flows: Telecom marks the call active. */
  setCallActive(callId: string): Promise<void>;
  /** Ends the active native call (left, ended, failed). */
  endCall(callId: string, reason: string): Promise<void>;
  requestAudioRoute(route: string): Promise<boolean>;
  audioState(): Promise<NativeAudioState>;
  /** Actions queued while JS was not running (JSON array of NativeCallAction). */
  takePendingActions(): Promise<string>;
  addListener(event: string): void;
  removeListeners(count: number): void;
}

export const NATIVE_CALL_ACTION_EVENT = "SchachNativeCallAction";
export const NATIVE_CALL_AUDIO_EVENT = "SchachNativeCallAudio";
/** Actions were queued (an answer): take them with takePendingNativeActions. */
export const NATIVE_CALL_PENDING_EVENT = "SchachNativeCallPending";

/** The native module on Android builds that include it, else undefined. */
export function nativeCalls(): SchachNativeCallsModule | undefined {
  try {
    if (Platform.OS !== "android") return undefined;
    return (NativeModules as { SchachNativeCalls?: SchachNativeCallsModule } | undefined)?.SchachNativeCalls;
  } catch {
    // A host without NativeModules (tests, a partial react-native mock).
    return undefined;
  }
}

let emitter: NativeEventEmitter | undefined;
function events() {
  const module = nativeCalls();
  if (!module) return undefined;
  emitter ??= new NativeEventEmitter(module as never);
  return emitter;
}

export function onNativeCallAction(listener: (action: NativeCallAction) => void): () => void {
  const subscription = events()?.addListener(NATIVE_CALL_ACTION_EVENT, (raw: unknown) => {
    const action = parseNativeCallAction(raw);
    if (action) listener(action);
  });
  return () => subscription?.remove();
}

/** One drain path for queued actions, so an answer is never handled twice. */
export function onNativeCallPending(listener: () => void): () => void {
  const subscription = events()?.addListener(NATIVE_CALL_PENDING_EVENT, () => listener());
  return () => subscription?.remove();
}

export function onNativeAudio(listener: (state: NativeAudioState) => void): () => void {
  const subscription = events()?.addListener(NATIVE_CALL_AUDIO_EVENT, (raw: unknown) => listener(parseNativeAudioState(raw)));
  return () => subscription?.remove();
}

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const ACTIONS = ["answer", "decline", "validate", "hangup", "dismissed"] as const;

/** Validates an action from the native layer (event, queue or headless task). */
export function parseNativeCallAction(raw: unknown): NativeCallAction | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!(ACTIONS as readonly unknown[]).includes(r.action)) return null;
  if (typeof r.callId !== "string" || !ID.test(r.callId) || typeof r.companyId !== "string" || !ID.test(r.companyId)) return null;
  const out: NativeCallAction = { action: r.action as NativeCallAction["action"], callId: r.callId, companyId: r.companyId };
  if (typeof r.eventId === "string" && ID.test(r.eventId)) out.eventId = r.eventId;
  if (r.kind === "audio" || r.kind === "video") out.kind = r.kind;
  const expires = typeof r.expiresAt === "string" ? Number(r.expiresAt) : r.expiresAt;
  if (typeof expires === "number" && Number.isFinite(expires) && expires > 0) out.expiresAt = expires;
  if (typeof r.reason === "string" && /^[a-z_]{1,32}$/.test(r.reason)) out.reason = r.reason;
  return out;
}

const ROUTES: readonly NativeAudioRoute[] = ["earpiece", "speaker", "bluetooth", "wired_headset", "streaming"];

export function parseNativeAudioState(raw: unknown): NativeAudioState {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const route = (v: unknown) => ((ROUTES as readonly unknown[]).includes(v) ? (v as NativeAudioRoute) : undefined);
  const available = Array.isArray(r.available) ? r.available.map(route).filter((v): v is NativeAudioRoute => !!v) : [];
  return { owned: r.owned === true, current: route(r.current) ?? "", available: [...new Set(available)], muted: r.muted === true };
}

/** Takes the actions queued natively while JS was not running. */
export async function takePendingNativeActions(): Promise<NativeCallAction[]> {
  const module = nativeCalls();
  if (!module) return [];
  try {
    const parsed: unknown = JSON.parse(await module.takePendingActions());
    return Array.isArray(parsed) ? parsed.map(parseNativeCallAction).filter((a): a is NativeCallAction => !!a) : [];
  } catch {
    return [];
  }
}

/** Fire-and-forget wrappers: a native failure must never break the JS flow. */
export function dismissNative(callId: string, reason: NativeDismissReason) {
  void nativeCalls()?.dismissIncoming(callId, reason).catch(() => {});
}

/**
 * The capability to declare at device registration: undefined (omit the
 * field) where no bridge exists, so the server keeps what it has; "" to
 * clear it when the bridge cannot ring now (notifications off, no Telecom).
 */
export async function nativeCallDelivery(): Promise<string | undefined> {
  const module = nativeCalls();
  if (!module) return undefined;
  try {
    const capability = await module.capability();
    return capability === ANDROID_TELECOM_DELIVERY ? capability : "";
  } catch {
    return "";
  }
}

/** Installs the OS call surface into the shared scope reset (sign-out, denial). */
export function installNativeCallSurface() {
  const module = nativeCalls();
  if (!module) return;
  setNativeCallSurface({
    reset(reason) {
      void module.reset(reason).catch(() => {});
    },
    dismissRinging(reason) {
      void module.dismissRinging(reason).catch(() => {});
    },
  });
}
