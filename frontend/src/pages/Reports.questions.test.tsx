// @vitest-environment happy-dom
import { changeField, screen, within } from '../test/select';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReportsPage } from './GoalsReports';
import { WorkspaceChatLauncher } from '../components/ProjectChat';
import sample from '../data/sample.json';
import { reportQuestionCSV, type ReportQuestionTask } from '../data/reportQuestions';
import type { WorkspaceData } from '../types';

const state = vi.hoisted(() => ({ data: null as WorkspaceData | null, request: vi.fn() }));
vi.mock('../store', () => ({
  useWorkspace: () => ({
    mode: 'api',
    companyId: state.data?.company.id,
    session: { user: { id: state.data?.me.id } },
    data: state.data,
    notify: vi.fn(),
  }),
}));
vi.mock('../data/api', async (original) => ({
  ...(await original<typeof import('../data/api')>()),
  request: state.request,
}));

const capabilities = {
  enabled: true,
  intents: [
    { intent: 'task_list', modes: ['pending', 'overdue'], filters: ['departmentId', 'projectId'] },
    { intent: 'task_detail' },
    { intent: 'project_status' },
    { intent: 'period_report', filters: ['departmentId', 'projectId'] },
  ],
};

const task = {
  id: 'outside-local-slice',
  code: 'QA-53',
  title: 'Print quality documents',
  status: 'todo',
  priority: 'medium',
  owner: { id: 'u-fixture', name: 'Assigned owner', state: 'active' },
  due: { mode: 'all_day', date: '2026-12-11' },
  dueState: 'valid',
};

const result = {
  asOf: '2026-12-12T10:00:00Z',
  timezone: 'Asia/Kolkata',
  metricVersion: 1,
  intent: 'task_list',
  basis: 'live',
  filters: { mode: 'overdue', limit: 25 },
  metrics: { total: 1 },
  tasks: [task],
  sources: [{ kind: 'task', id: task.id }],
  coverage: {
    scope: 'page',
    unknownOwners: 0,
    inactiveOwners: 0,
    undatedTasks: 0,
    invalidDeadlines: 0,
  },
  pagination: { hasMore: false, nextCursor: null },
};

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = () => (
    <QueryClientProvider client={client}>
      <ReportsPage onTask={vi.fn()} />
    </QueryClientProvider>
  );
  const rendered = render(view());
  return () => rendered.rerender(view());
}

beforeEach(() => {
  state.data = structuredClone(sample.workspaces[0]) as WorkspaceData;
  state.data.tasks = [];
  state.data.readBasis = 'original-scope';
  state.request.mockReset();
});
afterEach(cleanup);

it('blocks an unrecognized department until the user confirms a scope', async () => {
  state.request.mockImplementation(async (path: string) =>
    path.endsWith('/capabilities') ? capabilities : { tasks: [] },
  );
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Ask about tasks' }));
  changeField(screen.getByLabelText('Type a question'), {
    target: { value: 'Which tasks are overdue in an unmatched department?' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
  expect(screen.getByRole('alert').textContent).toContain('Choose the department');
  expect((screen.getByRole('button', { name: 'Run report' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(
    state.request.mock.calls.filter(([path]) => path.endsWith('/reports/questions')),
  ).toHaveLength(0);
});

it('appends the next report question page without dropping the previous rows', async () => {
  state.request.mockImplementation(async (path: string, options?: { body?: { filters?: { cursor?: string } } }) => {
    if (path.endsWith('/capabilities')) return capabilities;
    if (path.endsWith('/reports/questions')) return options?.body?.filters?.cursor === 'page-two'
      ? { ...result, tasks: [{ ...task, id: 'two', code: 'QA-54', title: 'Review material receipts' }] }
      : { ...result, pagination: { hasMore: true, nextCursor: 'page-two' } };
    return { tasks: [] };
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Ask about tasks' }));
  fireEvent.click(screen.getByRole('button', { name: 'Run report' }));
  await screen.findByText(task.title);
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await screen.findByText('Review material receipts');
  expect(screen.getByText(task.title)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Next page' })).toBeNull();
});

it('exports only selected task fields with formula-like text escaped', () => {
  const row = {
    ...task,
    title: ' =unsafe',
    status: 'todo',
    dueState: 'valid',
    notes: 'private notes',
  } as ReportQuestionTask;
  const csv = reportQuestionCSV([row]);
  expect(csv).toContain(`"' =unsafe"`);
  expect(csv).not.toContain('private notes');
  expect(csv).not.toContain(task.id);
});

it('answers a typed question directly and loads a source outside the workspace task list', async () => {
  state.request.mockImplementation(
    async (path: string, options?: { body?: { intent: string } }) => {
      if (path.endsWith('/capabilities')) return { ...capabilities, wordingRouting: true };
      if (path.endsWith('/reports/questions')) {
        if (options?.body?.intent === 'task_detail')
          return {
            ...result,
            intent: 'task_detail',
            detail: { blockerReason: 'Awaiting review', dependencies: [] },
          };
        return result;
      }
      return { tasks: [] };
    },
  );
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Ask about tasks' }));
  changeField(screen.getByLabelText('Type a question'), {
    target: { value: 'Which tasks are overdue?' },
  });
  fireEvent.keyDown(screen.getByLabelText('Type a question'), { key: 'Enter' });
  expect((screen.getByLabelText('Report') as HTMLSelectElement).value).toBe('overdue');
  expect(state.request.mock.calls.some(([path]) => path.endsWith('/route'))).toBe(false);
  expect(await screen.findByText('Assigned owner')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: task.code }));
  const source = await screen.findByRole('dialog', {
    name: 'Task source',
    description: 'Read-only task details.',
  });
  expect(
    await within(source).findByRole('heading', { name: `${task.code} · ${task.title}` }),
  ).toBeTruthy();
  expect(within(source).getByText('Awaiting review')).toBeTruthy();
  expect(within(source).getByText('No visible prerequisites.')).toBeTruthy();
  const bodies = state.request.mock.calls
    .filter(([path]) => path.endsWith('/reports/questions'))
    .map(([, request]) => request.body);
  expect(bodies).toEqual([
    { intent: 'task_list', filters: { mode: 'overdue' } },
    { intent: 'task_detail', filters: { taskId: task.id } },
  ]);
});

it('keeps a locally matched question from widening an unsupported department scope', async () => {
  state.request.mockImplementation(async (path: string) =>
    path.endsWith('/capabilities')
      ? {
          enabled: true,
          wordingRouting: true,
          intents: [{ intent: 'task_list', modes: ['overdue'], filters: ['projectId'] }],
        }
      : { tasks: [] },
  );
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Ask about tasks' }));
  changeField(screen.getByLabelText('Type a question'), {
    target: { value: `Which tasks are overdue in ${state.data!.departments[0].name}?` },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
  expect(screen.getByRole('alert').textContent).toContain('supports department filters');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Run report' }).disabled).toBe(true);
  expect(state.request.mock.calls.some(([path]) => path.endsWith('/route'))).toBe(false);
});

it('answers routed wording directly and clears filters from the previous report', async () => {
  state.request.mockImplementation(async (path: string) => {
    if (path.endsWith('/capabilities')) return { ...capabilities, wordingRouting: true };
    if (path.endsWith('/route')) return { selection: 'overdue' };
    if (path.endsWith('/reports/questions')) return result;
    return { tasks: [] };
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Ask about tasks' }));
  const department = screen.getByLabelText<HTMLSelectElement>('Department');
  const project = screen.getByLabelText<HTMLSelectElement>('Project');
  changeField(department, { target: { value: state.data!.departments[0].id } });
  changeField(project, { target: { value: state.data!.projects[0].id } });
  const question = 'What work is late?';
  changeField(screen.getByLabelText('Type a question'), { target: { value: question } });
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }));

  const report = screen.getByLabelText<HTMLSelectElement>('Report');
  await waitFor(() => expect(report.value).toBe('overdue'));
  expect(department.value).toBe('');
  expect(project.value).toBe('');
  expect(state.request).toHaveBeenCalledWith(
    expect.stringMatching(/\/reports\/questions\/route$/),
    { method: 'POST', body: { question }, signal: expect.any(AbortSignal) },
  );
  expect(await screen.findByText(task.title)).toBeTruthy();
  expect(state.request).toHaveBeenCalledWith(expect.stringMatching(/\/reports\/questions$/), {
    method: 'POST',
    body: { intent: 'task_list', filters: { mode: 'overdue' } },
    signal: expect.any(AbortSignal),
  });
});

it('answers a department question using the named department', async () => {
  state.request.mockImplementation(async (path: string) =>
    path.endsWith('/capabilities') ? capabilities : result,
  );
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Ask about tasks' }));
  const department = state.data!.departments[0];
  changeField(screen.getByLabelText('Type a question'), {
    target: { value: `Which tasks are overdue in ${department.name}?` },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
  expect(await screen.findByText(task.title)).toBeTruthy();
  expect(state.request).toHaveBeenCalledWith(expect.stringMatching(/\/reports\/questions$/), {
    method: 'POST',
    body: { intent: 'task_list', filters: { mode: 'overdue', departmentId: department.id } },
    signal: expect.any(AbortSignal),
  });
});

it('shows the deadlines report directly for a deadline question', async () => {
  state.request.mockImplementation(async (path: string) => {
    if (path.endsWith('/capabilities'))
      return {
        enabled: true,
        wordingRouting: true,
        intents: [{ intent: 'task_list', modes: ['pending', 'deadlines'] }],
      };
    if (path.endsWith('/route')) return { selection: 'deadlines' };
    return { ...result, filters: { mode: 'deadlines' } };
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Ask about tasks' }));
  changeField(screen.getByLabelText('Type a question'), {
    target: { value: 'give me all deadline' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
  expect(await screen.findByRole('heading', { name: 'All task deadlines' })).toBeTruthy();
  expect(screen.getByText('2026-12-11')).toBeTruthy();
  expect(state.request).toHaveBeenCalledWith(expect.stringMatching(/\/reports\/questions$/), {
    method: 'POST',
    body: { intent: 'task_list', filters: { mode: 'deadlines' } },
    signal: expect.any(AbortSignal),
  });
});

it('keeps project chat follow-ups and task sources tied to the selected project', async () => {
  state.request.mockImplementation(async (path: string) => {
    if (path.endsWith('/capabilities')) return { ...capabilities, projectChat: true };
    if (path.endsWith('/chat'))
      return {
        state: 'answered',
        answer: 'This project has one overdue task.',
        context: 'signed-context',
        sources: [{ taskId: task.id, label: task.code, detail: 'Owner: Assigned owner' }],
      };
    if (path.endsWith('/reports/questions'))
      return {
        ...result,
        intent: 'task_detail',
        detail: { blockerReason: 'Supplier confirmation', dependencies: [] },
      };
    return { tasks: [] };
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Project chat' }));
  const [first, second] = state.data!.projects;
  changeField(screen.getByLabelText('Project'), { target: { value: first.id } });
  fireEvent.click(screen.getByRole('button', { name: 'What is overdue?' }));
  expect(await screen.findByText('This project has one overdue task.')).toBeTruthy();
  const chat = screen.getByLabelText('Ask about this project');
  changeField(chat, { target: { value: 'Who owns those?' } });
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
  await waitFor(() =>
    expect(screen.getAllByText('This project has one overdue task.')).toHaveLength(2),
  );
  expect(state.request).toHaveBeenLastCalledWith(
    expect.stringContaining(`/projects/${first.id}/chat`),
    {
      method: 'POST',
      body: { question: 'Who owns those?', context: 'signed-context' },
      signal: expect.any(AbortSignal),
    },
  );
  fireEvent.click(screen.getAllByRole('button', { name: task.code })[0]);
  expect(await screen.findByText('Supplier confirmation', { exact: false })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
  changeField(screen.getByLabelText('Project'), { target: { value: second.id } });
  expect(screen.queryByText('This project has one overdue task.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'What is overdue?' }));
  expect(state.request).toHaveBeenLastCalledWith(
    expect.stringContaining(`/projects/${second.id}/chat`),
    { method: 'POST', body: { question: 'What is overdue?' }, signal: expect.any(AbortSignal) },
  );
});

it('stops a pending chat request and restores the question for retry', async () => {
  let finish!: (value: { state: string; answer: string }) => void;
  const pending = new Promise<{ state: string; answer: string }>((resolve) => {
    finish = resolve;
  });
  state.request.mockImplementation(async (path: string) => {
    if (path.endsWith('/capabilities')) return { ...capabilities, projectChat: true };
    if (path.endsWith('/chat')) return pending;
    return { tasks: [] };
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Project chat' }));
  changeField(screen.getByLabelText('Project'), { target: { value: state.data!.projects[0].id } });
  const question = screen.getByRole<HTMLTextAreaElement>('textbox', {
    name: 'Ask about this project',
  });
  changeField(question, { target: { value: 'Which tasks are pending?' } });
  fireEvent.keyDown(question, { key: 'Enter' });
  const [, { signal }] = state.request.mock.calls.find(([path]) => path.endsWith('/chat'))!;
  expect(screen.getByText('Checking records…')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  expect(signal.aborted).toBe(true);
  expect(question.value).toBe('Which tasks are pending?');
  expect(screen.getByText('Response stopped.')).toBeTruthy();
  await act(async () => finish({ state: 'answered', answer: 'Stale response' }));
  expect(screen.queryByText('Stale response')).toBeNull();
});

it('finds a person by surname and sends the selected directory entry with the question', async () => {
  state.request.mockImplementation(async (path: string) =>
    path.endsWith('/capabilities')
      ? { ...capabilities, workspaceChat: true }
      : { state: 'answered', answer: 'Selected owner response' },
  );
  const data = state.data!;
  data.people = [
    { ...data.me, id: 'first', name: 'Ananya Nair', title: 'Engineering' },
    { ...data.me, id: 'second', name: 'Ananya Nair', title: 'Operations' },
    { ...data.me, id: 'other', name: 'Priya Menon' },
  ];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <WorkspaceChatLauncher data={data} scope="test" onDestination={vi.fn()} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'AI Chat' }));
  const composer = await screen.findByRole<HTMLTextAreaElement>('textbox', {
    name: 'Ask about Workspace',
  });
  changeField(composer, { target: { value: 'What is @nai' } });
  const options = within(screen.getByRole('listbox', { name: 'People suggestions' }));
  expect(options.getAllByRole('option')).toHaveLength(2);
  fireEvent.keyDown(composer, { key: 'ArrowDown' });
  expect(options.getByRole('option', { selected: true }).textContent).toContain('Operations');
  fireEvent.keyDown(composer, { key: 'Enter' });
  expect(composer.value).toBe('What is @Ananya Nair ');
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(state.request.mock.calls.some(([path]) => path.endsWith('/chat'))).toBe(false);
  changeField(composer, { target: { value: composer.value + 'task are on going' } });
  fireEvent.keyDown(composer, { key: 'Enter' });
  expect(state.request).toHaveBeenLastCalledWith(
    expect.stringMatching(/\/chat$/),
    expect.objectContaining({
      body: { question: 'What is @Ananya Nair task are on going', personId: 'second' },
    }),
  );
  await screen.findByText('Selected owner response');
});

it('starts a fresh Workspace chat after close and aborts the previous request', async () => {
  let finish!: (reply: { state: string; answer: string }) => void;
  const suspended = new Promise<{ state: string; answer: string }>((resolve) => {
    finish = resolve;
  });
  state.request.mockImplementation(async (path: string, options) => {
    if (path.endsWith('/capabilities')) return { ...capabilities, workspaceChat: true };
    if (options.body.question === 'Follow-up question') return suspended;
    return { state: 'answered', answer: 'Fixture response', context: 'prior-context' };
  });
  const data = state.data!;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <WorkspaceChatLauncher data={data} scope="test" onDestination={vi.fn()} />
    </QueryClientProvider>,
  );
  const launch = screen.getByRole('button', { name: 'AI Chat' });
  fireEvent.click(launch);
  await screen.findByRole('textbox', { name: 'Ask about Workspace' });
  const dialog = within(await screen.findByRole('dialog', { name: 'Workspace chat' }));
  changeField(dialog.getByRole('combobox', { name: 'Scope' }), {
    target: { value: data.projects[0].id },
  });
  const scoped = within(await screen.findByRole('dialog', { name: 'Workspace chat' }));
  const projectComposer = scoped.getByRole('textbox', { name: 'Ask about this project' });
  changeField(projectComposer, { target: { value: 'First question' } });
  fireEvent.keyDown(projectComposer, { key: 'Enter' });
  await scoped.findByText('Fixture response');
  changeField(projectComposer, { target: { value: 'Follow-up question' } });
  fireEvent.keyDown(projectComposer, { key: 'Enter' });
  changeField(projectComposer, { target: { value: 'Unsent draft' } });
  const requests = () => state.request.mock.calls.filter(([path]) => path.endsWith('/chat'));
  const followUp = requests().at(-1)![1];
  expect(followUp.body.context).toBe('prior-context');

  fireEvent.click(scoped.getByRole('button', { name: 'Close dialog' }));
  expect(followUp.signal.aborted).toBe(true);
  fireEvent.click(launch);
  const reopened = within(await screen.findByRole('dialog', { name: 'Workspace chat' }));
  expect((await reopened.findByRole<HTMLTextAreaElement>('textbox')).value).toBe('');
  expect(reopened.getByRole<HTMLSelectElement>('combobox', { name: 'Scope' }).value).toBe('');
  expect(reopened.queryByText('First question', { exact: false })).toBeNull();
  await act(async () => finish({ state: 'answered', answer: 'Late reply' }));
  expect(reopened.queryByText('Late reply')).toBeNull();

  const newComposer = reopened.getByRole('textbox');
  changeField(newComposer, { target: { value: 'Fresh question' } });
  fireEvent.keyDown(newComposer, { key: 'Enter' });
  expect(requests().at(-1)![1].body).toEqual({ question: 'Fresh question' });
  await reopened.findByText('Fixture response');
});

it.each([
  { wordingRouting: undefined, proposal: {}, routed: false },
  { wordingRouting: true, proposal: {}, routed: true },
  { wordingRouting: true, proposal: { selection: 'today' }, routed: true },
  { wordingRouting: true, proposal: { selection: 'historical' }, routed: true },
])('asks for clarification without falling back to the previous report (%#)', async (scenario) => {
  state.request.mockImplementation(async (path: string) => {
    if (path.endsWith('/capabilities'))
      return { ...capabilities, wordingRouting: scenario.wordingRouting };
    if (path.endsWith('/route')) return scenario.proposal;
    return { tasks: [] };
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Ask about tasks' }));
  changeField(screen.getByLabelText('Type a question'), {
    target: { value: 'An unfamiliar report request' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
  expect((await screen.findByRole('alert')).textContent).toContain('clarify');
  const run = screen.getByRole<HTMLButtonElement>('button', { name: 'Run report' });
  expect(run.disabled).toBe(true);
  expect(state.request.mock.calls.some(([path]) => path.endsWith('/route'))).toBe(scenario.routed);
  expect(state.request.mock.calls.some(([path]) => path.endsWith('/reports/questions'))).toBe(
    false,
  );
});

it.each(['wording', 'access scope'] as const)(
  'aborts and discards an in-flight proposal when the %s changes',
  async (change) => {
    let complete!: (proposal: { selection: string }) => void;
    const response = new Promise<{ selection: string }>((resolve) => {
      complete = resolve;
    });
    state.request.mockImplementation(async (path: string) => {
      if (path.endsWith('/capabilities')) return { ...capabilities, wordingRouting: true };
      if (path.endsWith('/route')) return response;
      return { tasks: [] };
    });
    const rerender = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Ask about tasks' }));
    const wording = screen.getByLabelText<HTMLInputElement>('Type a question');
    changeField(wording, { target: { value: 'What work is late?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    const [, { signal }] = state.request.mock.calls.find(([path]) => path.endsWith('/route'))!;
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Run report' }).disabled).toBe(
      true,
    );

    if (change === 'wording') {
      changeField(wording, { target: { value: 'A different question' } });
    } else {
      state.data = { ...state.data!, readBasis: 'new-scope' };
      rerender();
    }
    expect(signal.aborted).toBe(true);
    await act(async () => complete({ selection: 'overdue' }));
    expect((await screen.findByLabelText<HTMLSelectElement>('Report')).value).toBe('pending');
    if (change === 'wording')
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Run report' }).disabled).toBe(
        true,
      );
    expect(state.request.mock.calls.some(([path]) => path.endsWith('/reports/questions'))).toBe(
      false,
    );
  },
);

it('drops previous results when the authorized scope changes', async () => {
  state.request.mockImplementation(async (path: string) => {
    if (path.endsWith('/capabilities')) return capabilities;
    if (path.endsWith('/reports/questions')) return result;
    return { tasks: [] };
  });
  const rerender = mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Ask about tasks' }));
  fireEvent.click(screen.getByRole('button', { name: 'Run report' }));
  expect(await screen.findByText(task.title)).toBeTruthy();
  state.data = { ...state.data!, readBasis: 'new-scope' };
  rerender();
  await waitFor(() => expect(screen.queryByText(task.title)).toBeNull());
});

it('keeps the question panel out of Reports when the feature is disabled', async () => {
  state.request.mockImplementation(async (path: string) =>
    path.endsWith('/capabilities') ? { enabled: false, intents: [] } : { tasks: [] },
  );
  mount();
  await waitFor(() =>
    expect(state.request).toHaveBeenCalledWith(
      expect.stringMatching(/questions\/capabilities$/),
      expect.anything(),
    ),
  );
  expect(screen.queryByRole('button', { name: 'Ask about tasks' })).toBeNull();
});
