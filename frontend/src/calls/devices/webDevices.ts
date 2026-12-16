// Browser adapters for T032 device controls: device lists, the remembered
// choices in localStorage (cleared at sign-out through the shared
// "call_devices" scope store) and the capabilities a browser has.
import {
  callDevicePreferences,
  type CallDeviceInfo,
  type DevicePreferenceStorage,
} from '../../../../shared/communication/callDevices';
import { isMobileBrowser } from '../../../../shared/communication/callScreenShare';

/** livekit-client RoomEvent values used by T032 (checked against the SDK in tests). */
export const DEVICE_ROOM_EVENTS = {
  ActiveSpeakersChanged: 'activeSpeakersChanged',
  ActiveDeviceChanged: 'activeDeviceChanged',
  MediaDevicesChanged: 'mediaDevicesChanged',
  MediaDevicesError: 'mediaDevicesError',
  LocalTrackPublished: 'localTrackPublished',
  LocalTrackUnpublished: 'localTrackUnpublished',
} as const;

export const WEB_DEVICE_STORAGE_KEY = 'schach.workspace.callDevices';

type Scope = typeof globalThis & {
  localStorage?: Storage;
  navigator?: Navigator;
  HTMLMediaElement?: { prototype: object };
};

export function localDeviceStorage(scope: Scope = globalThis as Scope): DevicePreferenceStorage {
  return {
    read: () => {
      try {
        return scope.localStorage?.getItem(WEB_DEVICE_STORAGE_KEY) ?? null;
      } catch {
        return null;
      }
    },
    write: (value) => {
      try {
        scope.localStorage?.setItem(WEB_DEVICE_STORAGE_KEY, value);
      } catch {
        /* Private mode or full storage: the choice lives for this page only. */
      }
    },
    clear: () => {
      try {
        scope.localStorage?.removeItem(WEB_DEVICE_STORAGE_KEY);
      } catch {
        /* Nothing was stored. */
      }
    },
  };
}

let configured: Promise<void> | undefined;

/** Loads the remembered choices once per page. */
export function loadWebDevicePreferences(scope: Scope = globalThis as Scope) {
  configured ??= callDevicePreferences.configure(localDeviceStorage(scope));
  return configured;
}

/** For tests: forget that the store was configured. */
export function resetWebDevicePreferencesForTest() {
  configured = undefined;
}

export async function listWebDevices(scope: Scope = globalThis as Scope): Promise<CallDeviceInfo[]> {
  try {
    const list = await scope.navigator?.mediaDevices?.enumerateDevices?.();
    if (!Array.isArray(list)) return [];
    return list.map((device) => ({
      deviceId: device.deviceId,
      kind: device.kind,
      label: device.label,
      groupId: device.groupId,
    }));
  } catch {
    return [];
  }
}

/** Calls fn on every device list change; returns the unsubscribe. */
export function watchWebDevices(fn: () => void, scope: Scope = globalThis as Scope) {
  const devices = scope.navigator?.mediaDevices;
  if (!devices?.addEventListener) return () => {};
  devices.addEventListener('devicechange', fn);
  return () => devices.removeEventListener('devicechange', fn);
}

/** HTMLMediaElement.setSinkId: Chromium-based browsers choose a speaker. */
export function webSpeakerSelection(scope: Scope = globalThis as Scope) {
  const proto = scope.HTMLMediaElement?.prototype as { setSinkId?: unknown } | undefined;
  return typeof proto?.setSinkId === 'function';
}

export function webDisplayMedia(scope: Scope = globalThis as Scope) {
  return typeof scope.navigator?.mediaDevices?.getDisplayMedia === 'function';
}

export function webMobileBrowser(scope: Scope = globalThis as Scope) {
  return isMobileBrowser(scope.navigator as never);
}
