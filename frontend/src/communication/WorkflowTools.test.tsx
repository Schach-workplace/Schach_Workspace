// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, act } from '@testing-library/react';
import WorkflowTools from './WorkflowTools';
import { ApiError } from '../data/api';
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
it('previews and publishes a request from a private conversation by default', async () => {
  const command = vi.fn(async (path: string): Promise<any> => {
    if (path.endsWith('/requests/preview')) return { audienceUserIds: ['u'], notice: 'Review audience' };
    if (path.endsWith('/requests') && path.startsWith('/conversations/')) return { id: 'published' };
    return { requests: [], expenses: [], tasks: [], tabs: [], links: [] };
  });
  render(<WorkflowTools
    conversation={{ id: 'c', forwarding: 'deny', version: 1 } as any}
    source={{ id: 'm', body: 'Material request', revision: 1 } as any}
    data={{ me: { id: 'u', role: 'member', departmentId: 'dept' }, departments: [{ id: 'dept', name: 'Engineering' }], people: [{ id: 'u', name: 'Requester' }], projects: [], company: { currency: 'INR' }, expenseCategories: [] } as any}
    command={command}
    onClose={() => {}}
  />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Preview publication' })));
  expect(screen.getByText('Review audience')).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Publish selected record' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: 'I reviewed the selected publication and work audience' }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Publish selected record' })));
  expect(command).toHaveBeenCalledWith('/conversations/c/requests', expect.objectContaining({ anchorMessageId: 'm', expectedPolicyVersion: 1, departmentId: 'dept' }));
});
it('refreshes current linked task status and removes denied links during an open panel', async () => {
  vi.useFakeTimers();
  let title = 'Original linked work',
    denied = false;
  const command = async (path: string): Promise<any> => {
    if (denied) throw Error('Access unavailable');
    if (path.endsWith('/work-links'))
      return {
        tasks: [
          {
            id: 'task',
            title,
            status: title === 'Original linked work' ? 'todo' : 'done',
            dueDate: '2026-10-12',
          },
        ],
      };
    if (path.includes('/sources'))
      return { sources: [{ messageId: 'm', revision: 1, currentRevision: 2, outOfDate: true }] };
    return { requests: [], expenses: [] };
  };
  const onTask = vi.fn();
  render(
    <WorkflowTools
      conversation={{ id: 'c' } as any}
      source={null}
      data={{ me: { id: 'u' }, people: [], company: {} } as any}
      command={command}
      onClose={() => {}}
      onTask={onTask}
    />,
  );
  await act(async () => {});
  expect(screen.getAllByText(/Original linked work/).length).toBeGreaterThan(0);
  title = 'Current linked work';
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15000);
  });
  expect(screen.queryAllByText(/Original linked work/)).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: /Open task/ }));
  expect(onTask).toHaveBeenCalledWith('task');
  expect(screen.getByText(/Source changed/)).toBeTruthy();
  denied = true;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15000);
  });
  expect(screen.queryAllByText(/Current linked work/)).toHaveLength(0);
});
it('shows room tabs and message links, renders lost access uniformly, and pins or removes tabs', async () => {
  const calls: { path: string; body: unknown; method?: string }[] = [];
  let tabs: unknown[] = [
    {
      id: 'tab-task',
      position: 0,
      state: 'available',
      kind: 'task',
      targetId: 'task',
      canRemove: true,
      task: { id: 'task', code: 'T-1', title: 'Pinned plan', status: 'todo', dueDate: '' },
    },
    { id: 'tab-hidden', position: 1, state: 'unavailable', canRemove: false },
  ];
  const command = async (path: string, body?: unknown, method?: string): Promise<any> => {
    calls.push({ path, body, method });
    if (path.endsWith('/tabs') && method === 'GET') return { tabs };
    if (path.endsWith('/tabs')) {
      tabs = [...tabs, { id: 'tab-new', position: 2, state: 'available', kind: 'task', targetId: 'linked', canRemove: true, task: { id: 'linked', title: 'Linked work', status: 'todo' } }];
      return { tab: tabs[2] };
    }
    if (path.endsWith('/links'))
      return {
        links: [
          { state: 'available', kind: 'task', id: 'linked', title: 'Linked work', status: 'todo', sourceRevision: 1, currentRevision: 2, outOfDate: true },
          { state: 'unavailable' },
          { state: 'unavailable' },
        ],
      };
    if (path.endsWith('/work-links'))
      return { tasks: [{ id: 'linked', code: 'T-2', title: 'Linked work', status: 'todo', dueDate: '' }] };
    if (path.includes('/sources')) return { sources: [] };
    if (path.includes('/tabs/')) return { ok: true };
    return { requests: [], expenses: [] };
  };
  const onTask = vi.fn();
  render(
    <WorkflowTools
      conversation={{ id: 'c', forwarding: 'none' } as any}
      source={{ id: 'm', revision: 2, body: 'Source' } as any}
      data={{ me: { id: 'u', role: 'member' }, people: [], projects: [], departments: [], company: {} } as any}
      command={command}
      onClose={() => {}}
      onTask={onTask}
    />,
  );
  await act(async () => {});
  expect(screen.getByText('Task: T-1 · Pinned plan · todo · No deadline')).toBeTruthy();
  const unavailable = screen.getAllByText('Unavailable: you cannot open this item now.');
  expect(unavailable).toHaveLength(3); // one tab, two message links
  expect(screen.getByText(/Task: Linked work · todo · Source changed: published from revision 1, now 2/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Open tab task' }));
  expect(onTask).toHaveBeenCalledWith('task');
  // Only the creator/manager may remove: one remove button.
  expect(screen.getAllByRole('button', { name: 'Remove tab' })).toHaveLength(1);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Pin as room tab' }));
  });
  expect(calls.find((c) => c.path === '/conversations/c/tabs' && c.method === undefined)?.body).toEqual({ kind: 'task', targetId: 'linked' });
  expect(screen.queryByRole('button', { name: 'Pin as room tab' })).toBeNull();
  await act(async () => {
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove tab' })[0]);
  });
  expect(calls.some((c) => c.path === '/conversations/c/tabs/tab-task' && c.method === 'DELETE')).toBe(true);
});
it('marks an automated source message in its link previews, and only an automated one', async () => {
  const command = async (path: string): Promise<any> => {
    if (path.endsWith('/tabs')) return { tabs: [] };
    if (path.endsWith('/links')) return { links: [] };
    if (path.endsWith('/work-links')) return { tasks: [] };
    return { requests: [], expenses: [], workflows: [] };
  };
  const panel = (automation?: unknown) => (
    <WorkflowTools
      conversation={{ id: 'c', forwarding: 'none' } as any}
      source={{ id: 'm', revision: 1, body: 'Deploy finished', automation } as any}
      data={{ me: { id: 'u', role: 'member' }, people: [], projects: [], departments: [], company: {} } as any}
      command={command}
      onClose={() => {}}
    />
  );
  const view = render(panel({ workflowId: 'wfl', workflowName: 'Deploy notices' }));
  await act(async () => {});
  const group = screen.getByRole('group', { name: 'Work published from this message' });
  expect(group.textContent).toContain('Automated · Deploy notices');
  view.rerender(panel());
  await act(async () => {});
  expect(screen.getByRole('group', { name: 'Work published from this message' }).textContent).not.toContain('Automated');
});
it('keeps the panel working against a server without tabs or link previews', async () => {
  const command = async (path: string): Promise<any> => {
    if (path.endsWith('/tabs') || path.endsWith('/links'))
      throw new ApiError('Not found', 404, 'not_found');
    if (path.endsWith('/work-links')) return { tasks: [] };
    return { requests: [], expenses: [] };
  };
  render(
    <WorkflowTools
      conversation={{ id: 'c' } as any}
      source={{ id: 'm', revision: 1, body: 'Source' } as any}
      data={{ me: { id: 'u', role: 'viewer' }, people: [], projects: [{ id: 'p', name: 'Apollo' }], departments: [], company: {} } as any}
      command={command}
      onClose={() => {}}
    />,
  );
  await act(async () => {});
  expect(screen.getByText('No project or task is pinned to this room.')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  // A company viewer cannot pin.
  expect(screen.queryByText('Pin project as tab')).toBeNull();
});
it('shows a real tab or link failure as an error, not as an empty list, and opens project tabs', async () => {
  let fail = true;
  const command = async (path: string): Promise<any> => {
    if (path.endsWith('/tabs')) {
      if (fail) throw new ApiError('Server error', 500, 'internal');
      return {
        tabs: [
          { id: 'p', position: 0, state: 'available', kind: 'project', targetId: 'prj', canRemove: false, project: { id: 'prj', name: 'Apollo', status: 'active' } },
        ],
      };
    }
    if (path.endsWith('/work-links')) return { tasks: [] };
    return { requests: [], expenses: [] };
  };
  const onProject = vi.fn();
  vi.useFakeTimers();
  render(
    <WorkflowTools
      conversation={{ id: 'c' } as any}
      source={null}
      data={{ me: { id: 'u', role: 'member' }, people: [], projects: [], departments: [], company: {} } as any}
      command={command}
      onClose={() => {}}
      onProject={onProject}
    />,
  );
  await act(async () => {});
  expect(screen.getByRole('alert').textContent).toMatch(/Room tabs or links could not be loaded: Server error/);
  expect(screen.queryByText('No project or task is pinned to this room.')).toBeNull();
  fail = false;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15000);
  });
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open tab project' }));
  expect(onProject).toHaveBeenCalledWith('prj');
});

// Batch 2 integration (T049): a refresh keeps the previous tabs and message
// links until the new answer arrives; another message or a failure clears them.
it('does not blank tabs and message links while a refresh is pending', async () => {
  vi.useFakeTimers();
  let mode: 'ok' | 'slow' | 'fail' = 'ok';
  const pending: ((value: unknown) => void)[] = [];
  const tabs = {
    tabs: [{ id: 't1', position: 0, state: 'available', kind: 'task', targetId: 'task', canRemove: false, task: { id: 'task', code: 'T-1', title: 'Pinned plan', status: 'todo', dueDate: '' } }],
  };
  const links = { links: [{ state: 'available', kind: 'task', id: 'x', title: 'Quarterly brief', status: 'todo', sourceRevision: 1, currentRevision: 1, outOfDate: false }] };
  const command = async (path: string): Promise<any> => {
    const answer = path.endsWith('/tabs') ? tabs : path.endsWith('/links') ? links : undefined;
    if (!answer) return { requests: [], expenses: [], tasks: [] };
    if (mode === 'fail') throw new ApiError('Server error', 500, 'internal');
    if (mode === 'slow') return new Promise((resolve) => pending.push(() => resolve(answer)));
    return answer;
  };
  const view = (messageId: string) => (
    <WorkflowTools
      conversation={{ id: 'c', forwarding: 'none' } as any}
      source={{ id: messageId, revision: 1, body: 'Source' } as any}
      data={{ me: { id: 'u', role: 'member' }, people: [], projects: [], departments: [], company: {} } as any}
      command={command}
      onClose={() => {}}
    />
  );
  const { rerender } = render(view('m1'));
  await act(async () => {});
  expect(screen.getByText(/Pinned plan/)).toBeTruthy();
  expect(screen.getByText(/Quarterly brief/)).toBeTruthy();
  mode = 'slow';
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  expect(screen.getByText(/Pinned plan/)).toBeTruthy();
  expect(screen.getByText(/Quarterly brief/)).toBeTruthy();
  // Another message: its links are unknown yet; the room's tabs stay.
  rerender(view('m2'));
  expect(screen.getByText(/Pinned plan/)).toBeTruthy();
  expect(screen.queryByText(/Quarterly brief/)).toBeNull();
  await act(async () => pending.splice(0).forEach((release) => release(undefined)));
  expect(screen.getByText(/Quarterly brief/)).toBeTruthy();
  mode = 'fail';
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  expect(screen.queryByText(/Pinned plan/)).toBeNull();
  expect(screen.queryByText(/Quarterly brief/)).toBeNull();
  expect(screen.getByText(/could not be loaded/)).toBeTruthy();
});
