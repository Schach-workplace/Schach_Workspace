// @vitest-environment happy-dom
// Connect 2.0 T050 on web: company automation settings (flags, tokens, webhooks, calendar).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  calls: [] as { path: string; method?: string; body?: unknown }[],
  features: {} as Record<string, unknown>,
}));
vi.mock('../data/api', () => ({
  request: vi.fn(async (path: string, options: { method?: string; body?: unknown } = {}) => {
    api.calls.push({ path, method: options.method, body: options.body });
    const p = path.replace('/companies/co-1', '');
    if (p === '/connect/v2/features') return api.features;
    if (p === '/connect/v2/automation/service-accounts' && !options.method)
      return {
        serviceAccounts: [
          {
            id: 'sa-1',
            name: 'Bot',
            roomIds: ['room-1'],
            actions: ['message.post'],
            status: 'active',
            tokens: [{ id: 'tok-1', name: 'Old', roomIds: ['room-1'], actions: ['message.post'], expiresAt: '2027-03-01T00:00:00Z', state: 'active' }],
          },
        ],
      };
    if (p === '/connect/v2/automation/service-accounts/sa-1/tokens') return { token: { id: 'tok-2' }, secret: 'placeholder-token-value' };
    if (p === '/connect/v2/automation/webhooks' && !options.method) return { endpoints: [] };
    if (p === '/conversations') return { conversations: [{ id: 'room-1', title: 'Ops', kind: 'group' }, { id: 'dm-1', title: 'Ann', kind: 'dm' }] };
    if (p === '/connect/v2/calendar') return { provider: 'fake', connection: null };
    return {};
  }),
}));

import AutomationAdmin from './AutomationAdmin';
import { calendarReturn, routeCalendarReturn, startCalendarSignIn } from '../calendarReturn';

beforeEach(() => {
  api.calls = [];
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});
afterEach(cleanup);

const off = { features: { workflowAutomation: false, calendarConnector: false }, canManage: true, flags: { workflow_automation: false, calendar_connector: false }, calendarConfigured: false };
const on = { features: { workflowAutomation: true, calendarConnector: true }, canManage: true, flags: { workflow_automation: true, calendar_connector: true }, calendarConfigured: true };

it('renders nothing for members while every feature is off', async () => {
  api.features = { features: { workflowAutomation: false, calendarConnector: false } };
  const { container } = render(<AutomationAdmin company="co-1" admin={false} />);
  await waitFor(() => expect(api.calls.length).toBe(1));
  expect(container.innerHTML).toBe('');
});

it('shows admins the off-by-default flags with the review warning and toggles through the audited endpoint', async () => {
  api.features = off;
  render(<AutomationAdmin company="co-1" admin />);
  expect(await screen.findByText(/off by default/)).toBeTruthy();
  const flag = screen.getByLabelText('Workflow automation') as HTMLInputElement;
  expect(flag.checked).toBe(false);
  expect(screen.queryByText('Service accounts')).toBeNull();
  fireEvent.click(flag);
  await waitFor(() => expect(api.calls.some((c) => c.method === 'PUT')).toBe(true));
  const put = api.calls.find((c) => c.method === 'PUT')!;
  expect(put.path).toBe('/companies/co-1/connect/v2/features/workflow_automation');
  expect(put.body).toEqual({ enabled: true });
});

it('shows a new token once, offers only rooms that can host workflows and revokes tokens', async () => {
  api.features = on;
  render(<AutomationAdmin company="co-1" admin />);
  expect(await screen.findByText('Bot')).toBeTruthy();
  const rooms = screen.getByLabelText('Service account rooms') as HTMLSelectElement;
  expect(Array.from(rooms.options).map((o) => o.value)).toEqual(['room-1']);
  fireEvent.click(screen.getByText('New token (90 days)'));
  expect(await screen.findByText('placeholder-token-value')).toBeTruthy();
  const mint = api.calls.find((c) => c.path.endsWith('/tokens'))!;
  expect(mint.body).toMatchObject({ roomIds: ['room-1'], actions: ['message.post'], expiresInDays: 90 });
  fireEvent.click(screen.getByText('I copied it'));
  expect(screen.queryByText('placeholder-token-value')).toBeNull();
  fireEvent.click(screen.getByText('Revoke'));
  await waitFor(() => expect(api.calls.some((c) => c.method === 'DELETE' && c.path.endsWith('/tokens/tok-1'))).toBe(true));
});

it('lets a member connect their calendar when the connector is on', async () => {
  api.features = { features: { workflowAutomation: false, calendarConnector: true } };
  render(<AutomationAdmin company="co-1" admin={false} />);
  expect(await screen.findByText('Connect calendar')).toBeTruthy();
  expect(screen.queryByText(/off by default/)).toBeNull();
  expect(api.calls.some((c) => c.path.includes('/automation/'))).toBe(false);
});

it('completes a calendar sign-in this browser started, once, and stays on settings', async () => {
  api.features = { features: { workflowAutomation: false, calendarConnector: true } };
  startCalendarSignIn('co-1');
  window.history.replaceState(null, '', '/?state=state-1&code=code-1');
  routeCalendarReturn();
  expect(window.location.hash).toBe('#settings');
  render(<AutomationAdmin company="co-1" admin={false} />);
  await screen.findByText('Connect calendar');
  const callbacks = api.calls.filter((c) => c.path.endsWith('/calendar/callback'));
  expect(callbacks).toEqual([
    { path: '/companies/co-1/connect/v2/calendar/callback', method: 'POST', body: { state: 'state-1', code: 'code-1' } },
  ]);
  expect(window.location.search).toBe('');
  expect(window.location.hash).toBe('#settings');
  expect(calendarReturn()).toBeNull();
});

it('ignores a calendar return this browser did not start or that belongs to another company', async () => {
  api.features = { features: { workflowAutomation: false, calendarConnector: true } };
  window.history.replaceState(null, '', '/?state=state-1&code=code-1');
  routeCalendarReturn();
  expect(window.location.hash).toBe('');
  startCalendarSignIn('co-2');
  render(<AutomationAdmin company="co-1" admin={false} />);
  await screen.findByText('Connect calendar');
  expect(api.calls.some((c) => c.path.endsWith('/calendar/callback'))).toBe(false);
});
