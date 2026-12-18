// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { InboxPage } from './InboxSettings';

const env = vi.hoisted(() => ({ request: vi.fn(), mutate: vi.fn() }));
vi.mock('../data/api', () => ({ request: env.request }));
vi.mock('../components/AttentionInbox', () => ({ default: () => null }));
vi.mock('../components/ChatMentions', () => ({ default: () => null }));
vi.mock('../store', () => ({
  useWorkspace: () => ({
    mode: 'api',
    companyId: 'company',
    data: {
      company: { id: 'company' },
      me: { id: 'u' },
      readBasis: 'permissions',
      notificationTotal: 520,
      notificationUnread: 501,
      notifications: [],
      tasks: [],
    },
    mutate: env.mutate,
  }),
}));
afterEach(cleanup);

it('pages the authorized list and applies bulk read to the captured snapshot', async () => {
  env.request.mockImplementation(async (path: string) => {
    const older = path.includes('cursor=older');
    return {
      items: [{
        id: older ? 'older' : 'recent',
        title: older ? 'Older scoped update' : 'Recent scoped update',
        body: 'Workspace fixture',
        kind: 'update',
        read: false,
        createdAt: '2026-12-15T00:00:00Z',
      }],
      snapshot: 'opened-snapshot',
      nextCursor: older ? '' : 'older',
    };
  });
  env.mutate.mockResolvedValue({ ok: true });
  render(<InboxPage onTask={vi.fn()} onExpense={vi.fn()} />);
  expect(await screen.findByText('Recent scoped update')).toBeTruthy();
  expect(screen.getByRole('button', { name: /unread.*501/i })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Older updates' }));
  expect(await screen.findByText('Older scoped update')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
  await waitFor(() => expect(env.mutate).toHaveBeenCalledWith(
    '/notifications/read', { ids: [], through: 'opened-snapshot' },
  ));
  expect(await screen.findByText('Updates in the opened list were marked as read.')).toBeTruthy();
});
