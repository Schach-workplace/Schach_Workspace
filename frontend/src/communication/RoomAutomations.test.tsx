// @vitest-environment happy-dom
// Connect 2.0 T050 on web: a room's automations (flag-gated, manager-only edits).
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import RoomAutomations from './RoomAutomations';

afterEach(cleanup);

const workflow = {
  id: 'wf-1',
  name: 'Standup notes',
  trigger: 'message.posted',
  status: 'active',
  currentVersion: 2,
  actionTypes: ['message.post'],
  definition: {
    version: 2,
    name: 'Standup notes',
    trigger: 'message.posted',
    triggerConfig: { keyword: 'standup' },
    actions: [{ type: 'message.post', body: 'Thanks!' }],
    serviceAccountId: 'sa-1',
    publishedBy: 'user-1',
    publishedAt: '2026-12-17T10:00:00Z',
  },
};

function fake(over: { enabled?: boolean; canManage?: boolean; canSeeRuns?: boolean } = {}) {
  const calls: { path: string; body: unknown; method?: string }[] = [];
  const command = vi.fn(async (path: string, body: unknown, method?: string) => {
    calls.push({ path, body, method });
    if (path === '/connect/v2/features') return { features: { workflowAutomation: over.enabled ?? true, calendarConnector: false } };
    if (path.endsWith('/runs'))
      return {
        runs: [
          { id: 'run-1', version: 2, trigger: 'message.posted', source: 'event', status: 'failed', error: 'authority_lost', attempts: 1, createdAt: '2026-12-17T10:01:00Z', steps: [] },
        ],
      };
    if (path.endsWith('/automation') && method === 'GET')
      return {
        workflows: [workflow],
        canManage: over.canManage ?? false,
        canSeeRuns: over.canSeeRuns ?? false,
        serviceAccounts: [{ id: 'sa-1', name: 'Bot', actions: ['message.post'] }],
        endpoints: [],
      };
    return {};
  });
  return { calls, command: command as unknown as <T>(path: string, body: unknown, method?: string) => Promise<T> };
}

it('renders nothing while the tenant flag is off and never reads the room', async () => {
  const { calls, command } = fake({ enabled: false });
  const { container } = render(<RoomAutomations conversationId="room-1" people={[]} command={command} />);
  await waitFor(() => expect(calls.length).toBe(1));
  expect(container.innerHTML).toBe('');
  expect(calls.some((c) => c.path.includes('/automation'))).toBe(false);
});

it('shows members the automations acting in the room without manage controls', async () => {
  const { command } = fake();
  render(<RoomAutomations conversationId="room-1" people={[]} command={command} />);
  expect(await screen.findByText('Standup notes')).toBeTruthy();
  expect(screen.getByText(/version 2/)).toBeTruthy();
  expect(screen.queryByText('Pause')).toBeNull();
  expect(screen.queryByText('New automation')).toBeNull();
  expect(screen.queryByText('Run history')).toBeNull();
});

it('lets managers pause, publish a new version with the expected version and read run history', async () => {
  const { calls, command } = fake({ canManage: true, canSeeRuns: true });
  render(<RoomAutomations conversationId="room-1" people={[]} command={command} />);
  fireEvent.click(await screen.findByText('Pause'));
  await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
  const patch = calls.find((c) => c.method === 'PATCH')!;
  expect(patch.path).toBe('/conversations/room-1/automation/workflows/wf-1');
  expect(patch.body).toEqual({ status: 'paused' });

  fireEvent.click(await screen.findByText('Publish a new version'));
  fireEvent.change(screen.getByLabelText('Action 1 message'), { target: { value: 'Thanks, team!' } });
  fireEvent.click(screen.getByText('Publish'));
  await waitFor(() => expect(calls.some((c) => c.path.endsWith('/versions') && c.method === 'POST')).toBe(true));
  const published = calls.find((c) => c.path.endsWith('/versions'))!;
  expect(published.body).toMatchObject({
    expectedVersion: 2,
    trigger: 'message.posted',
    triggerConfig: { keyword: 'standup' },
    actions: [{ type: 'message.post', body: 'Thanks, team!' }],
  });

  fireEvent.click(await screen.findByText('Run history'));
  expect(await screen.findByText(/Failed · The publisher or service account lost the access/)).toBeTruthy();
});

it('blocks an invalid draft before sending it', async () => {
  const { calls, command } = fake({ canManage: true });
  render(<RoomAutomations conversationId="room-1" people={[]} command={command} />);
  fireEvent.click(await screen.findByText('New automation'));
  fireEvent.change(screen.getByLabelText('Automation name'), { target: { value: 'Empty' } });
  fireEvent.click(screen.getByText('Publish'));
  expect(await screen.findByText('Write the message to post.')).toBeTruthy();
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
});
