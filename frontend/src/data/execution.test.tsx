// @vitest-environment happy-dom
import { useState } from 'react';
import { act, render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { it, expect, vi, afterEach, beforeEach } from 'vitest';
import { useExecutionRead, useExecutionMutation } from './execution';
const state = vi.hoisted(() => ({
  mutate: vi.fn(),
  company: 'c',
  authorizing: false,
  projectListed: true,
}));
vi.mock('../store', () => ({
  useWorkspace: () => ({
    mode: 'api',
    companyId: state.company,
    session: { user: { id: 'u' } },
    data: { readBasis: 'unchanged', projects: state.projectListed ? [{ id: 'p' }] : [] },
    authorizing: state.authorizing,
    mutate: state.mutate,
  }),
}));
import { clearAllBusinessAttempts } from '../../../shared/business/attempts';
import { ApiError } from './api';
import { useExecutionInput } from './executionInput';
import { clearAllDrafts } from '../communication/drafts';
beforeEach(() => {
  clearAllBusinessAttempts();
  clearAllDrafts();
  state.mutate.mockReset();
  state.company = 'c';
  state.authorizing = false;
  state.projectListed = true;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it('keeps an authorized project editor mounted during polling and foreground checks', async () => {
  let visible = true;
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() =>
    visible ? 'visible' : 'hidden',
  );
  const response = () => Response.json({ title: 'Authorized project' });
  const fetchProject = vi.fn().mockImplementation(async () => response());
  vi.stubGlobal('fetch', fetchProject);
  const client = new QueryClient();
  function ProjectEditor() {
    const project = useExecutionRead<{ title: string }>('/projects/p');
    return project.data ? (
      <input aria-label="Project title" defaultValue={project.data.title} />
    ) : (
      <p>Checking project</p>
    );
  }
  const renderProject = () => (
    <QueryClientProvider client={client}>
      <ProjectEditor />
    </QueryClientProvider>
  );
  const view = render(renderProject());
  const input = await screen.findByRole('textbox');
  input.focus();
  fireEvent.change(input, { target: { value: 'Unsaved edit' } });

  state.authorizing = true;
  view.rerender(renderProject());
  expect(screen.getByRole('textbox')).toBe(input);
  expect(document.activeElement).toBe(input);

  let complete!: (value: Response) => void;
  fetchProject.mockImplementationOnce(
    () => new Promise<Response>((resolve) => (complete = resolve)),
  );
  for (const foreground of [false, true]) {
    visible = foreground;
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(screen.getByRole('textbox')).toBe(input);
  }
  await waitFor(() => expect(fetchProject).toHaveBeenCalledTimes(2));
  expect((input as HTMLInputElement).value).toBe('Unsaved edit');
  await act(async () => complete(response()));

  state.authorizing = false;
  state.projectListed = false;
  fetchProject.mockImplementationOnce(
    () => new Promise<Response>((resolve) => (complete = resolve)),
  );
  view.rerender(renderProject());
  expect(screen.queryByRole('textbox')).toBeNull();
  await waitFor(() => expect(fetchProject).toHaveBeenCalledTimes(3));
  await act(async () =>
    complete(Response.json({ error: { message: 'Project unavailable' } }, { status: 404 })),
  );
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('keeps an authorized editor focused during a routine refresh and hides it on denial', async () => {
  const response = () => Response.json({ title: 'QA guidance' });
  const fetchGuidance = vi.fn().mockImplementation(async () => response());
  vi.stubGlobal('fetch', fetchGuidance);

  function Probe() {
    const guidance = useExecutionRead<{ title: string }>('/knowledge/g', true, undefined, {
      keepVisibleDuringRefresh: true,
    });
    return (
      <>
        <button onClick={() => void guidance.retry()}>Refresh guidance</button>
        {guidance.ready && <input aria-label="Title" defaultValue={guidance.data?.title} />}
        {guidance.denied && <p>Unavailable</p>}
      </>
    );
  }

  render(
    <QueryClientProvider client={new QueryClient()}>
      <Probe />
    </QueryClientProvider>,
  );
  const input = await screen.findByRole<HTMLInputElement>('textbox');
  input.focus();
  fireEvent.change(input, { target: { value: 'Unsaved guidance' } });

  let finish!: (value: Response) => void;
  fetchGuidance.mockImplementationOnce(() => new Promise<Response>((resolve) => (finish = resolve)));
  fireEvent.click(screen.getByText('Refresh guidance'));
  await waitFor(() => expect(fetchGuidance).toHaveBeenCalledTimes(2));
  expect(screen.getByRole('textbox')).toBe(input);
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe('Unsaved guidance');
  await act(async () => finish(response()));

  fetchGuidance.mockResolvedValueOnce(Response.json({ error: {} }, { status: 404 }));
  fireEvent.click(screen.getByText('Refresh guidance'));
  await screen.findByText('Unavailable');
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('hides fetched source during same-basis reauthorization and after audience revocation', async () => {
  let denied = false;
  let release!: () => void;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (denied) {
        await new Promise<void>((r) => (release = r));
        return new Response(
          JSON.stringify({ error: { message: 'Source unavailable', code: 'not_found' } }),
          { status: 404 },
        );
      }
      return new Response(JSON.stringify({ title: 'Previously authorized template' }), {
        status: 200,
      });
    }),
  );
  function Probe() {
    const q = useExecutionRead<{ title: string }>('/task-templates/source', true, undefined, {
      keepVisibleDuringRefresh: true,
    });
    return (
      <>
        {q.data && <p>{q.data.title}</p>}
        {q.error && <p>Unavailable</p>}
      </>
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Probe />
    </QueryClientProvider>,
  );
  await screen.findByText('Previously authorized template');
  denied = true;
  window.dispatchEvent(
    new CustomEvent('schach-work-event', {
      detail: { company: 'c', user: 'u', kind: 'policy_changed' },
    }),
  );
  await waitFor(() => expect(screen.queryByText('Previously authorized template')).toBeNull());
  release();
  await screen.findByText('Unavailable');
  expect(screen.queryByText('Previously authorized template')).toBeNull();
});

it.each([409, 422])(
  'requires deliberate warned reconciliation after HTTP%s and permits a corrected new action',
  async (status) => {
    state.mutate
      .mockRejectedValueOnce(new ApiError('Inspect and correct', status, 'rejected'))
      .mockResolvedValue({ id: 'saved' });
    function Probe() {
      const a = useExecutionMutation('recover');
      return (
        <>
          <button
            disabled={!!a.attempt}
            onClick={() =>
              void a
                .execute('/task-templates/t', { version: 1, name: 'Original' }, 'PATCH')
                .catch(() => {})
            }
          >
            Save original
          </button>
          {a.attempt && <p>Prior result may exist. Inspect before abandoning.</p>}
          {'abandon' in a && a.attempt && (
            <button onClick={() => (a as any).abandon()}>Abandon after inspection</button>
          )}
          <button
            disabled={!!a.attempt}
            onClick={() =>
              void a
                .execute('/task-templates/t', { version: 2, name: 'Corrected' }, 'PATCH')
                .catch(() => {})
            }
          >
            Save corrected
          </button>
        </>
      );
    }
    render(<Probe />);
    fireEvent.click(screen.getByText('Save original'));
    await screen.findByText(/Prior result may exist/);
    const first = state.mutate.mock.calls[0][1];
    expect(screen.getByText('Save corrected').hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByText('Abandon after inspection'));
    fireEvent.click(screen.getByText('Save corrected'));
    await waitFor(() => expect(state.mutate).toHaveBeenCalledTimes(2));
    expect(state.mutate.mock.calls[1][1]).toMatchObject({ version: 2, name: 'Corrected' });
    expect(state.mutate.mock.calls[1][1].retryKey).not.toBe(first.retryKey);
  },
);
it('rejects changed displayed intent or target instead of silently replaying a different frozen request', async () => {
  state.mutate.mockRejectedValue(Error('Lost acknowledgement'));
  function Probe() {
    const a = useExecutionMutation('identity');
    return (
      <>
        <button
          onClick={() =>
            void a
              .execute('/task-schedule/apply', { proposalId: 'old', expectedProposalVersion: 1 })
              .catch(() => {})
          }
        >
          Original
        </button>
        <button
          onClick={() =>
            void a
              .execute('/task-schedule/apply', { proposalId: 'new', expectedProposalVersion: 1 })
              .catch(() => {})
          }
        >
          Changed
        </button>
        <button
          onClick={() =>
            void a
              .execute('/different-target', { proposalId: 'old', expectedProposalVersion: 1 })
              .catch(() => {})
          }
        >
          Other target
        </button>
        <p>{a.error}</p>
      </>
    );
  }
  render(<Probe />);
  fireEvent.click(screen.getByText('Original'));
  await screen.findByText('Lost acknowledgement');
  fireEvent.click(screen.getByText('Changed'));
  await waitFor(() => expect(state.mutate).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByText('Other target'));
  await waitFor(() => expect(state.mutate).toHaveBeenCalledTimes(1));
});
it('merges and deduplicates later-page graph nodes, edges and paths', async () => {
  const pages = [
    {
      nodes: [{ id: 'a' }],
      edges: [{ from: 'a', to: 'b' }],
      paths: [['a', 'b']],
      nextCursor: 'next',
    },
    {
      nodes: [{ id: 'b' }],
      edges: [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
      ],
      paths: [
        ['a', 'b'],
        ['b', 'c'],
      ],
      nextCursor: '',
    },
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(pages.shift()), { status: 200 })),
  );
  const { executionRead } = await import('./execution');
  const graph = await executionRead<any>('api', 'c', 'u', '/tasks/a/impact');
  expect(graph.nodes).toHaveLength(2);
  expect(graph.edges).toEqual([
    { from: 'a', to: 'b' },
    { from: 'b', to: 'c' },
  ]);
  expect(graph.paths).toEqual([
    ['a', 'b'],
    ['b', 'c'],
  ]);
});
it('retires a known successful canonical result before a later refresh failure', async () => {
  state.mutate.mockImplementation(async (_p, _b, _m, committed) => {
    committed({ id: 'known' });
    throw Error('Later refresh unavailable');
  });
  function Probe() {
    const a = useExecutionMutation('known');
    const [result, setResult] = useState('');
    return (
      <>
        <button
          onClick={() =>
            void a
              .execute('/task-templates', { name: 'Known' })
              .then((r) => setResult(String(r.id)))
              .catch(() => setResult('failed'))
          }
        >
          Save
        </button>
        <p>{result}</p>
        <p>{a.attempt ? 'frozen' : 'retired'}</p>
      </>
    );
  }
  render(<Probe />);
  fireEvent.click(screen.getByText('Save'));
  await screen.findByText('known');
  expect(screen.getByText('retired')).toBeTruthy();
});
it('purges authored existing milestone RAM and its frozen decision when the parent project is denied', async () => {
  let denied = false;
  state.mutate.mockRejectedValue(Error('Lost response'));
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify(
            denied
              ? { error: { message: 'Project unavailable', code: 'not_found' } }
              : { project: { id: 'p' } },
          ),
          { status: denied ? 404 : 200 },
        ),
    ),
  );
  function Probe() {
    const q = useExecutionRead('/projects/p');
    const [, setSelected] = useExecutionInput('$project:p', 'selected', '');
    const [title, setTitle] = useExecutionInput('$milestone:m', 'title', '');
    const a = useExecutionMutation('milestone-transition:m', ['/projects/p']);
    return (
      <>
        <button
          onClick={() => {
            setSelected('m');
            setTitle('Authored milestone');
            void a
              .execute('/project-milestones/m/transition', {
                action: 'request_changes',
                version: 2,
              })
              .catch(() => {});
          }}
        >
          Submit
        </button>
        <p>{title || 'empty authored form'}</p>
        <p>{a.attempt ? 'frozen' : 'retired'}</p>
        <p>{q.denied ? 'denied' : 'authorized'}</p>
      </>
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Probe />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText('Submit'));
  await screen.findByText('frozen');
  denied = true;
  window.dispatchEvent(
    new CustomEvent('schach-work-event', { detail: { company: 'c', user: 'u' } }),
  );
  await screen.findByText('denied');
  await screen.findByText('retired');
  expect(screen.getByText('empty authored form')).toBeTruthy();
});
it('keeps a delayed known commit from invoking current-flow callbacks after a company switch', async () => {
  let release!: () => void;
  const committed = vi.fn();
  state.mutate.mockImplementation(async (_p, _b, _m, ack) => {
    await new Promise<void>((r) => (release = r));
    ack({ id: 'old-company-result' });
    return { id: 'old-company-result' };
  });
  function Probe() {
    const a = useExecutionMutation('delayed');
    const [result, setResult] = useState('');
    return (
      <>
        <button
          onClick={() =>
            void a
              .execute('/task-templates', { name: 'Original' }, 'POST', committed)
              .then(() => setResult('opened stale result'))
              .catch(() => setResult('Company changed'))
          }
        >
          Save delayed
        </button>
        <p>{result}</p>
      </>
    );
  }
  const v = render(<Probe />);
  fireEvent.click(screen.getByText('Save delayed'));
  state.company = 'other';
  v.rerender(<Probe />);
  release();
  await screen.findByText('Company changed');
  expect(committed).not.toHaveBeenCalled();
});

it('drops a late canonical ACK after a hard reset before callback or returned IDs', async () => {
  let resolve!: (value: { id: string }) => void;
  let acknowledge!: (value: { id: string }) => void;
  const saved = vi.fn(),
    returned = vi.fn();
  state.mutate.mockImplementation((_path, _body, _method, callback) => {
    acknowledge = callback;
    return new Promise((r) => {
      resolve = r;
    });
  });
  function Probe() {
    const action = useExecutionMutation('late-ack');
    return (
      <button
        onClick={() =>
          void action
            .execute(
              '/people/onboarding/apply',
              { previewId: 'p', expectedPreviewVersion: 1, password: 'fictional-only' },
              'POST',
              saved,
            )
            .then(returned)
            .catch(() => {})
        }
      >
        Submit
      </button>
    );
  }
  render(<Probe />);
  fireEvent.click(screen.getByText('Submit'));
  await waitFor(() => expect(state.mutate).toHaveBeenCalledTimes(1));
  clearAllBusinessAttempts();
  acknowledge({ id: 'must-not-disclose' });
  resolve({ id: 'must-not-disclose' });
  await new Promise((r) => setTimeout(r, 0));
  expect(saved).not.toHaveBeenCalled();
  expect(returned).not.toHaveBeenCalled();
});
it('drops a stale frozen attempt after a version conflict and asks readers to reload', async () => {
  state.mutate
    .mockRejectedValueOnce(
      new ApiError('This record changed since you opened it.', 409, 'version_conflict'),
    )
    .mockResolvedValue({ id: 'saved' });
  const stale = vi.fn();
  window.addEventListener('schach-execution-stale', stale);
  function Probe() {
    const a = useExecutionMutation('conflict');
    const [version, setVersion] = useState(1);
    return (
      <>
        <button
          disabled={!!a.attempt}
          onClick={() =>
            void a
              .execute('/task-templates/t', { version, name: 'Edit' }, 'PATCH')
              .catch(() => setVersion(2))
          }
        >
          Save
        </button>
        {a.error && <p role="alert">{a.error}</p>}
      </>
    );
  }
  render(<Probe />);
  fireEvent.click(screen.getByText('Save'));
  await screen.findByRole('alert');
  expect(stale).toHaveBeenCalledTimes(1);
  // The server rejected the stale version; nothing was committed, so the user
  // is not trapped behind "may already have succeeded" recovery.
  expect(screen.getByText('Save').hasAttribute('disabled')).toBe(false);
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(state.mutate).toHaveBeenCalledTimes(2));
  expect(state.mutate.mock.calls[1][1]).toMatchObject({ version: 2 });
  expect(state.mutate.mock.calls[1][1].retryKey).not.toBe(state.mutate.mock.calls[0][1].retryKey);
  window.removeEventListener('schach-execution-stale', stale);
});
