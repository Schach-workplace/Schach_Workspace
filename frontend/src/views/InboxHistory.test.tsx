// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { InboxPage } from './InboxSettings';

const env = vi.hoisted(() => ({ request: vi.fn(), mutate: vi.fn() }));
vi.mock('../data/api', () => ({ request: env.request }));
vi.mock('../components/AttentionInbox', () => ({ default: () => null }));
vi.mock('../components/ChatMentions', () => ({ default: () => null }));
vi.mock('../communication/CallRecordings', () => ({
  NoticeRecordings: (props: Record<string, unknown>) => (
    <div role="dialog">{`${props.company} ${props.conversationId} ${props.occurrenceId}`}</div>
  ),
}));
vi.mock('../communication/MeetingScheduler', () => ({
  viewerTimeZone: () => 'UTC',
  MeetingReminderDialog: (p: { company: string; meetingId: string; occurrenceId: string }) => (
    <div role="dialog">{[p.company, p.meetingId, p.occurrenceId].join(' ')}</div>
  ),
}));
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

it('opens the recordings that a notice is about', async () => {
  env.request.mockResolvedValue({
    items: [{
      id: 'n1',
      title: 'A recording will be deleted soon',
      body: 'Lift plan · Deleted on 5 January 2027, 3:04 pm. Download it before.',
      kind: 'recording_expiring',
      conversationId: 'room',
      occurrenceId: 'occ',
      read: false,
      createdAt: '2026-12-27T00:00:00Z',
    }],
    snapshot: 's',
    nextCursor: '',
  });
  env.mutate.mockResolvedValue({ ok: true });
  render(<InboxPage onTask={vi.fn()} onExpense={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: /^Open recordings: Lift plan/ }));
  expect((await screen.findByRole('dialog')).textContent).toBe('company room occ');
});

it('opens the meeting whose minutes are ready', async () => {
  env.request.mockResolvedValue({
    items: [{
      id: 'n1', title: 'Minutes are ready', body: 'Lift plan', kind: 'minutes_ready',
      conversationId: 'room', meetingId: 'm1', occurrenceId: 'occ', read: false, createdAt: '2027-01-02T00:00:00Z',
    }],
    snapshot: 's',
    nextCursor: '',
  });
  env.mutate.mockResolvedValue({ ok: true });
  render(<InboxPage onTask={vi.fn()} onExpense={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Open minutes: Lift plan' }));
  expect((await screen.findByRole('dialog')).textContent).toBe('company m1 occ');
  expect(env.mutate).toHaveBeenCalledWith('/notifications/read', { ids: ['n1'] });
});
