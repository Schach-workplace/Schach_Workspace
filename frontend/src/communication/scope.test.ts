// @vitest-environment happy-dom
import { it, expect, vi } from 'vitest';

const realtime = vi.hoisted(() => ({ open: false }));
vi.mock('./realtime', () => ({
  resetRealtime: () => {
    realtime.open = false;
  },
}));

import * as implementation from './scope';
import { markWebPushOwnerForTest, webPushOwnerForTest } from './notifications';
import * as drafts from '../../../shared/communication/drafts';
import * as attempts from '../../../shared/business/attempts';
import * as exportKeys from '../../../shared/communication/exportSelection';
import * as spaces from '../../../shared/communication/spaces';
import * as search from '../../../shared/communication/search';
import { registerScopeResetCases } from '../../../shared/communication/scopeReset.cases';

registerScopeResetCases(it, expect, implementation, { drafts, attempts, exports: exportKeys, spaces, search }, [
  {
    name: 'realtime',
    keepOn: ['denied'],
    seed: () => {
      realtime.open = true;
    },
    present: () => realtime.open,
  },
  {
    name: 'remembered_preferences',
    keepOn: ['company_switch', 'denied'],
    seed: () => {
      localStorage.setItem('schach.workspace.api.company', 'company-a');
      localStorage.setItem('schach.workspace.demo.company', 'company-a');
    },
    present: () =>
      localStorage.getItem('schach.workspace.api.company') !== null ||
      localStorage.getItem('schach.workspace.demo.company') !== null,
  },
  {
    name: 'web_push',
    keepOn: ['company_switch', 'denied'],
    seed: () => markWebPushOwnerForTest('user-a'),
    present: () => webPushOwnerForTest() !== '',
  },
]);

it('forgets the remembered company only on logout, and keeps unrelated device keys', () => {
  localStorage.setItem('schach.workspace.api.company', 'company-a');
  localStorage.setItem('schach.web-device.user-a', 'device-1');
  implementation.resetConnectScope('company_switch');
  expect(localStorage.getItem('schach.workspace.api.company')).toBe('company-a');
  implementation.resetConnectScope('logout');
  expect(localStorage.getItem('schach.workspace.api.company')).toBeNull();
  expect(localStorage.getItem('schach.web-device.user-a')).toBe('device-1');
});

it('T026: after a reload, sign-out still unsubscribes this browser; a company switch or denial does not', async () => {
  const unsubscribe = vi.fn(async () => true);
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistration: async () => ({ pushManager: { getSubscription: async () => ({ unsubscribe }) } }),
    },
  });
  // A fresh page: the subscription exists in the browser, nothing about it in memory.
  vi.resetModules();
  const page = await import('./scope');
  page.resetConnectScope('company_switch');
  page.resetConnectScope('denied');
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(unsubscribe).not.toHaveBeenCalled();
  page.resetConnectScope('logout');
  await vi.waitFor(() => expect(unsubscribe).toHaveBeenCalledTimes(1));
});
