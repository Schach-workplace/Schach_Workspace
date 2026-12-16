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
import { registerScopeResetCases } from '../../../shared/communication/scopeReset.cases';

registerScopeResetCases(it, expect, implementation, { drafts, attempts, exports: exportKeys, spaces }, [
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
