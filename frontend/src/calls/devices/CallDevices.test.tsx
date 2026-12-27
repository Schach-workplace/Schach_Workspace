// @vitest-environment happy-dom
/// <reference types="node" />
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RoomEvent } from 'livekit-client';
import { readFileSync } from 'node:fs';

const env = vi.hoisted(() => {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  return {
    tracks: [] as any[],
    room: {
      active: {} as Record<string, string | undefined>,
      switchActiveDevice: undefined as any,
      localParticipant: { identity: 'me', setScreenShareEnabled: undefined as any },
      getActiveDevice(kind: string) {
        return this.active[kind];
      },
      on(event: string, fn: (...args: unknown[]) => void) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(fn);
        return this;
      },
      off(event: string, fn: (...args: unknown[]) => void) {
        listeners.get(event)?.delete(fn);
        return this;
      },
      emit(event: string, ...args: unknown[]) {
        for (const fn of [...(listeners.get(event) ?? [])]) fn(...args);
      },
      listeners,
    },
  };
});

vi.mock('@livekit/components-react', () => ({
  useLocalParticipantPermissions: () => undefined,
  useTrackToggle: () => ({ enabled: false, pending: false, toggle: async () => undefined }),
  useMaybeRoomContext: () => env.room,
  useTracks: () => env.tracks,
  useIsMuted: (ref: any) => !!ref.publication?.isMuted,
  isTrackReference: (ref: any) => !!ref.publication,
  ParticipantTile: ({ trackRef }: any) => <div data-track={`${trackRef.participant.identity}:${trackRef.source}`} />,
}));

import { CallDeviceControls } from './CallDeviceControls';
import { CallShareControl } from './CallShareControl';
import { CallStage } from './CallStage';
import { DEVICE_ROOM_EVENTS, WEB_DEVICE_STORAGE_KEY, resetWebDevicePreferencesForTest } from './webDevices';
import { callDevicePreferences, saveCallDeviceChoice } from '../../../../shared/communication/callDevices';
import { resetConnectScope } from '../../communication/scope';

let deviceList: MediaDeviceInfo[] = [];
let deviceChange: (() => void) | undefined;
let displayMedia = true;

function device(deviceId: string, kind: MediaDeviceKind, label: string) {
  return { deviceId, kind, label, groupId: '' } as MediaDeviceInfo;
}

beforeEach(() => {
  env.room.active = { audioinput: 'default', videoinput: 'default' };
  env.room.switchActiveDevice = vi.fn(async (kind: string, id: string) => {
    env.room.active[kind] = id;
    return true;
  });
  env.room.localParticipant.setScreenShareEnabled = vi.fn(async () => undefined);
  env.room.listeners.clear();
  env.tracks = [];
  deviceList = [
    device('default', 'audioinput', 'Default - Built-in microphone'),
    device('mic-1', 'audioinput', 'Built-in microphone'),
    device('default', 'videoinput', 'FaceTime camera'),
  ];
  displayMedia = true;
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      enumerateDevices: async () => deviceList,
      get getDisplayMedia() {
        return displayMedia ? () => Promise.resolve() : undefined;
      },
      addEventListener: (_: string, fn: () => void) => {
        deviceChange = fn;
      },
      removeEventListener: () => {
        deviceChange = undefined;
      },
    },
  });
  localStorage.clear();
  callDevicePreferences.clear();
  resetWebDevicePreferencesForTest();
});

afterEach(() => cleanup());

it('uses the LiveKit room event values of the installed SDK', () => {
  for (const [name, value] of Object.entries(DEVICE_ROOM_EVENTS))
    expect(RoomEvent[name as keyof typeof RoomEvent]).toBe(value);
});

it('applies the remembered microphone, persists a new choice and forgets it at sign-out', async () => {
  deviceList.push(device('headset-9', 'audioinput', 'Jabra Evolve'));
  localStorage.setItem(
    WEB_DEVICE_STORAGE_KEY,
    JSON.stringify({ [`${location.origin}|u1`]: { audioinput: { deviceId: 'old-id', label: 'Jabra Evolve' } } }),
  );
  render(<CallDeviceControls userId="u1" video />);
  // Remembered by label (the browser rotated the id), applied quietly.
  await waitFor(() => expect(env.room.switchActiveDevice).toHaveBeenCalledWith('audioinput', 'headset-9'));
  expect(screen.queryByText(/again/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Audio and video settings' }));
  const mic = screen.getByLabelText('Microphone') as HTMLSelectElement;
  await waitFor(() => expect(mic.value).toBe('headset-9'));
  fireEvent.change(mic, { target: { value: 'mic-1' } });
  await waitFor(() => expect(env.room.switchActiveDevice).toHaveBeenLastCalledWith('audioinput', 'mic-1'));
  await waitFor(() =>
    expect(JSON.parse(localStorage.getItem(WEB_DEVICE_STORAGE_KEY)!)[`${location.origin}|u1`].audioinput).toEqual({
      deviceId: 'mic-1',
      label: 'Built-in microphone',
    }),
  );
  expect(screen.getByLabelText('Camera')).toBeTruthy();
  resetConnectScope('company_switch');
  expect(callDevicePreferences.size()).toBe(1);
  resetConnectScope('logout');
  expect(callDevicePreferences.size()).toBe(0);
  await waitFor(() => expect(localStorage.getItem(WEB_DEVICE_STORAGE_KEY)).toBeNull());
});

it('falls back when the microphone in use is unplugged and explains a denied permission', async () => {
  deviceList.push(device('headset-9', 'audioinput', 'USB headset'));
  env.room.active.audioinput = 'headset-9';
  render(<CallDeviceControls userId="u1" video={false} />);
  await waitFor(() => expect(deviceChange).toBeDefined());
  deviceList = deviceList.filter((d) => d.deviceId !== 'headset-9');
  await act(async () => deviceChange!());
  await waitFor(() => expect(env.room.switchActiveDevice).toHaveBeenCalledWith('audioinput', 'default'));
  expect(await screen.findByText('Your microphone was disconnected. Using Default - Built-in microphone.')).toBeTruthy();
  act(() => env.room.emit('mediaDevicesError', Object.assign(new Error('denied'), { name: 'NotAllowedError' }), 'audioinput'));
  expect(screen.getByRole('alert').textContent).toBe(
    "Microphone access is off for Workspace. Allow it in your browser's site settings. Others cannot hear you.",
  );
  // Audio call: no camera choice.
  fireEvent.click(screen.getByRole('button', { name: 'Audio and video settings' }));
  expect(screen.queryByLabelText('Camera')).toBeNull();
});

it('closes direct-call settings on Escape and restores focus to the settings button', async () => {
  render(<CallDeviceControls userId="u1" video direct />);
  const settings = screen.getByRole('button', { name: 'Audio and video settings' });
  fireEvent.click(settings);
  const mic = screen.getByLabelText('Microphone') as HTMLSelectElement;
  await waitFor(() => expect(mic.disabled).toBe(false));
  mic.focus();
  fireEvent.keyDown(mic, { key: 'Escape' });

  expect(screen.queryByRole('group', { name: 'Call devices' })).toBeNull();
  expect(document.activeElement).toBe(settings);
});

it('remembers only explicit picks, not LiveKit\'s own device switches, and hides LiveKit\'s own menu', async () => {
  deviceList.push(device('usb-2', 'audioinput', 'USB microphone'));
  const scope = `${location.origin}|u1`;
  localStorage.setItem(
    WEB_DEVICE_STORAGE_KEY,
    JSON.stringify({ [scope]: { audioinput: { deviceId: 'mic-1', label: 'Built-in microphone' } } }),
  );
  localStorage.setItem('lk-user-choices', JSON.stringify({ audioDeviceId: 'usb-2' }));
  render(<CallDeviceControls userId="u1" video />);
  await waitFor(() => expect(env.room.switchActiveDevice).toHaveBeenCalledWith('audioinput', 'mic-1'));
  await waitFor(() => expect(deviceChange).toBeDefined());
  // livekit-client switches on its own (first publish, track restart, Firefox/Safari system device): not a choice.
  env.room.active.audioinput = 'usb-2';
  act(() => env.room.emit('activeDeviceChanged', 'audioinput', 'usb-2'));
  expect(callDevicePreferences.get(scope)).toEqual({ audioinput: { deviceId: 'mic-1', label: 'Built-in microphone' } });
  // A device-list change returns to the remembered microphone.
  await act(async () => deviceChange!());
  await waitFor(() => expect(env.room.active.audioinput).toBe('mic-1'));
  // An explicit pick elsewhere (T038's pre-join picker) goes through saveCallDeviceChoice and is kept.
  saveCallDeviceChoice(scope, 'audioinput', { deviceId: 'usb-2', label: 'USB microphone' });
  await act(async () => deviceChange!());
  await waitFor(() => expect(env.room.active.audioinput).toBe('usb-2'));
  (env.room.switchActiveDevice as ReturnType<typeof vi.fn>).mockClear();
  deviceList.push(device('cam-2', 'videoinput', 'USB camera'));
  await act(async () => deviceChange!());
  await act(async () => {});
  expect(env.room.switchActiveDevice).not.toHaveBeenCalledWith('audioinput', 'mic-1');
  expect(callDevicePreferences.get(scope).audioinput).toEqual({ deviceId: 'usb-2', label: 'USB microphone' });
  // LiveKit's unscoped choices from before T032 go at sign-out.
  resetConnectScope('logout');
  expect(localStorage.getItem('lk-user-choices')).toBeNull();
  const css = readFileSync(`${process.cwd()}/src/calls/devices/callDevices.css`, 'utf8');
  expect(css).toMatch(/\.connect-call-controls \.lk-button-group-menu \{ display: none; \}/);
});

it('offers no screen share when the grant does not allow it', () => {
  render(<CallShareControl kind="video" publish={{ sources: ['microphone', 'camera'] }} connected />);
  expect(screen.queryByRole('button', { name: 'Share screen' })).toBeNull();
  cleanup();
  displayMedia = false;
  render(<CallShareControl kind="video" connected />);
  expect((screen.getByRole('button', { name: 'Share screen' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText(/cannot share a screen/)).toBeTruthy();
});

it('publishes nothing when the picker is refused, and stops a share under the person’s control', async () => {
  const share = env.room.localParticipant.setScreenShareEnabled;
  share.mockRejectedValueOnce(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }));
  render(<CallShareControl kind="video" publish={{ sources: ['microphone', 'camera', 'screen_share'] }} connected />);
  fireEvent.click(screen.getByRole('button', { name: 'Share screen' }));
  expect(await screen.findByText(/permission was not given/)).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Share screen' }));
  await screen.findByRole('status');
  expect(share).toHaveBeenLastCalledWith(
    true,
    expect.objectContaining({ contentHint: 'detail', audio: true }),
    expect.objectContaining({ degradationPreference: 'maintain-resolution' }),
  );
  expect(screen.getByRole('status').textContent).toContain('You are sharing your screen');
  fireEvent.click(screen.getByRole('button', { name: 'Stop sharing' }));
  await waitFor(() => expect(share).toHaveBeenLastCalledWith(false));
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  // The browser's own "Stop sharing" bar.
  fireEvent.click(screen.getByRole('button', { name: 'Share screen' }));
  await screen.findByRole('status');
  act(() => env.room.emit('localTrackUnpublished', { source: 'screen_share' }));
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByText('Screen sharing stopped.')).toBeTruthy();
});

it('can share again when the connection broke while the sharing had only begun', async () => {
  const share = env.room.localParticipant.setScreenShareEnabled;
  share.mockImplementationOnce(() => new Promise(() => {}));
  render(<CallShareControl kind="video" connected />);
  fireEvent.click(screen.getByRole('button', { name: 'Share screen' }));
  await screen.findByRole('button', { name: 'Choose what to share…' });
  act(() => env.room.emit('disconnected'));
  expect(screen.getByText('Screen sharing stopped.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Share screen' }));
  await screen.findByRole('status');
});

it('ends a share when the call disconnects or the view goes away', async () => {
  const share = env.room.localParticipant.setScreenShareEnabled;
  const { rerender, unmount } = render(<CallShareControl kind="video" connected />);
  fireEvent.click(screen.getByRole('button', { name: 'Share screen' }));
  await screen.findByRole('status');
  rerender(<CallShareControl kind="video" connected={false} />);
  await waitFor(() => expect(share).toHaveBeenLastCalledWith(false));
  rerender(<CallShareControl kind="video" connected />);
  fireEvent.click(screen.getByRole('button', { name: 'Share screen' }));
  await screen.findByRole('status');
  share.mockClear();
  unmount();
  await waitFor(() => expect(share).toHaveBeenCalledWith(false));
});

it('keeps keyboard focus on the direct-call share button when switching between start and stop', async () => {
  render(<CallShareControl kind="video" connected direct />);
  const button = screen.getByRole('button', { name: 'Share screen' });
  button.focus();
  fireEvent.click(button);

  expect(await screen.findByRole('button', { name: 'Stop sharing' })).toBe(button);
  expect(screen.getByRole('status').textContent).toContain('You are sharing your screen');
  expect(document.activeElement).toBe(button);

  fireEvent.click(button);
  expect(await screen.findByRole('button', { name: 'Share screen' })).toBe(button);
  expect(document.activeElement).toBe(button);
});

function ref(identity: string, source: 'camera' | 'screen_share', local = false, muted = false) {
  return { participant: { identity, name: identity.toUpperCase(), isLocal: local }, source, publication: { isMuted: muted } };
}

it('shows a remote share on the stage, keeps a pin and recovers when the share stops', async () => {
  env.tracks = [ref('me', 'camera', true), ref('ann', 'camera'), ref('bob', 'camera'), ref('bob', 'screen_share')];
  const { rerender } = render(<CallStage />);
  const stage = () => document.querySelector('.connect-call-tile-stage [data-track]')?.getAttribute('data-track');
  expect(stage()).toBe('bob:screen_share');
  fireEvent.click(screen.getByRole('button', { name: "Pin BOB's screen" }));
  expect(screen.getByRole('button', { name: "Unpin BOB's screen" }).getAttribute('aria-pressed')).toBe('true');
  act(() => env.room.emit('activeSpeakersChanged', [{ identity: 'ann' }]));
  expect(stage()).toBe('bob:screen_share');
  // Bob stops sharing (or loses the grant): the pin goes, Ann speaks.
  env.tracks = env.tracks.slice(0, 3);
  rerender(<CallStage />);
  await waitFor(() => expect(stage()).toBe('ann:camera'));
  expect(screen.getByText('The pinned video ended. Showing the active speaker.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Gallery view' }));
  expect(document.querySelector('.connect-call-tile-stage')).toBeNull();
  expect(document.querySelectorAll('.connect-call-gallery [data-track]').length).toBe(3);
  // A remote camera that is off says so.
  env.tracks = [ref('me', 'camera', true), ref('ann', 'camera', false, true)];
  rerender(<CallStage />);
  expect(screen.getByText('Their camera is off')).toBeTruthy();
});
