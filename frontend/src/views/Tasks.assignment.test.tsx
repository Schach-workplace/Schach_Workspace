// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import sample from '../data/sample.json';
import type { Task, WorkspaceData } from '../types';
import { TaskTable } from './Tasks';

it('groups known assignments by company date and preserves row order within each day', () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-30T09:00:00Z'));
  const data = structuredClone(sample.workspaces[0]) as WorkspaceData;
  data.company.timezone = 'Asia/Kolkata';
  const fixture = data.tasks[0];
  const tasks: Task[] = [
    { ...fixture, id: 'unknown', title: 'Older imported task' },
    {
      ...fixture,
      id: 'today-1',
      title: 'Prepare the sales report',
      assignment: { kind: 'self_created', at: '2026-12-29T18:31:00Z' },
    },
    {
      ...fixture,
      id: 'yesterday',
      title: 'Publish daily totals',
      assignment: { kind: 'automation', at: '2026-12-29T18:29:00Z' },
    },
    {
      ...fixture,
      id: 'today-2',
      title: 'Draft the order',
      assignment: { kind: 'person', byName: 'Meera Iyer', at: '2026-12-30T01:00:00Z' },
    },
    {
      ...fixture,
      id: 'older',
      title: 'Review the delivery schedule',
      assignment: { kind: 'self_assigned', at: '2026-12-25T04:00:00Z' },
    },
  ];
  try {
    const { rerender } = render(
      <TaskTable
        tasks={tasks}
        data={data}
        onTask={() => {}}
        showAssignment
        groupByAssignmentDate
      />,
    );
    expect(screen.getByRole('columnheader', { name: 'Assigned by' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Due date' })).toBeTruthy();
    expect(screen.getAllByRole('rowheader').map((group) => group.textContent)).toEqual([
      'Today · 30 Dec',
      'Yesterday · 29 Dec',
      '25 Dec 2026',
      'Assignment date not recorded',
    ]);
    const today = within(screen.getAllByRole('rowgroup')[1]);
    expect(
      today
        .getAllByRole('cell')
        .filter((cell) => cell.dataset.label === 'Assigned by')
        .map((cell) => cell.lastElementChild?.textContent),
    ).toEqual(['Self-created', 'Meera Iyer']);
    expect(screen.getByText('Workspace automation')).toBeTruthy();
    expect(screen.getByText('Self-assigned')).toBeTruthy();
    expect(screen.getByText('Assignment not recorded')).toBeTruthy();
    rerender(<TaskTable tasks={tasks} data={data} onTask={() => {}} />);
    expect(screen.queryByRole('columnheader', { name: 'Assigned by' })).toBeNull();
    expect(screen.queryAllByRole('rowheader')).toHaveLength(0);
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});
