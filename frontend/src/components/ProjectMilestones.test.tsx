// @vitest-environment happy-dom
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { it, expect, vi, afterEach } from 'vitest';
import ProjectMilestones from './ProjectMilestones';
import sample from '../data/sample.json';
const state = vi.hoisted(() => ({ query: vi.fn(), execute: vi.fn() }));
vi.mock('../store', () => ({ useWorkspace: () => ({ data: sample.workspaces[0], mode: 'api' }) }));
vi.mock('../data/execution', () => ({
  useExecutionRead: (path: string) => state.query(path),
  useExecutionMutation: () => ({
    execute: state.execute,
    busy: false,
    error: '',
    attempt: undefined,
  }),
  executionRead: vi.fn(),
}));
afterEach(cleanup);
it('opens a draft whose review assertions have not been stored yet', async () => {
  const milestone = {
    id: 'draft-milestone',
    title: 'Draft release',
    version: 1,
    criteriaVersion: 1,
    state: 'draft',
    criteria: [{ id: 'c', text: 'Inspect delivery' }],
    submittedTasks: null,
    assertions: null,
    taskIds: ['task'],
    basisCurrent: true,
    canSubmit: true,
  };
  state.query.mockImplementation((path) => ({
    ready: true,
    data: path.includes('project-milestones') ? { milestone } : { milestones: [milestone] },
  }));
  render(<ProjectMilestones project={{ id: 'project', version: 1 } as never} canEdit={false} />);
  fireEvent.click(screen.getByRole('button', { name: 'Open milestone: Draft release' }));
  await screen.findByRole('heading', { name: 'Draft release' });
  expect(screen.getByLabelText('Criterion assertion: Inspect delivery')).toBeTruthy();
});

it('shows immutable history and independently reviews the captured task basis', async () => {
  const acceptedAt = '2026-12-11T12:00:35.50140329Z';
  const milestone = {
    id: 'milestone',
    projectId: 'project',
    title: 'Release ready',
    version: 2,
    criteriaVersion: 1,
    state: 'in_review',
    criteria: [{ id: 'c', text: 'Accepted delivery' }],
    submittedTasks: [{ taskId: 'task', version: 7 }],
    assertions: [{ criterionId: 'c', statement: 'Inspected' }],
    taskIds: ['task'],
    acceptances: [
      {
        id: 'previous-acceptance',
        createdAt: acceptedAt,
        criteriaVersion: 1,
        projectVersion: 2,
        note: 'Previous review accepted',
      },
    ],
    basisCurrent: true,
    canReview: true,
  };
  state.query.mockImplementation((p) => ({
    ready: true,
    data: p.includes('project-milestones') ? { milestone } : { milestones: [milestone] },
  }));
  state.execute.mockResolvedValue({ id: 'milestone' });
  render(<ProjectMilestones project={{ id: 'project', version: 3 } as never} canEdit={false} />);
  fireEvent.click(screen.getByRole('button', { name: 'Open milestone: Release ready' }));
  await screen.findByText('Accepted delivery');
  expect(screen.getByRole('heading', { name: 'Acceptance history' })).toBeTruthy();
  expect(screen.getByText('11 Dec 2026, 5:30 pm').getAttribute('datetime')).toBe(acceptedAt);
  expect(screen.getByText('Previous review accepted')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Accept milestone independently' }));
  await waitFor(() => expect(state.execute).toHaveBeenCalledTimes(1));
  expect(state.execute.mock.calls[0][1]).toMatchObject({
    version: 2,
    expectedProjectVersion: 3,
    criteriaVersion: 1,
    tasks: [{ taskId: 'task', version: 7 }],
    action: 'approve',
  });
});
it('shows the reviewer every submitted statement, including ones for criteria no longer current', async () => {
  const milestone = {
    id: 'milestone',
    projectId: 'project',
    title: 'Release ready',
    version: 2,
    criteriaVersion: 2,
    state: 'in_review',
    criteria: [{ id: 'c', text: 'Accepted delivery' }],
    submittedTasks: [{ taskId: 'task', version: 7 }],
    assertions: [
      { criterionId: 'c', statement: 'Inspected' },
      { criterionId: 'retired', statement: 'Signed off the retired check' },
    ],
    taskIds: ['task'],
    acceptances: [],
    basisCurrent: true,
    canReview: true,
  };
  state.query.mockImplementation((p) => ({
    ready: true,
    data: p.includes('project-milestones') ? { milestone } : { milestones: [milestone] },
  }));
  render(<ProjectMilestones project={{ id: 'project', version: 3 } as never} canEdit={false} />);
  fireEvent.click(screen.getByRole('button', { name: 'Open milestone: Release ready' }));
  await screen.findByText('Inspected');
  const other = screen.getByText('Other submitted statements');
  expect(other.parentElement!.textContent).toContain('Signed off the retired check');
  expect(other.parentElement!.textContent).not.toContain('Inspected');
});
