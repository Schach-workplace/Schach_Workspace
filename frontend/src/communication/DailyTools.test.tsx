// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import DailyTools from './DailyTools';

afterEach(cleanup);
const data = { me: { id: 'me' } } as any;

it('asks for the open room’s own unread summary, even beyond the first 100 rooms', async () => {
  const command = vi.fn(async (path: string) =>
    path === '/communication/attention?conversationIds=room125'
      ? { conversations: [{ conversationId: 'room125', unread: 4 }] }
      : { conversations: [] },
  );
  render(
    <DailyTools conversation="room125" data={data} command={command as any} select={() => {}} />,
  );
  expect(await screen.findByText('4 unread here')).toBeTruthy();
});

it('does not show zero while the unread count is unknown', async () => {
  const command = vi.fn(async () => {
    throw Error('offline');
  });
  render(
    <DailyTools conversation="room125" data={data} command={command as any} select={() => {}} />,
  );
  await waitFor(() => expect(command).toHaveBeenCalled());
  expect(screen.queryByText(/unread here/)).toBeNull();
  // Announced the same way as the conversation list and mobile.
  expect(screen.getByText('Unread count unavailable')).toBeTruthy();
});
