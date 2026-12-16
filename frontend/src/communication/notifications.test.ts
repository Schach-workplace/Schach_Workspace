// @vitest-environment happy-dom
// Connect 2.0 T026 on web: the shared notification cases, Web Push
// registration and the sign-out reset of a browser subscription.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registerNotificationCases } from '../../../shared/communication/notifications.cases';

const api = vi.hoisted(() => ({
  calls: [] as { path: string; method?: string; body?: unknown }[],
  webPush: { enabled: false, reason: 'not_configured' } as Record<string, unknown>,
}));
vi.mock('../data/api', () => ({
  request: vi.fn(async (path: string, options: { method?: string; body?: unknown } = {}) => {
    api.calls.push({ path, method: options.method, body: options.body });
    if (path === '/communication/web-push') return api.webPush;
    if (path === '/devices') return { id: 'device-1' };
    return {};
  }),
}));
vi.mock('./realtime', () => ({ setRealtimeDnd: vi.fn() }));

import {
  base64UrlBytes,
  disableBrowserNotifications,
  enableBrowserNotifications,
  forgetWebPush,
  webPushOwnerForTest,
  webPushSupport,
} from './notifications';

registerNotificationCases(it, expect);

const key = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
let subscription: { unsubscribe: ReturnType<typeof vi.fn>; options: { applicationServerKey: ArrayBuffer | null }; toJSON: () => unknown } | null;
const subscribe = vi.fn(async () => {
  subscription = {
    unsubscribe: vi.fn(async () => {
      subscription = null;
      return true;
    }),
    options: { applicationServerKey: base64UrlBytes(key).buffer as ArrayBuffer },
    toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'p', auth: 'a' } }),
  };
  return subscription;
});
const registration = { pushManager: { subscribe, getSubscription: async () => subscription } };

beforeEach(() => {
  api.calls = [];
  api.webPush = { enabled: false, reason: 'not_configured' };
  subscription = null;
  subscribe.mockClear();
  localStorage.clear();
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: async () => registration },
  });
  vi.stubGlobal('PushManager', function PushManager() {});
  vi.stubGlobal('Notification', { requestPermission: vi.fn(async () => 'granted'), permission: 'granted' });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it('reports why Web Push is unavailable instead of failing open', () => {
  expect(webPushSupport({ isSecureContext: false })).toBe('insecure');
  expect(webPushSupport({ isSecureContext: true, navigator: {} })).toBe('unsupported');
  expect(
    webPushSupport({ isSecureContext: true, navigator: { serviceWorker: {} }, PushManager: {}, Notification: {} }),
  ).toBe('supported');
  expect(Array.from(base64UrlBytes('AQID_-8'))).toEqual([1, 2, 3, 255, 239]);
});

it('does not subscribe when the server has no VAPID configuration', async () => {
  await expect(enableBrowserNotifications('user-a')).rejects.toThrow(/not set up on this server/);
  expect(subscribe).not.toHaveBeenCalled();
  expect(api.calls.some((c) => c.path === '/devices')).toBe(false);
});

it('does not subscribe when permission is refused', async () => {
  api.webPush = { enabled: true, publicKey: key };
  vi.stubGlobal('Notification', { requestPermission: vi.fn(async () => 'denied'), permission: 'denied' });
  await expect(enableBrowserNotifications('user-a')).rejects.toThrow(/blocked/);
  expect(subscribe).not.toHaveBeenCalled();
});

it('subscribes with the server key, registers the browser device and clears it again', async () => {
  api.webPush = { enabled: true, publicKey: key };
  await enableBrowserNotifications('user-a');
  expect(subscribe).toHaveBeenCalledWith(
    expect.objectContaining({ userVisibleOnly: true, applicationServerKey: base64UrlBytes(key) }),
  );
  const device = api.calls.find((c) => c.path === '/devices')!;
  expect(device.body).toMatchObject({ platform: 'web', pushProvider: 'webpush' });
  expect(JSON.parse((device.body as { pushToken: string }).pushToken).endpoint).toBe(
    'https://fcm.googleapis.com/fcm/send/abc',
  );
  expect(webPushOwnerForTest()).toBe('user-a');

  api.calls = [];
  await disableBrowserNotifications('user-a');
  expect(subscription).toBeNull();
  expect(api.calls.find((c) => c.path === '/devices')!.body).toMatchObject({
    deviceId: 'device-1',
    pushProvider: '',
    pushToken: '',
  });
  expect(webPushOwnerForTest()).toBe('');
});

it('sign-out unsubscribes this browser so the next person gets no hints', async () => {
  api.webPush = { enabled: true, publicKey: key };
  await enableBrowserNotifications('user-a');
  const held = subscription!;
  forgetWebPush();
  await vi.waitFor(() => expect(held.unsubscribe).toHaveBeenCalled());
  expect(webPushOwnerForTest()).toBe('');
});
