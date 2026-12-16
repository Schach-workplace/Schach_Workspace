// T032: the JS side of the local Expo module modules/schach-call-media
// (interruptions, audio routes, broadcast start/stop, the Android sharing
// notice and call rotation). The module is optional: Expo Go and builds
// older than T032 do not have it, and every caller degrades to "not
// available" (no native screen share, no interruption events).
import {
  callDevicePreferences,
  type DevicePreferenceStorage,
} from "../../../../shared/communication/callDevices";

export type CallMediaEvent = "onInterruption" | "onRouteChange" | "onShareStopRequested" | "onBroadcast";

export interface CallMediaCapabilities {
  platform?: string;
  /** Android: MediaProjection service enabled; iOS: broadcast extension installed. */
  screenShare?: boolean;
}

interface Subscription {
  remove(): void;
}

export interface CallMediaNativeModule {
  capabilities(): CallMediaCapabilities;
  showShareNotice(title: string): void;
  hideShareNotice(): void;
  allowRotation(allowed: boolean): void;
  /** iOS only (T032 fix round 1); absent on Android and older builds. */
  currentAudioOutput?(): string;
  addListener(event: CallMediaEvent, listener: (payload: any) => void): Subscription;
}

/** The native module, when this build has it. */
export function callMediaModule(): CallMediaNativeModule | null {
  const modules = (globalThis as { expo?: { modules?: Record<string, unknown> } }).expo?.modules;
  const candidate = modules?.SchachCallMedia as CallMediaNativeModule | undefined;
  return candidate && typeof candidate.capabilities === "function" ? candidate : null;
}

export function nativeCallMediaCapabilities(): CallMediaCapabilities {
  try {
    return callMediaModule()?.capabilities() ?? {};
  } catch {
    return {};
  }
}

interface Channel {
  module: CallMediaNativeModule;
  native: Subscription;
  listeners: Set<(payload: any) => void>;
}

// One native subscription per event, shared by every JS listener: the native
// source of an event (the "Stop sharing" receiver, interruption and route
// listeners) starts with the first listener and stops after the last one,
// whatever other events' listeners do.
const channels = new Map<CallMediaEvent, Channel>();

/** Subscribes to one native event; a no-op without the module. */
export function onCallMediaEvent(event: CallMediaEvent, listener: (payload: any) => void): () => void {
  const module = callMediaModule();
  if (!module?.addListener) return () => {};
  let channel = channels.get(event);
  if (channel && channel.module !== module) {
    // A reloaded module: the old subscription belongs to the old one.
    channels.delete(event);
    channel = undefined;
  }
  if (!channel) {
    const listeners = new Set<(payload: any) => void>();
    try {
      const native = module.addListener(event, (payload) => {
        for (const fn of [...listeners]) {
          try {
            fn(payload);
          } catch {
            /* One listener failing does not stop the others. */
          }
        }
      });
      channel = { module, native, listeners };
      channels.set(event, channel);
    } catch {
      return () => {};
    }
  }
  const own = channel;
  own.listeners.add(listener);
  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    own.listeners.delete(listener);
    if (own.listeners.size || channels.get(event) !== own) return;
    channels.delete(event);
    try {
      own.native.remove();
    } catch {
      /* Already gone with the module. */
    }
  };
}

/** For tests: drop every shared subscription. */
export function resetCallMediaChannelsForTest() {
  channels.clear();
}

/** For tests: the events with a native subscription now. */
export function callMediaChannelsForTest() {
  return [...channels.entries()].map(([event, channel]) => ({ event, listeners: channel.listeners.size }));
}

/** iOS: the output the system uses now (undefined on Android and older builds). */
export function currentAudioOutput(): string | undefined {
  try {
    const value = callMediaModule()?.currentAudioOutput?.();
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

export function callMediaCall<K extends "showShareNotice" | "hideShareNotice" | "allowRotation">(
  name: K,
  ...args: Parameters<CallMediaNativeModule[K]>
) {
  try {
    const module = callMediaModule();
    (module?.[name] as ((...values: unknown[]) => void) | undefined)?.(...args);
  } catch {
    /* Older build: nothing to do. */
  }
}

const KEY = "schach.callDevices";

/** Remembered call devices in SecureStore (device-local, not backed up in plain files). */
export function secureDeviceStorage(): DevicePreferenceStorage {
  const store = () => import("expo-secure-store");
  return {
    read: async () => {
      try {
        return await (await store()).getItemAsync(KEY);
      } catch {
        return null;
      }
    },
    write: async (value) => {
      try {
        await (await store()).setItemAsync(KEY, value);
      } catch {
        /* Unavailable: the choice lives for this session only. */
      }
    },
    clear: async () => {
      try {
        await (await store()).deleteItemAsync(KEY);
      } catch {
        /* Nothing stored. */
      }
    },
  };
}

let loaded: Promise<void> | undefined;

export function loadNativeDevicePreferences(storage: DevicePreferenceStorage = secureDeviceStorage()) {
  loaded ??= callDevicePreferences.configure(storage);
  return loaded;
}

export function resetNativeDevicePreferencesForTest() {
  loaded = undefined;
}
