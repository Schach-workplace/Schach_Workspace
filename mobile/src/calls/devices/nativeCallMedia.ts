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

/** Subscribes to one native event; a no-op without the module. */
export function onCallMediaEvent(event: CallMediaEvent, listener: (payload: any) => void): () => void {
  const module = callMediaModule();
  if (!module?.addListener) return () => {};
  try {
    const subscription = module.addListener(event, listener);
    return () => subscription.remove();
  } catch {
    return () => {};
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
