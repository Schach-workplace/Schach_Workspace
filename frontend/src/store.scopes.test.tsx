// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import sample from './data/sample.json';
import { WorkspaceProvider, useWorkspace } from './store';
import type { WorkspaceData } from './types';
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});
it('reauthorizes a recently opened company and its lists on a round-trip switch', async () => {
  const makeCompany = (id: string, name: string) => {
    const data = structuredClone(sample.workspaces[0]) as WorkspaceData;
    data.company = { ...data.company, id, name };
    data.me.id = 'company-switch-actor';
    data.readBasis = id;
    return data;
  };
  const schach = makeCompany('switch-schach', 'Schach test workspace');
  const karo = makeCompany('switch-karo', 'Karo test workspace');
  let returning = false;
  let finishBootstrap!: () => void;
  let finishFinance!: () => void;
  const bootstrap = new Promise<void>((resolve) => {
    finishBootstrap = resolve;
  });
  const finance = new Promise<void>((resolve) => {
    finishFinance = resolve;
  });
  const fetchScope = vi.fn(async (input: string) => {
    const path = String(input);
    const data = path.includes('/' + schach.company.id + '/') ? schach : karo;
    if (returning && data === schach) {
      if (path.endsWith('/bootstrap')) await bootstrap;
      if (path.endsWith('/finance/events')) await finance;
    }
    const value = path.endsWith('/auth/session')
      ? {
          user: { id: schach.me.id, name: schach.me.name, email: schach.me.email },
          companies: [schach.company, karo.company],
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
  function Probe() {
    const w = useWorkspace();
    return (
      <>
        <button onClick={() => void w.switchCompany(schach.company.id)}>Select Schach</button>
        <button onClick={() => void w.switchCompany(karo.company.id)}>Select Karo</button>
        <p>{w.data?.company.name ?? (w.loading ? 'Loading company' : 'Company unavailable')}</p>
        <p>{w.data?.tasks[0]?.title}</p>
      </>
    );
  }
  render(
    <WorkspaceProvider>
      <Probe />
    </WorkspaceProvider>,
  );
  await screen.findByText(schach.company.name);
  fireEvent.click(screen.getByText('Select Karo'));
  await screen.findByText(karo.company.name);

  returning = true;
  schach.tasks[0].title = 'Fresh Schach task after switching back';
  fetchScope.mockClear();
  fireEvent.click(screen.getByText('Select Schach'));
  expect(screen.getByText('Loading company')).toBeTruthy();
  expect(screen.queryByText(karo.company.name)).toBeNull();
  expect(screen.queryByText(schach.company.name)).toBeNull();
  await waitFor(() =>
    expect(fetchScope).toHaveBeenCalledWith(
      '/api/companies/switch-schach/bootstrap',
      expect.anything(),
    ),
  );
  await act(async () => finishBootstrap());
  await waitFor(() =>
    expect(fetchScope).toHaveBeenCalledWith(
      '/api/companies/switch-schach/finance/events',
      expect.anything(),
    ),
  );
  expect(screen.getByText('Loading company')).toBeTruthy();
  expect(screen.queryByText(schach.company.name)).toBeNull();
  await act(async () => finishFinance());
  await screen.findByText('Fresh Schach task after switching back');
  expect(screen.getByText(schach.company.name)).toBeTruthy();
});

it('withholds a cached manager list after the membership graph read basis changes', async () => {
  const data = structuredClone(sample.workspaces[0]) as WorkspaceData;
  data.me.role = 'manager';
  data.tasks = [{ ...data.tasks[0], title: 'Previously authorized subordinate task' }];
  let basis = 'one';
  let pause = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const path = String(input);
      let value: unknown;
      if (path.endsWith('/auth/session'))
        value = {
          user: { id: data.me.id, name: data.me.name, email: data.me.email },
          companies: [data.company],
        };
      else if (path.endsWith('/bootstrap'))
        value = { ...data, tasks: [], expenses: [], financeEvents: [], readBasis: basis };
      else if (path.includes('/tasks?')) {
        if (pause) return new Promise<Response>(() => {});
        value = { tasks: data.tasks, cursor: '', hasMore: false };
      } else if (path.includes('/expenses?')) value = { expenses: [], cursor: '', hasMore: false };
      else value = { financeEvents: [] };
      return new Response(JSON.stringify(value), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
  function Probe() {
    const w = useWorkspace();
    return (
      <>
        <button onClick={() => void w.refresh()}>Refresh scope</button>
        {w.data?.tasks.map((t) => (
          <p key={t.id}>{t.title}</p>
        ))}
      </>
    );
  }
  render(
    <WorkspaceProvider>
      <Probe />
    </WorkspaceProvider>,
  );
  await screen.findByText('Previously authorized subordinate task');
  basis = 'two';
  pause = true;
  fireEvent.click(screen.getByText('Refresh scope'));
  await waitFor(() =>
    expect(screen.queryByText('Previously authorized subordinate task')).toBeNull(),
  );
});

it('preserves only a frozen canonical unknown request through a graph-only refresh', async () => {
  const { beginAttempt, readAttempt, clearAllBusinessAttempts } =
    await import('../../shared/business/attempts');
  clearAllBusinessAttempts();
  const data = structuredClone(sample.workspaces[0]) as WorkspaceData;
  data.company.id = 'graph-test-company';
  data.me.id = 'graph-test-actor';
  data.me.memberAccessEpoch = 7;
  let basis = 'graph-a';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const path = String(input);
      const value = path.endsWith('/auth/session')
        ? {
            user: { id: data.me.id, name: data.me.name, email: data.me.email },
            companies: [data.company],
          }
        : path.endsWith('/bootstrap')
          ? { ...data, readBasis: basis, tasks: [], expenses: [], financeEvents: [] }
          : path.includes('/tasks?')
            ? { tasks: [], cursor: '', hasMore: false }
            : path.includes('/expenses?')
              ? { expenses: [], cursor: '', hasMore: false }
              : { financeEvents: [] };
      return new Response(JSON.stringify(value), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
  function Probe() {
    const w = useWorkspace();
    return (
      <>
        <button onClick={() => void w.refresh()}>Refresh graph</button>
        <p>{w.data?.readBasis}</p>
      </>
    );
  }
  render(
    <WorkspaceProvider>
      <Probe />
    </WorkspaceProvider>,
  );
  await screen.findByText('graph-a');
  const scope = {
    serverOrigin: window.location.origin + ':api',
    companyId: data.company.id,
    userId: data.me.id,
    formId: 'unknown-graph',
  };
  const original = beginAttempt(
    scope,
    { previewId: 'p', expectedPreviewVersion: 1, password: 'fictional-only' },
    'frozen',
    { path: '/people/onboarding/apply', method: 'POST', canonical: true },
    data.me,
  );
  basis = 'graph-b';
  fireEvent.click(screen.getByText('Refresh graph'));
  await screen.findByText('graph-b');
  expect(readAttempt(scope)).toBe(original);
  data.me.memberAccessEpoch = 8;
  basis = 'graph-c';
  fireEvent.click(screen.getByText('Refresh graph'));
  await screen.findByText('graph-c');
  expect(readAttempt(scope)).toBeUndefined();
  clearAllBusinessAttempts();
});

it('finishes unauthenticated startup after the initial session401', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: { code: 'unauthenticated', message: 'Sign in required.' } }),
          { status: 401 },
        ),
    ),
  );
  function Probe() {
    const w = useWorkspace();
    return <p>{w.loading ? 'Checking session' : w.session ? 'Signed in' : 'Ready to sign in'}</p>;
  }
  render(
    <WorkspaceProvider>
      <Probe />
    </WorkspaceProvider>,
  );
  await screen.findByText('Ready to sign in');
});

it.each([
  ['GET', '/intelligence/jobs/raw', 403, 'expired', true],
  ['GET', '/intelligence/jobs/raw', 403, 'source_unavailable', false],
  ['GET', '/intelligence/jobs/raw', 401, 'expired', false],
  ['POST', '/intelligence/jobs/raw/publication-access', 403, 'expired', false],
  ['POST', '/intelligence/jobs/raw/cancel', 403, 'expired', false],
  ['GET', '/tasks/raw', 403, 'expired', false],
] as const)(
  'real workspace transport raw expiry classification %s %s %s %s',
  async (method, path, status, code, preserve) => {
    const { request } = await import('./data/api');
    const { beginAttempt, readAttempt, clearAllBusinessAttempts } =
      await import('../../shared/business/attempts');
    const { writeDraft, readDraft, clearAllDrafts } = await import('./communication/drafts');
    clearAllBusinessAttempts();
    clearAllDrafts();
    const data = structuredClone(sample.workspaces[0]) as WorkspaceData;
    data.company.id = 'expiry-company-' + crypto.randomUUID();
    data.me.id = 'expiry-actor';
    data.me.memberAccessEpoch = 1;
    const actor = {
      user: { id: data.me.id, name: data.me.name, email: data.me.email },
      companies: [data.company],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = String(input);
        if (url.endsWith(path))
          return new Response(JSON.stringify({ error: { code, message: 'Raw unavailable' } }), {
            status,
          });
        const value = url.endsWith('/auth/session')
          ? actor
          : url.endsWith('/bootstrap')
            ? { ...data, readBasis: 'stable', tasks: [], expenses: [], financeEvents: [] }
            : url.includes('/tasks?')
              ? { tasks: [], cursor: '' }
              : url.includes('/expenses?')
                ? { expenses: [], cursor: '' }
                : { financeEvents: [] };
        return new Response(JSON.stringify(value), { status: 200 });
      }),
    );
    function Probe() {
      const w = useWorkspace();
      return <p>{w.data?.readBasis}</p>;
    }
    render(
      <WorkspaceProvider>
        <Probe />
      </WorkspaceProvider>,
    );
    await screen.findByText('stable');
    const scope = {
      serverOrigin: window.location.origin + ':api',
      companyId: data.company.id,
      userId: data.me.id,
      formId: '$intelligence-review:raw:0',
    };
    const original = beginAttempt(
      scope,
      { title: 'Human authored', intelligenceBasis: { jobId: 'raw' } },
      'original-key',
      {
        path: '/tasks',
        method: 'POST',
        canonical: true,
        sources: ['/intelligence/jobs/raw/publication-access'],
      },
      data.me,
    );
    const draft = {
      serverOrigin: scope.serverOrigin,
      companyId: scope.companyId,
      userId: scope.userId,
      conversationId: scope.formId,
      threadRootId: 'input:authored',
    };
    writeDraft(draft, { body: 'Human authored' });
    await expect(request('/companies/' + data.company.id + path, { method })).rejects.toMatchObject(
      { status, code },
    );
    expect(readAttempt(scope)).toBe(preserve ? original : undefined);
    expect(readDraft(draft).body).toBe(preserve ? 'Human authored' : '');
    clearAllBusinessAttempts();
    clearAllDrafts();
  },
);
