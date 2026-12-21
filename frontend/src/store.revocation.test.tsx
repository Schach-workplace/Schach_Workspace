// @vitest-environment happy-dom
// T018.02: logout and a company switch tear down realtime and every scoped store.
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useQueryClient } from '@tanstack/react-query';
import sample from './data/sample.json';
import type { WorkspaceData } from './types';

const realtime = vi.hoisted(() => ({ resets: 0 }));
vi.mock('./communication/realtime', async (original) => ({
  ...(await original<typeof import('./communication/realtime')>()),
  resetRealtime: () => {
    realtime.resets++;
  },
}));

import { WorkspaceProvider, useWorkspace } from './store';
import { request } from './data/api';
import { readDraft, writeDraft } from './communication/drafts';
import {
  recallExportRetryKey,
  rememberExportRetryKey,
} from '../../shared/communication/exportSelection';
import { beginAttempt, readAttempt } from '../../shared/business/attempts';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('closes sockets and erases company A on a company switch and on logout', async () => {
  const makeCompany = (id: string, name: string, title: string) => {
    const data = structuredClone(sample.workspaces[0]) as WorkspaceData;
    data.company = { ...data.company, id, name };
    data.me.id = 'revocation-actor';
    data.readBasis = id;
    data.tasks[0].title = title;
    return data;
  };
  const a = makeCompany('revocation-company-a', 'Company A workspace', 'Quarterly zirconledger');
  const b = makeCompany('revocation-company-b', 'Company B workspace', 'Company B task');
  const fetchScope = vi.fn(async (input: string, init?: RequestInit) => {
    const path = String(input);
    if (path.endsWith('/auth/logout') && init?.method === 'POST')
      return new Response('{}', { status: 200 });
    const data = path.includes('/' + a.company.id + '/') ? a : b;
    const value = path.endsWith('/auth/session')
      ? {
          user: { id: a.me.id, name: a.me.name, email: a.me.email },
          companies: [a.company, b.company],
        }
      : path.endsWith('/bootstrap')
        ? { ...data, tasks: [], expenses: [], financeEvents: [] }
        : path.includes('/tasks?')
          ? { tasks: data.tasks.slice(0, 1), cursor: '', hasMore: false }
          : path.includes('/expenses?')
            ? { expenses: [], cursor: '', hasMore: false }
            : { financeEvents: [] };
    return new Response(JSON.stringify(value), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchScope);
  let cachedFor: (company: string) => number = () => 0;
  function Probe() {
    const w = useWorkspace();
    const client = useQueryClient();
    cachedFor = (company) =>
      client
        .getQueryCache()
        .getAll()
        .filter((query) => JSON.stringify(query.queryKey).includes(company)).length;
    return (
      <>
        <button onClick={() => void w.switchCompany(b.company.id)}>Select B</button>
        <button onClick={() => void w.logout()}>Sign out</button>
        <p>{w.data?.company.name ?? (w.session ? 'Loading company' : 'Signed out')}</p>
        <p>{w.data?.tasks[0]?.title}</p>
      </>
    );
  }
  render(
    <WorkspaceProvider>
      <Probe />
    </WorkspaceProvider>,
  );
  await screen.findByText('Quarterly zirconledger');
  expect(localStorage.getItem('schach.workspace.api.company')).toBe(a.company.id);

  const draftScope = {
    serverOrigin: 'https://one.test',
    companyId: a.company.id,
    userId: a.me.id,
    conversationId: 'room-a',
    threadRootId: '',
  };
  const attemptScope = { ...draftScope, formId: 'task:new' };
  writeDraft(draftScope, { body: 'Unsent company A text' });
  rememberExportRetryKey(a.company.id + ':room-a', { key: 'export-a', fingerprint: 'f' });
  beginAttempt(attemptScope, { title: 'Private plan' }, 'retry-a');
  expect(cachedFor(a.company.id)).toBeGreaterThan(0);
  const before = realtime.resets;

  fireEvent.click(screen.getByText('Select B'));
  await screen.findByText('Company B task');
  expect(realtime.resets).toBeGreaterThan(before);
  expect(readDraft(draftScope).body).toBe('');
  expect(recallExportRetryKey(a.company.id + ':room-a')).toBeNull();
  expect(readAttempt(attemptScope)).toBeUndefined();
  expect(cachedFor(a.company.id)).toBe(0);
  expect(screen.queryByText('Quarterly zirconledger')).toBeNull();
  expect(screen.queryByText('Company A workspace')).toBeNull();

  writeDraft({ ...draftScope, companyId: b.company.id }, { body: 'Unsent company B text' });
  const beforeLogout = realtime.resets;
  await act(async () => fireEvent.click(screen.getByText('Sign out')));
  await screen.findByText('Signed out');
  await waitFor(() => expect(realtime.resets).toBeGreaterThan(beforeLogout));
  expect(readDraft({ ...draftScope, companyId: b.company.id }).body).toBe('');
  expect(localStorage.getItem('schach.workspace.api.company')).toBeNull();
  expect(cachedFor(b.company.id)).toBe(0);
  expect(screen.queryByText('Company B task')).toBeNull();
});

it('clears export retry keys and drafts but keeps sockets when the access basis changes', async () => {
  const data = structuredClone(sample.workspaces[0]) as WorkspaceData;
  data.company = { ...data.company, id: 'basis-company', name: 'Basis company' };
  data.me.id = 'basis-actor';
  data.readBasis = 'graph-1';
  const fetchScope = vi.fn(async (input: string) => {
    const path = String(input);
    const value = path.endsWith('/auth/session')
      ? {
          user: { id: data.me.id, name: data.me.name, email: data.me.email },
          companies: [data.company],
        }
      : path.endsWith('/bootstrap')
        ? { ...data, tasks: [], expenses: [], financeEvents: [] }
        : path.includes('/tasks?')
          ? { tasks: data.tasks.slice(0, 1), cursor: '', hasMore: false }
          : path.includes('/expenses?')
            ? { expenses: [], cursor: '', hasMore: false }
            : { financeEvents: [] };
    return new Response(JSON.stringify(value), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchScope);
  let refresh: () => Promise<void> = async () => {};
  function Probe() {
    const w = useWorkspace();
    refresh = w.refresh;
    return <p>{w.data?.company.name ?? 'Loading company'}</p>;
  }
  render(
    <WorkspaceProvider>
      <Probe />
    </WorkspaceProvider>,
  );
  await screen.findByText('Basis company');
  const draftScope = {
    serverOrigin: 'https://one.test',
    companyId: data.company.id,
    userId: data.me.id,
    conversationId: 'room-basis',
    threadRootId: '',
  };
  writeDraft(draftScope, { body: 'Written under the old graph' });
  rememberExportRetryKey(data.company.id + ':room-basis', { key: 'export-basis', fingerprint: 'f' });
  const before = realtime.resets;
  data.readBasis = 'graph-2';
  await act(async () => refresh());
  await waitFor(() => expect(recallExportRetryKey(data.company.id + ':room-basis')).toBeNull());
  expect(readDraft(draftScope).body).toBe('');
  expect(realtime.resets).toBe(before);
});

it('quarantines workspace reads during an interrupted session check, recovers automatically, and still signs out a revoked session', async () => {
  const data = structuredClone(sample.workspaces[0]) as WorkspaceData;
  data.company = {
    ...data.company,
    id: 'deployment-recovery-company',
    name: 'Deployment recovery',
  };
  data.me.id = 'deployment-actor';
  data.readBasis = 'stable-deployment-basis';
  const actor = {
    user: { id: data.me.id, name: data.me.name, email: data.me.email },
    companies: [data.company],
  };
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const unauthorized = () =>
    reply({ error: { code: 'unauthenticated', message: 'Sign in again.' } }, 401);
  let mode: 'normal' | 'interrupted' | 'revoked' = 'normal';
  let finishCheck: ((response: Response) => void) | undefined;
  let sessionChecks = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const path = String(input);
      if (path.endsWith('/auth/session')) {
        sessionChecks++;
        if (mode === 'revoked') return unauthorized();
        if (mode === 'interrupted')
          return new Promise<Response>((resolve) => {
            finishCheck = resolve;
          });
        return reply(actor);
      }
      if (path.endsWith('/interrupted-request')) return unauthorized();
      if (path.endsWith('/bootstrap')) return reply(data);
      if (path.includes('/tasks?')) return reply({ tasks: data.tasks, cursor: '', hasMore: false });
      if (path.includes('/expenses?')) return reply({ expenses: [], cursor: '', hasMore: false });
      return reply({ financeEvents: [] });
    }),
  );
  function Probe() {
    const w = useWorkspace();
    return (
      <>
        <p>{w.session ? 'Signed in' : 'Signed out'}</p>
        <p>{w.data?.company.name ?? 'Workspace hidden'}</p>
      </>
    );
  }
  render(
    <WorkspaceProvider>
      <Probe />
    </WorkspaceProvider>,
  );
  await screen.findByText('Deployment recovery');
  const draft = {
    serverOrigin: 'https://one.test',
    companyId: data.company.id,
    userId: data.me.id,
    conversationId: 'deployment-room',
    threadRootId: '',
  };
  writeDraft(draft, { body: 'Unsent work before deployment' });
  const initialResets = realtime.resets;

  mode = 'interrupted';
  await act(async () => {
    await expect(
      request('/companies/' + data.company.id + '/interrupted-request'),
    ).rejects.toMatchObject({ status: 401 });
  });
  await waitFor(() => expect(finishCheck).toBeDefined());
  expect(screen.getByText('Signed in')).toBeTruthy();
  expect(screen.getByText('Workspace hidden')).toBeTruthy();
  expect(readDraft(draft).body).toBe('Unsent work before deployment');
  expect(realtime.resets).toBe(initialResets);

  // During the restart, the authoritative session check may also be unavailable.
  mode = 'normal';
  await act(async () =>
    finishCheck!(
      reply({ error: { code: 'session_unavailable', message: 'Server restarting.' } }, 503),
    ),
  );
  expect(screen.getByText('Signed in')).toBeTruthy();
  expect(screen.getByText('Workspace hidden')).toBeTruthy();
  await screen.findByText('Deployment recovery', {}, { timeout: 6500 });
  expect(sessionChecks).toBeGreaterThanOrEqual(3);
  expect(readDraft(draft).body).toBe('Unsent work before deployment');
  expect(realtime.resets).toBe(initialResets);

  mode = 'revoked';
  await act(async () => {
    await expect(
      request('/companies/' + data.company.id + '/interrupted-request'),
    ).rejects.toMatchObject({ status: 401 });
  });
  await screen.findByText('Signed out');
  expect(readDraft(draft).body).toBe('');
  expect(realtime.resets).toBeGreaterThan(initialResets);
}, 15000);
