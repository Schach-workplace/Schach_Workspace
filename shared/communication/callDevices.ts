// Call device choice on the client (Connect 2.0 T032.01), shared by web and
// native. It decides which microphone, camera and speaker (or, on phones,
// which audio route) a call uses, remembers the person's choice per user on
// this device, falls back safely when a device disappears, and explains
// permission problems. No SDK import: the clients pass plain device lists.

export type CallDeviceKind = "audioinput" | "videoinput" | "audiooutput";
export type CallDevicePlatform = "web" | "android" | "ios";
export type CameraFacing = "user" | "environment";

/** One entry of navigator.mediaDevices.enumerateDevices() (or a native list). */
export interface CallDeviceInfo {
  deviceId: string;
  kind: string;
  label: string;
  groupId?: string;
}

/** A remembered choice: the id, and the label because browsers rotate ids. */
export interface CallDeviceChoice {
  deviceId: string;
  label: string;
}

/**
 * Phone audio routes. Android lists speaker/earpiece/headset/bluetooth;
 * iOS only lets an app choose "default" (system routing, including headsets)
 * or "force_speaker" (LiveKit AudioSession.getAudioOutputs).
 */
export type NativeAudioRoute = "speaker" | "earpiece" | "headset" | "bluetooth" | "default" | "force_speaker";

export interface CallDevicePreferences {
  audioinput?: CallDeviceChoice;
  videoinput?: CallDeviceChoice;
  audiooutput?: CallDeviceChoice;
  /** Native: the last camera the person chose. */
  facing?: CameraFacing;
  /** Native: the last audio route the person chose by hand. */
  route?: NativeAudioRoute;
}

export const CALL_DEVICE_KINDS: readonly CallDeviceKind[] = ["audioinput", "videoinput", "audiooutput"];
const NATIVE_ROUTES: readonly NativeAudioRoute[] = ["speaker", "earpiece", "headset", "bluetooth", "default", "force_speaker"];
const MAX_ID = 256;
const MAX_LABEL = 128;
const MAX_SCOPES = 8;

const DEVICE_NOUN: Record<CallDeviceKind, string> = {
  audioinput: "microphone",
  videoinput: "camera",
  audiooutput: "speaker",
};

export function deviceNoun(kind: CallDeviceKind) {
  return DEVICE_NOUN[kind];
}

/** The usable devices of one kind (browsers hide ids until permission). */
export function devicesOf(kind: CallDeviceKind, devices: readonly CallDeviceInfo[]): CallDeviceInfo[] {
  return devices.filter((device) => device.kind === kind && !!device.deviceId);
}

/** A readable name for a device, also before the browser reveals labels. */
export function deviceLabel(device: CallDeviceInfo | undefined, kind: CallDeviceKind, index = 0) {
  const label = device?.label?.trim();
  if (label) return label;
  if (device?.deviceId === "default") return `System default ${DEVICE_NOUN[kind]}`;
  return `${DEVICE_NOUN[kind][0].toUpperCase()}${DEVICE_NOUN[kind].slice(1)} ${index + 1}`;
}

export interface DeviceResolution {
  deviceId: string;
  label: string;
  /** The remembered device is not connected: another one is used. */
  fallback: boolean;
}

/**
 * Picks the device of one kind: the remembered one (by id, else by label,
 * since browsers can rotate ids), else the system default, else the first.
 * Null when no device of that kind is connected.
 */
export function resolveDevice(
  kind: CallDeviceKind,
  devices: readonly CallDeviceInfo[],
  preferred?: CallDeviceChoice,
): DeviceResolution | null {
  const list = devicesOf(kind, devices);
  if (!list.length) return null;
  const pick = (device: CallDeviceInfo, fallback: boolean): DeviceResolution => ({
    deviceId: device.deviceId,
    label: deviceLabel(device, kind, list.indexOf(device)),
    fallback,
  });
  if (preferred) {
    const byId = list.find((device) => device.deviceId === preferred.deviceId);
    if (byId) return pick(byId, false);
    const label = preferred.label.trim();
    const byLabel = label ? list.find((device) => device.label.trim() === label) : undefined;
    if (byLabel) return pick(byLabel, false);
  }
  const fallback = list.find((device) => device.deviceId === "default") ?? list[0];
  return pick(fallback, !!preferred);
}

export type DeviceAction =
  | { type: "keep" }
  | { type: "switch"; deviceId: string; label: string; notice: string }
  | { type: "none"; notice: string };

/**
 * What to do after the device list changed (devicechange) while a call uses
 * `activeId`: keep it, switch (the active device disappeared, or the
 * remembered one came back) or report that none of that kind is left.
 */
export function nextDeviceAction(
  kind: CallDeviceKind,
  activeId: string | undefined,
  devices: readonly CallDeviceInfo[],
  preferred?: CallDeviceChoice,
): DeviceAction {
  const list = devicesOf(kind, devices);
  const noun = DEVICE_NOUN[kind];
  const target = resolveDevice(kind, devices, preferred);
  if (!target) {
    if (!activeId) return { type: "keep" };
    if (kind === "audiooutput") return { type: "none", notice: "Your speaker was disconnected. Sound plays through the system default output." };
    return {
      type: "none",
      notice:
        kind === "audioinput"
          ? "Your microphone was disconnected. Others cannot hear you until you connect one."
          : "Your camera was disconnected, so your video is off.",
    };
  }
  const present = !!activeId && list.some((device) => device.deviceId === activeId);
  if (present) {
    // The remembered device came back (headset plugged in again): use it.
    if (preferred && !target.fallback && target.deviceId !== activeId)
      return { type: "switch", deviceId: target.deviceId, label: target.label, notice: `Using ${target.label} again.` };
    return { type: "keep" };
  }
  if (!activeId) return { type: "switch", deviceId: target.deviceId, label: target.label, notice: "" };
  return {
    type: "switch",
    deviceId: target.deviceId,
    label: target.label,
    notice: `Your ${noun} was disconnected. Using ${target.label}.`,
  };
}

// ---------------------------------------------------------------------------
// Permission and capture errors

export type MediaErrorClass = "denied" | "not_found" | "in_use" | "unknown";

/** Classifies a getUserMedia/getDisplayMedia (or native) error by its name. */
export function classifyMediaError(error: unknown): MediaErrorClass {
  const name = String((error as { name?: unknown } | null)?.name ?? "");
  const message = String((error as { message?: unknown } | null)?.message ?? error ?? "").toLowerCase();
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError" || /permission|denied|not allowed/.test(message))
    return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError" || /not found|no device/.test(message))
    return "not_found";
  if (name === "NotReadableError" || name === "AbortError" || name === "TrackStartError" || /in use|busy|could not start/.test(message))
    return "in_use";
  return "unknown";
}

/**
 * The explanation for a microphone or camera that cannot be used. Denied
 * permission points to where the person can allow it again.
 */
export function deviceProblemMessage(
  kind: "audioinput" | "videoinput",
  problem: MediaErrorClass,
  platform: CallDevicePlatform,
): string {
  const noun = DEVICE_NOUN[kind];
  const where = platform === "web" ? "your browser's site settings" : "the device Settings";
  const effect = kind === "audioinput" ? "Others cannot hear you." : "Your video is off.";
  switch (problem) {
    case "denied":
      return `${noun[0].toUpperCase()}${noun.slice(1)} access is off for Workspace. Allow it in ${where}. ${effect}`;
    case "not_found":
      return `No ${noun} was found. Connect one, then choose it in call settings. ${effect}`;
    case "in_use":
      return `The ${noun} is in use by another app or could not start. Close the other app, or choose another ${noun}. ${effect}`;
    default:
      return `The ${noun} could not start. ${effect}`;
  }
}

/** Whether this browser can choose a speaker (HTMLMediaElement.setSinkId). */
export function speakerSelectionNote(supported: boolean) {
  return supported ? "" : "This browser plays call audio through the system output. Change it in your system sound settings.";
}

// ---------------------------------------------------------------------------
// Native audio routes (Android AudioSwitch, iOS AVAudioSession)

export interface RouteOption {
  route: NativeAudioRoute;
  label: string;
}

const ROUTE_LABEL: Record<NativeAudioRoute, string> = {
  speaker: "Speaker",
  earpiece: "Phone",
  headset: "Wired headset",
  bluetooth: "Bluetooth",
  default: "Phone or headset",
  force_speaker: "Speaker",
};

export function routeLabel(route: NativeAudioRoute) {
  return ROUTE_LABEL[route];
}

/** The routes a person can choose from (in a stable order). */
export function routeOptions(platform: CallDevicePlatform, outputs: readonly string[]): RouteOption[] {
  const known = outputs.filter((value): value is NativeAudioRoute => (NATIVE_ROUTES as readonly string[]).includes(value));
  const order: NativeAudioRoute[] =
    platform === "ios" ? ["default", "force_speaker"] : ["bluetooth", "headset", "earpiece", "speaker"];
  return order.filter((route) => known.includes(route)).map((route) => ({ route, label: ROUTE_LABEL[route] }));
}

/**
 * The route a call starts on: a connected headset first (private), then the
 * person's last manual choice, then the earpiece for audio calls and the
 * speaker for video calls.
 */
export function initialRoute(
  platform: CallDevicePlatform,
  kind: string,
  outputs: readonly string[],
  chosen?: NativeAudioRoute,
  /** iOS: the output the system uses now (see iosOutputIsPrivate). */
  active?: string,
): NativeAudioRoute {
  const options = routeOptions(platform, outputs).map((option) => option.route);
  if (platform === "ios") {
    // A headset, Bluetooth or AirPlay output the system already uses wins
    // over the loudspeaker default and over a remembered speaker choice.
    if (iosOutputIsPrivate(active)) return "default";
    if (chosen && options.includes(chosen)) return chosen;
    return kind === "video" ? "force_speaker" : "default";
  }
  if (options.includes("bluetooth")) return "bluetooth";
  if (options.includes("headset")) return "headset";
  if (chosen && options.includes(chosen)) return chosen;
  const preferred: NativeAudioRoute = kind === "video" ? "speaker" : "earpiece";
  if (options.includes(preferred)) return preferred;
  return options[0] ?? (kind === "video" ? "speaker" : "earpiece");
}

export interface RouteChange {
  route: NativeAudioRoute;
  notice: string;
}

/**
 * The route after the list of outputs changed (Android), for example a
 * Bluetooth headset connected or disconnected during a call. A new headset
 * takes over; a vanished route falls back to the person's choice or, for an
 * audio call, the earpiece (never silently to the loudspeaker).
 */
export function routeAfterOutputsChanged(input: {
  platform: CallDevicePlatform;
  kind: string;
  current: NativeAudioRoute;
  previous: readonly string[];
  outputs: readonly string[];
  chosen?: NativeAudioRoute;
}): RouteChange | null {
  const { platform, kind, current, previous, outputs, chosen } = input;
  if (platform === "ios") return null;
  const now = routeOptions(platform, outputs).map((option) => option.route);
  const before = routeOptions(platform, previous).map((option) => option.route);
  for (const route of ["bluetooth", "headset"] as const) {
    if (now.includes(route) && !before.includes(route) && current !== route)
      return { route, notice: `${ROUTE_LABEL[route]} connected. Call audio now plays through it.` };
  }
  if (now.includes(current)) return null;
  const fallbackChoice = chosen && chosen !== current && now.includes(chosen) ? chosen : undefined;
  const next = fallbackChoice ?? (now.includes("headset") ? "headset" : kind === "video" ? (now.includes("speaker") ? "speaker" : "earpiece") : now.includes("earpiece") ? "earpiece" : "speaker");
  return {
    route: next,
    notice: `${ROUTE_LABEL[current]} disconnected. Call audio now plays through the ${ROUTE_LABEL[next].toLowerCase()}.`,
  };
}

/** iOS output ports that are not the phone's own speaker or earpiece. */
const IOS_PRIVATE_OUTPUTS = ["bluetooth", "headset", "airplay", "car"];

/** The iOS system output is a headset, Bluetooth, AirPlay or the car. */
export function iosOutputIsPrivate(port?: string) {
  return !!port && IOS_PRIVATE_OUTPUTS.includes(port);
}

/**
 * The route the speaker button shows after iOS changed the output itself
 * (a headset connected or was removed): the loudspeaker only when the
 * system plays through it now, the system route otherwise. Without the
 * current output (older builds), a new headset means the system route and a
 * removal keeps the shown route.
 */
export function iosRouteAfterChange(input: {
  reason: string;
  port: string;
  output?: string;
  current?: NativeAudioRoute;
}): NativeAudioRoute | undefined {
  const { reason, port, output, current } = input;
  if (output) return output === "speaker" ? "force_speaker" : "default";
  if (reason === "connected" && (port === "bluetooth" || port === "headset")) return "default";
  return current;
}

/** A route change reported by iOS (the system decides the route itself). */
export function iosRouteNotice(reason: string, port: string): string {
  const name = port === "bluetooth" ? "Bluetooth" : port === "headset" ? "Headset" : "";
  if (!name) return "";
  if (reason === "connected") return `${name} connected. Call audio now plays through it.`;
  if (reason === "disconnected") return `${name} disconnected. Call audio now plays through the phone.`;
  return "";
}

// ---------------------------------------------------------------------------
// Remembered choices (per user on this device)

/** Where the remembered choices live (localStorage, SecureStore, memory). */
export interface DevicePreferenceStorage {
  read(): string | null | undefined | Promise<string | null | undefined>;
  write(value: string): void | Promise<void>;
  clear(): void | Promise<void>;
}

function cleanChoice(value: unknown): CallDeviceChoice | undefined {
  const choice = value as { deviceId?: unknown; label?: unknown } | null;
  if (!choice || typeof choice.deviceId !== "string" || !choice.deviceId || choice.deviceId.length > MAX_ID) return undefined;
  const label = typeof choice.label === "string" ? choice.label.slice(0, MAX_LABEL) : "";
  return { deviceId: choice.deviceId, label };
}

/** Keeps only well-formed fields (the stored value is not trusted). */
export function cleanPreferences(value: unknown): CallDevicePreferences {
  const raw = (value ?? {}) as Record<string, unknown>;
  const out: CallDevicePreferences = {};
  for (const kind of CALL_DEVICE_KINDS) {
    const choice = cleanChoice(raw[kind]);
    if (choice) out[kind] = choice;
  }
  if (raw.facing === "user" || raw.facing === "environment") out.facing = raw.facing;
  if (typeof raw.route === "string" && (NATIVE_ROUTES as readonly string[]).includes(raw.route)) out.route = raw.route as NativeAudioRoute;
  return out;
}

/** The key of one person's choices: server and user (not the company). */
export function devicePreferenceScope(serverOrigin: string, userId: string) {
  return `${serverOrigin}|${userId}`;
}

export interface CallDevicePreferenceStore {
  configure(storage: DevicePreferenceStorage | undefined): Promise<void>;
  get(scope: string): CallDevicePreferences;
  set(scope: string, patch: CallDevicePreferences): CallDevicePreferences;
  /** Forgets a device the person removed from the list ("forget"). */
  forget(scope: string, kind: CallDeviceKind): void;
  /** Everything, in memory and in storage (sign-out). */
  clear(): void;
  size(): number;
}

/**
 * The remembered device choices. Memory is authoritative once loaded; writes
 * go through to storage. At most a few people per device are kept (oldest
 * dropped). Sign-out clears everything; a company switch keeps them (a
 * device preference, not company data).
 */
export function createCallDevicePreferences(): CallDevicePreferenceStore {
  let storage: DevicePreferenceStorage | undefined;
  let entries = new Map<string, CallDevicePreferences>();
  const persist = () => {
    if (!storage) return;
    const value = JSON.stringify(Object.fromEntries(entries));
    void Promise.resolve()
      .then(() => storage?.write(value))
      .catch(() => undefined);
  };
  return {
    async configure(next) {
      storage = next;
      if (!next) return;
      try {
        const raw = await next.read();
        if (storage !== next || !raw) return;
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const loaded = new Map<string, CallDevicePreferences>();
        for (const [scope, value] of Object.entries(parsed ?? {}).slice(-MAX_SCOPES)) {
          if (typeof scope === "string" && scope.length <= 512) loaded.set(scope, cleanPreferences(value));
        }
        // Choices made before loading finished win.
        for (const [scope, value] of entries) loaded.set(scope, { ...loaded.get(scope), ...value });
        entries = loaded;
      } catch {
        /* Unreadable storage: start empty. */
      }
    },
    get(scope) {
      return { ...(entries.get(scope) ?? {}) };
    },
    set(scope, patch) {
      const next = cleanPreferences({ ...(entries.get(scope) ?? {}), ...patch });
      entries.delete(scope);
      entries.set(scope, next);
      while (entries.size > MAX_SCOPES) entries.delete(entries.keys().next().value as string);
      persist();
      return { ...next };
    },
    forget(scope, kind) {
      const current = entries.get(scope);
      if (!current?.[kind]) return;
      const next = { ...current };
      delete next[kind];
      entries.set(scope, next);
      persist();
    },
    clear() {
      entries = new Map();
      const target = storage;
      void Promise.resolve()
        .then(() => target?.clear())
        .catch(() => undefined);
    },
    size() {
      return entries.size;
    },
  };
}

/** The process-wide store (registered with the scope reset as "call_devices"). */
export const callDevicePreferences = createCallDevicePreferences();

/**
 * Remembers a device the person picked (the in-call settings, or T038's
 * pre-join device picker), so the next call and a device-list change keep
 * it instead of reverting to an older choice.
 */
export function saveCallDeviceChoice(scope: string, kind: CallDeviceKind, choice: { deviceId: string; label?: string }) {
  if (!scope || !choice.deviceId) return;
  callDevicePreferences.set(scope, { [kind]: { deviceId: choice.deviceId, label: choice.label ?? "" } });
}

/** LiveKit components' own unscoped device choices (saveUserChoices), from before T032. */
export const LIVEKIT_LEGACY_CHOICES_KEY = "lk-user-choices";

export function clearCallDevicePreferences() {
  callDevicePreferences.clear();
  try {
    (globalThis as { localStorage?: Storage }).localStorage?.removeItem(LIVEKIT_LEGACY_CHOICES_KEY);
  } catch {
    /* No browser storage (native) or storage blocked. */
  }
}
