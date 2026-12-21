// @vitest-environment happy-dom
// T051: the administrator's Connect policy and a room's retention on the web.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import ConnectPolicyPanel from './ConnectPolicyPanel';
import RoomRetentionPanel from './RetentionEditor';
import type { ConfirmationOptions } from '../../../shared/auth/confirmation';
import type { AuditExport, ConnectPolicy } from '../../../shared/communication/policy';
import { retentionEffect, roomRetention } from '../../../shared/communication/policy.cases';

const asked: ConfirmationOptions[] = [];
let answer = true;
vi.mock('../components/ConfirmationDialog', () => ({
  useConfirmation: () => async (options: ConfirmationOptions) => {
    asked.push(options);
    return answer;
  },
}));
vi.mock('@/components/ui/workspace-select', () => ({
  WorkspaceSelect: ({
    value,
    onValueChange,
    children,
    disabled,
    ...props
  }: {
    value: string;
    onValueChange: (v: string) => void;
    children: ReactNode;
    disabled?: boolean;
  }) => (
    <select
      {...props}
      disabled={disabled}
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
    >
      {children}
    </select>
  ),
  SelectOption: ({ value, children }: { value?: string; children: ReactNode }) => (
    <option value={value ?? String(children)}>{children}</option>
  ),
}));

const data = {
  company: { id: 'c1' },
  me: { id: 'ana', role: 'admin' },
  people: [
    { id: 'ana', name: 'Ana', active: true },
    { id: 'ben', name: 'Ben', active: true },
  ],
} as any;
const rule = (days: number) => ({ days, source: 'deployment' as const });
const policy = (extra: Partial<ConnectPolicy> = {}): ConnectPolicy => ({
  version: 3,
  role: 'admin',
  retention: { messages: rule(365), files: rule(90), recordings: rule(90) },
  overrides: { messageRetentionDays: null, fileRetentionDays: null, recordingRetentionDays: null },
  defaults: { messages: 365, files: 90, recordings: 90 },
  limits: { messages: 3650, files: 3650, recordings: 90 },
  guests: { allowed: true, linkMaxMinutes: null, linkMaxUses: null },
  editors: { retention: 'admin', guests: 'admin', holds: 'admin', exports: 'ceo' },
  can: { retention: true, guests: true, holds: true, exports: true },
  kinds: [{ kind: 'messages', label: 'Messages', class: 'messages' }],
  rooms: [],
  hiddenRooms: 2,
  moreRooms: false,
  holds: [],
  removedLast30Days: [],
  lastSweepAt: null,
  ...extra,
});
const auditExport = (extra: Partial<AuditExport> = {}): AuditExport => ({
  id: 'x1',
  state: 'pending',
  purpose: 'Access review',
  from: '2026-12-01T00:00:00Z',
  to: '2026-12-17T00:00:00Z',
  actionPrefix: '',
  requestedBy: 'ben',
  requestedAt: '2026-12-17T10:00:00Z',
  decideBy: '2026-12-24T10:00:00Z',
  decidedBy: '',
  decidedAt: null,
  expiresAt: null,
  downloads: 0,
  maxDownloads: 10,
  canDecide: true,
  canCancel: false,
  canDownload: false,
  ...extra,
});

let routes: Record<string, (body: any) => { status?: number; body: unknown }>;
let calls: { key: string; body: any }[];
const called = (key: string) => calls.filter((c) => c.key === key);
beforeEach(() => {
  asked.length = 0;
  answer = true;
  calls = [];
  routes = {
    'GET /connect/v2/policy': () => ({ body: policy() }),
    'GET /connect/v2/policy/audit-exports': () => ({ body: { exports: [] } }),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const key = `${init.method ?? 'GET'} ${String(url).split('/companies/c1')[1]}`;
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ key, body });
      const route = routes[key];
      if (!route) throw new Error('unexpected request ' + key);
      const result = route(body);
      return new Response(JSON.stringify(result.body), { status: result.status ?? 200 });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const section = async (name: string) => within(await screen.findByRole('region', { name }));

it('shows what a shorter retention deletes and saves only after confirmation', async () => {
  routes['POST /connect/v2/policy/preview'] = () => ({ body: retentionEffect({ version: 3 }) });
  routes['PATCH /connect/v2/policy'] = () => ({
    body: policy({
      version: 4,
      overrides: {
        messageRetentionDays: 30,
        fileRetentionDays: null,
        recordingRetentionDays: null,
      },
    }),
  });
  render(<ConnectPolicyPanel data={data} />);
  const area = await section('Retention');
  const field = area.getByLabelText('Messages (days)');
  expect((area.getByRole('button', { name: 'Review and save' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.change(field, { target: { value: '30' } });
  answer = false;
  fireEvent.click(area.getByRole('button', { name: 'Review and save' }));
  await waitFor(() => expect(asked).toHaveLength(1));
  expect(asked[0].description).toContain('1,200 messages');
  expect(asked[0].confirmLabel).toBe('Delete and save');
  await waitFor(() => expect(area.getByRole('button', { name: 'Review and save' })).toBeTruthy());
  expect(called('PATCH /connect/v2/policy')).toHaveLength(0);

  answer = true;
  fireEvent.click(area.getByRole('button', { name: 'Review and save' }));
  await waitFor(() => expect(called('PATCH /connect/v2/policy')).toHaveLength(1));
  expect(called('PATCH /connect/v2/policy')[0].body).toEqual({
    messageRetentionDays: 30,
    expectedVersion: 3,
    confirmation: 'seen',
  });
  expect(await area.findByText('Retention saved.')).toBeTruthy();
});

it('refuses a value outside the limits before asking the server', async () => {
  render(<ConnectPolicyPanel data={data} />);
  const area = await section('Retention');
  fireEvent.change(area.getByLabelText('Recordings (days)'), { target: { value: '91' } });
  expect(area.getByText(/from 1 to 90/)).toBeTruthy();
  expect((area.getByRole('button', { name: 'Review and save' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});

it('names no private conversation and offers no role above the administrator', async () => {
  render(<ConnectPolicyPanel data={data} />);
  expect(await screen.findByText('2 private conversations you are not in')).toBeTruthy();
  const area = await section('Who can change policies');
  expect(area.queryAllByRole('combobox')).toHaveLength(0);
  expect(area.getByText('CEO or founder')).toBeTruthy();
});

it('shows read-only retention and no controls without the editor role', async () => {
  routes['GET /connect/v2/policy'] = () => ({
    body: policy({
      can: { retention: false, guests: false, holds: false, exports: false },
      holds: [
        {
          id: 'h1',
          scope: 'room',
          kind: '',
          label: 'Everything',
          reason: '',
          placedBy: 'ben',
          placedAt: '2026-12-17T10:00:00Z',
          hidden: true,
        },
      ],
    }),
  });
  render(<ConnectPolicyPanel data={data} />);
  const area = await section('Retention');
  expect(area.getByText('Messages: 365 days, workspace default')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Review and save' })).toBeNull();
  expect(screen.queryByRole('button', { name: /Release|Place hold/ })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Audit exports' })).toBeNull();
  expect(called('GET /connect/v2/policy/audit-exports')).toHaveLength(0);
  expect(screen.getByText(/A private conversation you are not in/)).toBeTruthy();
});

it('releases a hold only after its effect is confirmed', async () => {
  const hold = {
    id: 'h1',
    scope: 'company' as const,
    kind: '',
    label: 'Everything',
    reason: 'Case 12',
    placedBy: 'ben',
    placedAt: '2026-12-17T10:00:00Z',
  };
  routes['GET /connect/v2/policy'] = () => ({ body: policy({ holds: [hold] }) });
  routes['POST /connect/v2/policy/holds/h1/release/preview'] = () => ({ body: retentionEffect() });
  routes['POST /connect/v2/policy/holds/h1/release'] = () => ({ body: { ok: true } });
  render(<ConnectPolicyPanel data={data} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Release hold on the company' }));
  await waitFor(() =>
    expect(called('POST /connect/v2/policy/holds/h1/release')[0]?.body).toEqual({
      confirmation: 'seen',
    }),
  );
  expect(asked[0].description).toContain('cannot be undone');
});

it('asks again with the new numbers when something changed since the review', async () => {
  routes['POST /connect/v2/policy/preview'] = () => ({
    body: retentionEffect({ version: 3, confirmation: 'first' }),
  });
  routes['PATCH /connect/v2/policy'] = (body) =>
    body.confirmation === 'second'
      ? { body: policy({ version: 4 }) }
      : {
          status: 409,
          body: {
            error: {
              code: 'retention_confirmation_required',
              message: 'Review again.',
              effect: retentionEffect({
                confirmation: 'second',
                total: 1500,
                impact: [{ kind: 'messages', label: 'Messages', count: 1500 }],
              }),
            },
          },
        };
  render(<ConnectPolicyPanel data={data} />);
  const area = await section('Retention');
  fireEvent.change(area.getByLabelText('Messages (days)'), { target: { value: '30' } });
  fireEvent.click(area.getByRole('button', { name: 'Review and save' }));
  expect(await area.findByText('Retention saved.')).toBeTruthy();
  expect(asked).toHaveLength(2);
  expect(asked[1].description).toContain('changed since you reviewed it');
  expect(asked[1].description).toContain('1,500 messages');
  expect(called('PATCH /connect/v2/policy').map((c) => c.body.confirmation)).toEqual([
    'first',
    'second',
  ]);
});

it('says that a hold on messages leaves files out and offers to include them', async () => {
  routes['POST /connect/v2/policy/holds'] = () => ({ body: { hold: {} } });
  render(<ConnectPolicyPanel data={data} />);
  const area = await section('Retention holds');
  expect(area.queryByText(/does not keep their files/)).toBeNull();
  fireEvent.change(area.getByRole('combobox', { name: 'Content to hold' }), {
    target: { value: 'messages' },
  });
  expect(area.getByText(/does not keep their files/)).toBeTruthy();
  fireEvent.change(area.getByLabelText('Reason'), { target: { value: 'Case 12' } });
  fireEvent.click(area.getByRole('button', { name: 'Place hold' }));
  await waitFor(() =>
    expect(called('POST /connect/v2/policy/holds')[0]?.body).toEqual({
      kind: 'messages',
      reason: 'Case 12',
      includeFiles: true,
    }),
  );
});

it('offers a decision only on another person’s export and a download only to its requester', async () => {
  routes['GET /connect/v2/policy/audit-exports'] = () => ({
    body: {
      exports: [
        auditExport(),
        auditExport({ id: 'x2', requestedBy: 'ana', canDecide: false, canCancel: true }),
      ],
    },
  });
  routes['POST /connect/v2/policy/audit-exports/x1/approve'] = () => ({ body: { export: {} } });
  render(<ConnectPolicyPanel data={data} />);
  const area = await section('Audit exports');
  expect(await area.findAllByRole('button', { name: 'Approve' })).toHaveLength(1);
  expect(area.getAllByRole('button', { name: 'Cancel request' })).toHaveLength(1);
  expect(area.queryByRole('button', { name: 'Download' })).toBeNull();
  fireEvent.click(area.getByRole('button', { name: 'Approve' }));
  await waitFor(() =>
    expect(called('POST /connect/v2/policy/audit-exports/x1/approve')).toHaveLength(1),
  );
});

it('retries an export request with the same key and shows the server message', async () => {
  let fail = true;
  routes['POST /connect/v2/policy/audit-exports'] = () =>
    fail
      ? { status: 500, body: { error: { code: 'internal_error', message: 'Try again.' } } }
      : { body: { export: auditExport() } };
  render(<ConnectPolicyPanel data={data} />);
  const area = await section('Audit exports');
  fireEvent.change(area.getByLabelText('Purpose'), { target: { value: 'Access review' } });
  fireEvent.click(area.getByRole('button', { name: 'Request export' }));
  expect(await screen.findByText('Try again.')).toBeTruthy();
  fail = false;
  await waitFor(() =>
    expect((area.getByRole('button', { name: 'Request export' }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  fireEvent.click(area.getByRole('button', { name: 'Request export' }));
  await waitFor(() => expect(called('POST /connect/v2/policy/audit-exports')).toHaveLength(2));
  const [first, second] = called('POST /connect/v2/policy/audit-exports');
  expect(first.body.scope).toBe('connect_audit');
  expect(second.body.retryKey).toBe(first.body.retryKey);
});

it('shows a member what applies in a room, without controls', async () => {
  routes['GET /conversations/r1/retention'] = () => ({ body: roomRetention({ canEdit: false }) });
  render(<RoomRetentionPanel companyId="c1" conversationId="r1" />);
  expect(await screen.findByText(/Messages here are deleted after 30 days/)).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});

it('reloads a room policy that changed meanwhile', async () => {
  let view = roomRetention();
  routes['GET /conversations/r1/retention'] = () => ({ body: view });
  routes['POST /conversations/r1/retention/preview'] = () => ({
    body: retentionEffect({ requiresConfirmation: false, total: 0, impact: [] }),
  });
  routes['PATCH /conversations/r1/retention'] = () => {
    view = roomRetention({
      version: 5,
      overrides: { messageRetentionDays: 14, fileRetentionDays: null, recordingRetentionDays: null },
    });
    return { status: 409, body: { error: { code: 'version_conflict', message: 'changed' } } };
  };
  render(<RoomRetentionPanel companyId="c1" conversationId="r1" />);
  const messages = await screen.findByLabelText<HTMLInputElement>('Messages (days)');
  fireEvent.change(messages, { target: { value: '60' } });
  const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Review and save' });
  expect(messages.value).toBe('60');
  expect(save.disabled).toBe(false);
  fireEvent.click(save);
  expect(await screen.findByText(/Someone else changed this policy/)).toBeTruthy();
  await waitFor(() =>
    expect((screen.getByLabelText('Messages (days)') as HTMLInputElement).value).toBe('14'),
  );
  expect(called('PATCH /conversations/r1/retention')[0]?.body).toMatchObject({
    messageRetentionDays: 60,
    expectedVersion: roomRetention().version,
  });
  expect(asked).toHaveLength(0);
});

it('shows nothing on a server without retention policies', async () => {
  routes['GET /conversations/r1/retention'] = () => ({
    status: 404,
    body: { error: { code: 'not_found', message: 'x' } },
  });
  const { container } = render(<RoomRetentionPanel companyId="c1" conversationId="r1" />);
  await waitFor(() => expect(called('GET /conversations/r1/retention')).toHaveLength(1));
  expect(container.textContent).toBe('');
});
