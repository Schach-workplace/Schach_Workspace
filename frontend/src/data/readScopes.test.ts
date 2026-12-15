import { expect, it, vi } from 'vitest';
import { readPages, affectedScopes } from './readScopes';
it('reads bounded pages until exhaustion with cancellation propagated', async () => {
  const signal = new AbortController().signal;
  const read = vi.fn(async (path: string, options: { signal?: AbortSignal }) => {
    expect(options.signal).toBe(signal);
    return path.includes('cursor=next')
      ? { tasks: [{ id: 'b' }], hasMore: false, cursor: '' }
      : { tasks: [{ id: 'a' }], hasMore: true, cursor: 'next' };
  });
  expect(await readPages('/companies/c/tasks', 'tasks', signal, read)).toEqual([
    { id: 'a' },
    { id: 'b' },
  ]);
  expect(read.mock.calls[0][0]).toBe('/companies/c/tasks?limit=100');
});
it('invalidates task records/list/reports without refreshing finance', () => {
  expect(affectedScopes('/tasks/t/comments')).toEqual([
    'tasks',
    'execution',
    'attention',
    'task:t',
    'reports',
    'bootstrap',
  ]);
  expect(affectedScopes('/expenses/e/transition')).toEqual([
    'attention',
    'finance',
    'expense:e',
    'bootstrap',
  ]);
  expect(affectedScopes('/people/p')).toEqual([
    'execution',
    'attention',
    'bootstrap',
    'tasks',
    'finance',
    'reports',
    'details',
  ]);
});
it('maps work outbox hints to only their affected business scopes', async () => {
  const { eventScopes } = await import('./readScopes');
  expect(eventScopes('work_linked')).toEqual([
    'execution',
    'attention',
    'bootstrap',
    'tasks',
    'reports',
    'task-details',
  ]);
  expect(eventScopes('expense_linked')).toEqual([
    'attention',
    'bootstrap',
    'finance',
    'expense-details',
  ]);
  expect(eventScopes('message_created')).toEqual([]);
});
it('invalidates on the produced revision spelling and resyncs unknown kinds (C07, T010.04)', async () => {
  const { eventScopes } = await import('./readScopes');
  const all = ['execution', 'attention', 'bootstrap', 'tasks', 'finance', 'reports', 'details'];
  expect(eventScopes('record_revised')).toEqual(all);
  expect(eventScopes('kind_from_newer_server')).toEqual(all);
  for (const quiet of ['ready', 'changed', 'message_mention', 'call_missed', 'reaction_changed'])
    expect(eventScopes(quiet)).toEqual([]);
});
it('treats every call transition, including call_missed, as a call refresh (C06)', async () => {
  const { isCallEventKind, requiresSafeResync } = await import('../../../shared/communication/events');
  expect(['call_started', 'call_ended', 'call_missed'].every(isCallEventKind)).toBe(true);
  expect(isCallEventKind('message_created')).toBe(false);
  expect(isCallEventKind(undefined)).toBe(false);
  expect(requiresSafeResync(undefined)).toBe(false);
  expect(requiresSafeResync('refetch_required')).toBe(true);
});
it('loads only selected-record evidence tails without losing the first page', async () => {
  const { readDetail } = await import('./readScopes');
  const signal = new AbortController().signal;
  const paths: string[] = [];
  const read = async (path: string) => {
    paths.push(path);
    return path.includes('/comments?')
      ? { comments: [{ id: 'last' }], hasMore: false, cursor: '', people: [] }
      : {
          task: { comments: [{ id: 'first' }], attachments: [], timeEntries: [] },
          evidence: { comments: { hasMore: true, cursor: 'tail' } },
          people: [],
        };
  };
  const result = await readDetail<{ task: { comments: { id: string }[] } }>(
    '/companies/c/tasks/t',
    'task',
    signal,
    read,
  );
  expect(result.task.comments).toEqual([{ id: 'first' }, { id: 'last' }]);
  expect(paths[1]).toBe('/companies/c/tasks/t/comments?limit=100&cursor=tail');
});
