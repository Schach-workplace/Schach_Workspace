// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { callDevicePreferences, devicePreferenceScope } from '../../../shared/communication/callDevices';
import { chooseOption } from '../test/select';

const env = vi.hoisted(() => ({
  supported: true,
  devices: [
    { deviceId: 'default', kind: 'audiooutput', label: 'Default' },
    { deviceId: 'headset', kind: 'audiooutput', label: 'Headset' },
  ],
}));
vi.mock('../calls/devices/webDevices', () => ({
  webSpeakerSelection: () => env.supported,
  listWebDevices: async () => env.devices,
  loadWebDevicePreferences: async () => {},
  watchWebDevices: () => () => {},
}));
import { MeetingSpeakerChoice } from './MeetingSpeakerChoice';

afterEach(() => {
  cleanup();
  env.supported = true;
  callDevicePreferences.clear();
});

it('remembers a chosen speaker for the authenticated browser user', async () => {
  const scope = devicePreferenceScope(location.origin, 'user');
  render(<MeetingSpeakerChoice userId="user" checked disabled={false} />);
  const speaker = screen.getByRole('combobox', { name: 'Speaker' });
  await waitFor(() => expect((speaker as HTMLButtonElement).disabled).toBe(false));
  chooseOption(speaker, 'headset');
  expect(callDevicePreferences.get(scope).audiooutput).toEqual({ deviceId: 'headset', label: 'Headset' });
});

it('explains system audio routing on a browser without speaker selection', () => {
  env.supported = false;
  render(<MeetingSpeakerChoice userId="user" checked disabled={false} />);
  expect(screen.queryByRole('combobox', { name: 'Speaker' })).toBeNull();
  expect(screen.getByText(/system|browser/i)).toBeTruthy();
});
