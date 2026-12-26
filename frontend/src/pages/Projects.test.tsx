// @vitest-environment happy-dom
import { render, screen, cleanup } from '@testing-library/react';
import { it, expect, vi, afterEach } from 'vitest';
import Projects from './Projects';
import sample from '../data/sample.json';
const right = vi.hoisted(() => ({ canEdit: false }));
vi.mock('../store', () => ({ useWorkspace: () => ({ data: sample.workspaces[0] }) }));
vi.mock('../data/execution', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/execution')>()),
  useExecutionRead: () => ({
    ready: true,
    data: {
      project: { ...sample.workspaces[0].projects[0], id: 'outside-initial-list', version: 3 },
      summary: { label: 'authorized tasks', total: 9, accepted: 3 },
      canEdit: right.canEdit,
    },
  }),
}));
vi.mock('../components/ProjectMilestones', () => ({ default: () => null }));
vi.mock('../components/ScheduleReview', () => ({ default: () => null }));
afterEach(cleanup);
it('opens independently authorized project detail beyond the initial list and labels server aggregates', () => {
  render(<Projects selectedId="outside-initial-list" onSelect={() => {}} onTask={() => {}} />);
  expect(screen.getByText('Authorized tasks')).toBeTruthy();
  expect(screen.getByText('9')).toBeTruthy();
  expect(screen.getByText('33% of authorized tasks accepted')).toBeTruthy();
});
it('shows Edit only when the server says that this person may edit the project', () => {
  const page = <Projects selectedId="outside-initial-list" onSelect={() => {}} onTask={() => {}} />;
  const { unmount } = render(page);
  expect(screen.queryByRole('button', { name: /^Edit/ })).toBeNull();
  unmount();
  right.canEdit = true;
  render(page);
  expect(screen.getByRole('button', { name: /^Edit/ })).toBeTruthy();
  right.canEdit = false;
});
