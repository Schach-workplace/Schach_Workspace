import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useMaybeRoomContext } from '@livekit/components-react';
import {
  callDevicePreferences,
  classifyMediaError,
  deviceLabel,
  devicePreferenceScope,
  deviceProblemMessage,
  devicesOf,
  nextDeviceAction,
  saveCallDeviceChoice,
  speakerSelectionNote,
  type CallDeviceInfo,
  type CallDeviceKind,
} from '../../../../shared/communication/callDevices';
import type { DeviceRoomLike } from './deviceRoom';
import {
  DEVICE_ROOM_EVENTS,
  listWebDevices,
  loadWebDevicePreferences,
  watchWebDevices,
  webSpeakerSelection,
} from './webDevices';

const TITLES: Record<CallDeviceKind, string> = {
  audioinput: 'Microphone',
  videoinput: 'Camera',
  audiooutput: 'Speaker',
};

/**
 * T032.01 on the web: microphone, camera and speaker choice inside a call.
 * The remembered choice (per person on this browser) is applied when the
 * call starts; a device that disappears falls back to the system default
 * with a notice, and a remembered one that comes back is used again.
 * Permission and capture problems say where to fix them.
 */
export function CallDeviceControls({ userId, video }: { userId: string; video: boolean }) {
  const room = useMaybeRoomContext() as unknown as DeviceRoomLike | undefined;
  const [open, setOpen] = useState(false);
  const [devices, setDevices] = useState<CallDeviceInfo[]>([]);
  const [active, setActive] = useState<Partial<Record<CallDeviceKind, string>>>({});
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const panelId = useId();
  const speakers = webSpeakerSelection();
  const kinds: CallDeviceKind[] = ['audioinput', ...(video ? (['videoinput'] as const) : []), ...(speakers ? (['audiooutput'] as const) : [])];
  const kindsKey = kinds.join(',');
  const scope = userId ? devicePreferenceScope(globalThis.location?.origin ?? '', userId) : '';
  const first = useRef(true);
  // Switches this component makes itself (remembered device, fallback).
  const switching = useRef(0);
  const devicesRef = useRef<CallDeviceInfo[]>([]);

  const readActive = useCallback(() => {
    const next: Partial<Record<CallDeviceKind, string>> = {};
    for (const kind of kindsKey.split(',') as CallDeviceKind[]) next[kind] = room?.getActiveDevice?.(kind);
    setActive(next);
    return next;
  }, [room, kindsKey]);

  const switchTo = useCallback(
    async (kind: CallDeviceKind, deviceId: string) => {
      if (!room?.switchActiveDevice) return false;
      switching.current += 1;
      try {
        await room.switchActiveDevice(kind, deviceId);
        return true;
      } catch (error) {
        if (kind !== 'audiooutput') setProblem(deviceProblemMessage(kind, classifyMediaError(error), 'web'));
        return false;
      } finally {
        switching.current -= 1;
        readActive();
      }
    },
    [room, readActive],
  );

  const refresh = useCallback(async () => {
    const list = await listWebDevices();
    devicesRef.current = list;
    setDevices(list);
    const current = readActive();
    const prefs = scope ? callDevicePreferences.get(scope) : {};
    const quiet = first.current;
    first.current = false;
    for (const kind of kindsKey.split(',') as CallDeviceKind[]) {
      const action = nextDeviceAction(kind, current[kind], list, prefs[kind]);
      if (action.type === 'switch') {
        if (await switchTo(kind, action.deviceId)) {
          if (!quiet && action.notice) setNotice(action.notice);
        }
      } else if (action.type === 'none' && !quiet) setNotice(action.notice);
    }
  }, [readActive, scope, kindsKey, switchTo]);

  useEffect(() => {
    if (!room) return;
    let live = true;
    void loadWebDevicePreferences().then(() => {
      if (live) void refresh();
    });
    const stop = watchWebDevices(() => void refresh());
    const failed = (error: unknown, kind?: string) => {
      const which: 'audioinput' | 'videoinput' = kind === 'videoinput' ? 'videoinput' : 'audioinput';
      setProblem(deviceProblemMessage(which, classifyMediaError(error), 'web'));
    };
    // A device picked elsewhere in the call (LiveKit's own device menu, if a
    // layout shows one) is remembered too, so the next device-list change
    // does not switch back to an older choice. LiveKit's own return to the
    // system default ("default") is not a choice.
    const changed = (kind?: unknown, deviceId?: unknown) => {
      readActive();
      if (switching.current || !scope || typeof deviceId !== 'string' || !deviceId || deviceId === 'default') return;
      if (kind !== 'audioinput' && kind !== 'videoinput' && kind !== 'audiooutput') return;
      const device = devicesOf(kind, devicesRef.current).find((item) => item.deviceId === deviceId);
      if (device) saveCallDeviceChoice(scope, kind, device);
    };
    const published = () => setProblem('');
    room.on(DEVICE_ROOM_EVENTS.MediaDevicesError, failed);
    room.on(DEVICE_ROOM_EVENTS.ActiveDeviceChanged, changed);
    room.on(DEVICE_ROOM_EVENTS.LocalTrackPublished, published);
    return () => {
      live = false;
      stop();
      room.off(DEVICE_ROOM_EVENTS.MediaDevicesError, failed);
      room.off(DEVICE_ROOM_EVENTS.ActiveDeviceChanged, changed);
      room.off(DEVICE_ROOM_EVENTS.LocalTrackPublished, published);
    };
  }, [room, refresh, readActive, scope]);

  async function choose(kind: CallDeviceKind, deviceId: string) {
    setProblem('');
    setNotice('');
    if (!(await switchTo(kind, deviceId))) return;
    const device = devicesOf(kind, devices).find((item) => item.deviceId === deviceId);
    saveCallDeviceChoice(scope, kind, { deviceId, label: device?.label });
  }

  if (!room) return null;
  return (
    <div className="connect-call-devices">
      <button
        type="button"
        className="button button-secondary"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        Audio and video settings
      </button>
      {open && (
        <div id={panelId} role="group" aria-label="Call devices" className="connect-call-device-panel">
          {kinds.map((kind) => {
            const list = devicesOf(kind, devices);
            return (
              <label key={kind} className="connect-call-device">
                <span>{TITLES[kind]}</span>
                <select
                  value={active[kind] && list.some((item) => item.deviceId === active[kind]) ? active[kind] : ''}
                  disabled={!list.length}
                  onChange={(event) => void choose(kind, event.target.value)}
                >
                  {!list.length && <option value="">No {TITLES[kind].toLowerCase()} found</option>}
                  {!!list.length && !list.some((item) => item.deviceId === active[kind]) && <option value="">System default</option>}
                  {list.map((item, index) => (
                    <option key={item.deviceId} value={item.deviceId}>
                      {deviceLabel(item, kind, index)}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
          {!speakers && <p className="connect-hint">{speakerSelectionNote(false)}</p>}
        </div>
      )}
      {!!notice && (
        <p aria-live="polite" className="connect-hint">
          {notice}
        </p>
      )}
      {!!problem && (
        <p role="alert" className="connect-error">
          {problem}
        </p>
      )}
    </div>
  );
}
