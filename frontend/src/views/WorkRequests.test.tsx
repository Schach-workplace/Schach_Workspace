// @vitest-environment happy-dom
import { changeField, screen } from '../test/select';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import WorkRequestsPage, { pipelineWeeks, ScheduleForm, type WorkRequest } from './WorkRequests';

const env = vi.hoisted(() => ({ request: vi.fn(), notify: vi.fn(), refresh: vi.fn() }));
vi.mock('../data/api', () => ({ request: env.request }));
vi.mock('../store', () => ({
  useWorkspace: () => ({
    mode: 'api',
    notify: env.notify,
    refresh: env.refresh,
    data: {
      company: { id: 'c1' },
      me: { role: 'member', departmentId: 'ops' },
      departments: [
        { id: 'ops', name: 'Operations' },
        { id: 'tech', name: 'Tech' },
      ],
    },
  }),
}));
afterEach(() => {
  cleanup();
  env.request.mockReset();
});

const base: WorkRequest = {
  id: 'w1',
  requestedBy: 'u1',
  requestedByName: 'Planner',
  fromDepartmentId: 'ops',
  fromDepartmentName: 'Operations',
  departmentId: 'tech',
  departmentName: 'Tech',
  title: 'Fix the export',
  details: '',
  neededBy: '2099-01-10',
  state: 'open',
  version: 1,
  assigneeId: '',
  assigneeName: '',
  taskId: '',
  taskStatus: '',
  committedStart: '',
  committedDue: '',
  commitNote: '',
  declineReason: '',
  createdAt: '',
  canTriage: true,
  laterThanNeeded: false,
};
const people = [
  {
    id: 'e1',
    name: 'Engineer',
    openTasks: 3,
    remainingHours: 80,
    capacityHours: 40,
    nextDue: '',
    lastDue: '2099-01-20',
    overdue: 1,
  },
];

it('converts open hours to weeks of capacity', () => {
  expect(pipelineWeeks(people[0])).toBe(2);
  expect(pipelineWeeks({ ...people[0], capacityHours: 0 })).toBe(0);
});

it('waits for receiving teams before showing the empty state and excludes the current department', async () => {
  let resolveTeams!: (listing: { departments: { id: string; name: string }[] }) => void;
  env.request.mockReturnValue(
    new Promise((resolve) => {
      resolveTeams = resolve;
    }),
  );
  render(<WorkRequestsPage onTask={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Request work' }));

  expect(screen.getByRole('status').textContent).toBe('Loading receiving teams…');
  expect(screen.queryByText('No other department available')).toBeNull();
  resolveTeams({ departments: [{ id: 'ops', name: 'Operations' }] });

  expect(
    await screen.findByRole('heading', { name: 'No other department available' }),
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Send request' })).toBeNull();
});

it('offers a retry after a failed team lookup and opens the form when the retry succeeds', async () => {
  env.request
    .mockRejectedValueOnce(new Error('Unable to load requests.'))
    .mockResolvedValueOnce({ departments: [{ id: 'tech', name: 'Tech' }] });
  render(<WorkRequestsPage onTask={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Request work' }));

  expect((await screen.findByRole('alert')).textContent).toBe('Couldn’t load receiving teams.');
  expect(screen.queryByText('No other department available')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

  expect((await screen.findByLabelText<HTMLSelectElement>('Team that should do it')).value).toBe(
    'tech',
  );
  expect(screen.queryByRole('alert')).toBeNull();
});

it('prompts for a date when the optional needed-by field is empty and sends the selected date', async () => {
  env.request.mockResolvedValue({ departments: [{ id: 'tech', name: 'Tech' }] });
  render(<WorkRequestsPage onTask={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Request work' }));
  const date = await screen.findByLabelText<HTMLInputElement>(/Needed by \(optional\)/);
  expect(date.required).toBe(false);
  expect(screen.getByText('Choose a date')).toBeTruthy();

  changeField(date, { target: { value: '2099-01-10' } });
  expect(screen.queryByText('Choose a date')).toBeNull();
  changeField(screen.getByLabelText('What do you need?'), { target: { value: 'QA request' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await waitFor(() =>
    expect(env.request).toHaveBeenCalledWith(
      '/companies/c1/work-requests',
      expect.objectContaining({
        method: 'POST',
        body: expect.objectContaining({ neededBy: '2099-01-10' }),
      }),
    ),
  );
});

it('requires a reason when delivery is later than needed, then commits the timeline', async () => {
  env.request.mockResolvedValue({ ok: true });
  const done = vi.fn();
  render(<ScheduleForm item={base} pipeline={people} company="c1" onDone={done} />);
  expect(screen.getByText('1 overdue', { exact: false })).toBeTruthy();
  changeField(screen.getByLabelText('Delivery date'), { target: { value: '2099-02-01' } });
  const commit = screen.getByRole('button', { name: 'Commit timeline' }) as HTMLButtonElement;
  expect(commit.disabled).toBe(true);
  changeField(screen.getByLabelText(/Why is delivery later than needed/), {
    target: { value: 'Release freeze first.' },
  });
  expect(commit.disabled).toBe(false);
  fireEvent.click(commit);
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(env.request).toHaveBeenCalledWith(
    '/companies/c1/work-requests/w1/schedule',
    expect.objectContaining({
      method: 'POST',
      body: expect.objectContaining({
        expectedVersion: 1,
        assigneeId: 'e1',
        dueDate: '2099-02-01',
        reason: 'Release freeze first.',
      }),
    }),
  );
});

it('shows the requester the committed timeline and the lateness reason', async () => {
  env.request.mockResolvedValueOnce({
    incoming: [],
    pipelines: {},
    mine: [{ ...base, id: 'w0', title: 'First page request' }],
    nextCursor: 'next-page',
  }).mockResolvedValueOnce({
    incoming: [],
    pipelines: {},
    mine: [
      {
        ...base,
        canTriage: false,
        state: 'scheduled',
        assigneeName: 'Engineer',
        committedStart: '2099-01-05',
        committedDue: '2099-01-15',
        laterThanNeeded: true,
        commitNote: 'Release freeze first.',
        taskId: 't1',
        taskStatus: 'in_progress',
      },
    ],
  });
  const onTask = vi.fn();
  render(<WorkRequestsPage onTask={onTask} />);
  await screen.findByText('Scheduled');
  expect(screen.getByText('First page request')).toBeTruthy();
  expect(env.request).toHaveBeenLastCalledWith(
    '/companies/c1/work-requests?limit=100&cursor=next-page',
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(screen.getByText(/Release freeze first/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Open task/ }));
  expect(onTask).toHaveBeenCalledWith('t1');
});
