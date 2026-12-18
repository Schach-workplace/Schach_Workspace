import { request } from './api';
import { readDetailEvidence } from '../../../shared/readDetailEvidence';
import {
  ATTENTION_EVENT_KINDS,
  FINANCE_EVENT_KINDS,
  FULL_RESYNC_EVENT_KINDS,
  WORK_EVENT_KINDS,
  requiresSafeResync,
  type CommunicationEventKind,
} from '../../../shared/communication/events';
export async function readPages<T>(
  path: string,
  key: string,
  signal?: AbortSignal,
  read: (path: string, options: { signal?: AbortSignal }) => Promise<unknown> = request,
): Promise<T[]> {
  const rows: T[] = [];
  let cursor = '';
  const seen = new Set<string>();
  do {
    const params = new URLSearchParams({ limit: '100' });
    if (cursor) params.set('cursor', cursor);
    const page = (await read(`${path}${path.includes('?') ? '&' : '?'}${params}`, {
      signal,
    })) as Record<string, unknown>;
    rows.push(...(page[key] as T[]));
    if (!page.hasMore) return rows;
    cursor = page.cursor as string;
    if (!cursor || seen.has(cursor)) throw Error('The server returned an invalid page cursor.');
    seen.add(cursor);
  } while (true);
}
export function affectedScopes(path: string): string[] {
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'finance' || parts[0] === 'expense-receipts')
    return ['execution', 'attention', 'finance', 'expense-details', 'bootstrap'];
  if (parts[0] === 'goals') return ['execution', 'bootstrap', 'attention', 'reports'];
  if (parts[0] === 'attention') return ['attention', 'execution'];
  if (['task-templates', 'task-schedule'].includes(parts[0]))
    return ['execution', 'tasks', 'attention', 'reports', 'details', 'bootstrap'];
  if (['projects', 'project-milestones'].includes(parts[0]))
    return ['execution', 'bootstrap', 'tasks', 'reports'];
  if (parts[0] === 'tasks') {
    return [
      'tasks',
      'execution',
      'attention',
      ...(parts[1] && !['import'].includes(parts[1]) ? ['task:' + parts[1]] : []),
      'reports',
      'bootstrap',
    ];
  }
  if (parts[0] === 'expenses') {
    return ['attention', 'finance', ...(parts[1] ? ['expense:' + parts[1]] : []), 'bootstrap'];
  }
  if (['budgets', 'expense-categories'].includes(parts[0])) return ['finance', 'bootstrap'];
  if (parts[0] === 'notifications') return ['bootstrap'];
  return ['execution', 'attention', 'bootstrap', 'tasks', 'finance', 'reports', 'details'];
}
const ALL_WORK_SCOPES = ['execution', 'attention', 'bootstrap', 'tasks', 'finance', 'reports', 'details'];
export function eventScopes(kind: string): string[] {
  // Attention changes and request publication touch every derived view; an
  // unrecognised kind (newer server) resynchronises conservatively.
  if (
    ATTENTION_EVENT_KINDS.includes(kind as CommunicationEventKind) ||
    FULL_RESYNC_EVENT_KINDS.includes(kind) ||
    kind === 'request_published' ||
    requiresSafeResync(kind)
  )
    return [...ALL_WORK_SCOPES];
  if (WORK_EVENT_KINDS.includes(kind as CommunicationEventKind))
    return ['execution', 'attention', 'bootstrap', 'tasks', 'reports', 'task-details'];
  if (FINANCE_EVENT_KINDS.includes(kind as CommunicationEventKind))
    return ['attention', 'bootstrap', 'finance', 'expense-details'];
  return [];
}
export async function readDetail<T>(
  path: string,
  key: 'task' | 'expense',
  signal?: AbortSignal,
  read: (path: string, options: { signal?: AbortSignal }) => Promise<unknown> = request,
): Promise<T> {
  return readDetailEvidence<T>((url) => read(url, { signal }), path, key);
}
