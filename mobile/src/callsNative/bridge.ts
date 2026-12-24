// T030: the JS side of the Android native call bridge (SchachNativeCalls,
// generated into the Android project by plugins/withNativeCalls.js).
//
// The native layer rings through Android Telecom (androidx.core:core-telecom)
// with a CallStyle notification, a full-screen incoming-call activity and a
// phoneCall foreground service. It never decides a call outcome: it mirrors
// what this module tells it after the server (T028) was asked. Every method
// is optional at runtime: an older development build, iOS, web and Expo Go
// have no module and keep the in-app ringing (IncomingCall).
import { Linking, NativeEventEmitter, NativeModules, Platform } from "react-native";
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
  action:
    | "answer" | "decline" | "validate" | "hangup" | "dismissed"
    /** Opens the chat with the keyboard; the call was declined, or it was missed (M10-T07). */
    | "reply"
    | "call_back"
    /** The buttons of the locked page; the call room does it (M10-T08). */
    | "mute" | "unmute"
    /** Keeps the timers of the app going until a call that was answered on the locked phone is joined. */
    | "keep";
  callId: string;
  companyId: string;
  conversationId?: string;
  eventId?: string;
  kind?: "audio" | "video";
  expiresAt?: number;
  reason?: string;
}

export interface PhoneCallSettings {
  alerts: boolean;
  /** The Android group of ringing calls may make a sound. */
  callGroup: boolean;
  /** "" where the phone has no such setting (before Android 14). */
  lockScreen: "on" | "off" | "";
  /** Telecom can ring for this app. */
  callSystem: boolean;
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
  /** What the settings of the phone allow (M10-T06). Changes nothing. */
  callSettings(): Promise<PhoneCallSettings>;
  /** Opens one page of the phone settings: "alerts", "calls" or "lockScreen". */
  openCallSettings(page: string): Promise<void>;
  // M10-T07 to T09. A build from before has none of these: call them with `?.()`.
  /** The chat of a ringing call, and whether a locked phone may name its group. */
  describeCall(callId: string, conversationId: string, showDetails: boolean): Promise<void>;
  /** What the call room knows; the locked page and the notice show it. */
  updateCall(callId: string, name: string, microphoneOff: boolean, weakNetwork: boolean): Promise<void>;
  /** The app runs and can take an answer without being opened. */
  roomReady(ready: boolean): Promise<void>;
  /** From now on alerts of this person may show; `reset` stops it and takes every alert away. */
  armAlerts(): Promise<void>;
  /** The words of an alert (JSON of AlertContent). An empty text takes the alert away. */
  showAlert(eventId: string, content: string): Promise<void>;
  /** The result of a button: "done", "failed" (the words stay) or "said" (only a sentence is left). */
  alertDone(eventId: string, result: string, text: string): Promise<void>;
  /** The alerts that show now: JSON array of {eventId, companyId, conversationId}. */
  shownAlerts(): Promise<string>;
  /** The chat is open: its messages are read. */
  clearChatAlerts(conversationId: string): Promise<void>;
  /** The alert that the person tapped (JSON), once; "" when there is none. */
  takeOpenedAlert(): Promise<string>;
  addListener(event: string): void;
  removeListeners(count: number): void;
}

export const NATIVE_CALL_ACTION_EVENT = "SchachNativeCallAction";
export const NATIVE_CALL_AUDIO_EVENT = "SchachNativeCallAudio";
/** Actions were queued (an answer): take them with takePendingNativeActions. */
export const NATIVE_CALL_PENDING_EVENT = "SchachNativeCallPending";
/** The person tapped an alert: take it with takeOpenedAlert. */
export const NATIVE_ALERT_OPENED_EVENT = "SchachAlertOpened";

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

export function onNativeAlertOpened(listener: () => void): () => void {
  const subscription = events()?.addListener(NATIVE_ALERT_OPENED_EVENT, () => listener());
  return () => subscription?.remove();
}

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const ACTIONS = [
  "answer", "decline", "validate", "hangup", "dismissed", "reply", "call_back", "mute", "unmute", "keep",
] as const;

/** Validates an action from the native layer (event, queue or headless task). */
export function parseNativeCallAction(raw: unknown): NativeCallAction | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!(ACTIONS as readonly unknown[]).includes(r.action)) return null;
  if (typeof r.callId !== "string" || !ID.test(r.callId) || typeof r.companyId !== "string" || !ID.test(r.companyId)) return null;
  const out: NativeCallAction = { action: r.action as NativeCallAction["action"], callId: r.callId, companyId: r.companyId };
  if (typeof r.conversationId === "string" && ID.test(r.conversationId)) out.conversationId = r.conversationId;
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

/** Null where the phone cannot say it: iPhone, Expo Go, an older build. */
export async function phoneCallSettings(): Promise<PhoneCallSettings | null> {
  try {
    return (await nativeCalls()?.callSettings()) ?? null;
  } catch {
    return null;
  }
}

/** Opens the page of the phone settings; without the native part, the page of this app. */
export async function openPhoneSettings(page: "alerts" | "calls" | "lockScreen" | "app") {
  const module = nativeCalls();
  try {
    if (module && page !== "app") return await module.openCallSettings(page);
  } catch {
    // An older build, or a phone without this page
  }
  await Linking.openSettings();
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
