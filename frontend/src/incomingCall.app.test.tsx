// @vitest-environment happy-dom
// T008.01: the browser incoming-call prompt is mounted by the workspace shell,
// so it rings while the user is on a non-Connect route.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import fixture from './data/sample.json';
import type { WorkspaceData } from './types';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('rings over the Tasks view without opening Connect', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_DATA_MODE', 'api');
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/#tasks');
  const data = structuredClone(fixture.workspaces[0]) as WorkspaceData;
  const founder = fixture.sessions.find((session) => session.user.id === 'u-founder')!;
  const paths: string[] = [];
  let connectUnread = 3;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      paths.push(url);
      const reply = (body: unknown) =>
        new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
      if (url.endsWith('/auth/session')) return reply(founder);
      if (url.endsWith(`/companies/${data.company.id}/bootstrap`)) return reply(data);
      if (url.endsWith(`/companies/${data.company.id}/communication/notifications/summary`))
        return reply({ badge: connectUnread, mentions: 0, total: connectUnread });
      if (url.endsWith(`/companies/${data.company.id}/calls/incoming`))
        return reply({
          calls: [
            {
              id: 'call-1',
              conversationId: 'dm',
              kind: 'audio',
              state: 'active',
              version: 1,
              createdBy: 'u-other',
              createdAt: '2026-12-15T10:00:00Z',
              callerName: 'Alice Example',
            },
          ],
        });
      if (url.includes('/tasks?')) return reply({ tasks: data.tasks, cursor: '', hasMore: false });
      if (url.includes('/expenses?'))
        return reply({ expenses: data.expenses, cursor: '', hasMore: false });
      if (url.endsWith('/finance/events')) return reply({ financeEvents: [] });
      return reply({});
    }),
  );
  const { default: App } = await import('./App');
  const { WorkspaceProvider } = await import('./store');
  render(
    <WorkspaceProvider>
      <App />
    </WorkspaceProvider>,
  );
  // The full shell takes a while to transform on a cold run.
  const dialog = await screen.findByRole(
    'alertdialog',
    { name: 'Incoming voice call' },
    { timeout: 15000 },
  );
  expect(dialog.textContent).toContain('Alice Example');
  const sidebar = within(screen.getByRole('navigation', { name: 'Main navigation', hidden: true }));
  expect(await sidebar.findByRole('button', { name: 'Connect, 3 unread notifications', hidden: true })).toBeTruthy();
  connectUnread = 0;
  act(() => window.dispatchEvent(new Event('schach-notifications-changed')));
  await waitFor(() => expect(sidebar.queryByRole('button', { name: 'Connect, 3 unread notifications', hidden: true })).toBeNull());
  expect(paths.some((path) => /\/conversations\/[^/]+\/stream/.test(path))).toBe(false);
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Search tasks', hidden: true })).toBeTruthy(),
  );
}, 20000);
