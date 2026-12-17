// @vitest-environment happy-dom
// Connect 2.0 T027: scheduled send and forwarding on the web.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import Composer from './Composer';
import ForwardDialog from './ForwardDialog';
import { ScheduleTimeFields, ScheduledMessages } from './ScheduledMessages';
import { clearAllDrafts } from './drafts';
import { ApiError } from '../data/api';
import { offlineStore } from '../../../shared/communication/offline';
import {
  clearScheduledMessages,
  deviceTimeZone,
  scheduledStore,
  type ScheduledMessage,
} from '../../../shared/communication/scheduling';
import type { Conversation, Message } from './types';

const ns = { serverOrigin: 'https://test', companyId: 'c', userId: 'u' };
const scope = { ...ns, conversationId: 'room' };
const props = { disabled: false, reply: null, onClearReply: () => {}, durable: true, scope };
const field = () => screen.getByLabelText('Message') as HTMLTextAreaElement;
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });

beforeEach(async () => {
  offlineStore.configure(null);
  await offlineStore.attach(ns);
});
afterEach(() => {
  cleanup();
  offlineStore.reset('logout');
  offlineStore.setOffline(false);
  clearAllDrafts();
  clearScheduledMessages();
});

it('schedules the draft at a local time in a named zone and clears the composer', async () => {
  const send = vi.fn();
  const onSchedule = vi.fn(async () => {});
  render(<Composer {...props} send={send} onSchedule={onSchedule} />);
  const button = screen.getByRole('button', { name: 'Schedule send' }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  type('Quarterly reminder');
  fireEvent.click(button);
  // The zone is explicit and labelled; the readback names it.
  const zone = (await screen.findByLabelText('Time zone')) as HTMLSelectElement;
  expect(zone.value).toBe(deviceTimeZone());
  fireEvent.change(zone, { target: { value: 'America/New_York' } });
  fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2027-07-15' } });
  fireEvent.change(screen.getByLabelText('Time'), { target: { value: '09:00' } });
  await waitFor(() =>
    expect(document.querySelector('.connect-schedule-readback')?.textContent ).toMatch(/Sends .*09:00 America\/New_York \(GMT-4\)/),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));
  await waitFor(() => expect(onSchedule).toHaveBeenCalledTimes(1));
  const [input, when] = onSchedule.mock.calls[0] as unknown as [{ body: string; clientMessageId: string }, { local: string; zone: string; choice: { sendAt: string } }];
  expect(input.body).toBe('Quarterly reminder');
  expect(input.clientMessageId).toBeTruthy();
  expect(when).toMatchObject({ local: '2027-07-15T09:00', zone: 'America/New_York', choice: { sendAt: '2027-07-15T13:00:00.000Z' } });
  await waitFor(() => expect(field().value).toBe(''));
  expect(send).not.toHaveBeenCalled();
});

it('does not offer scheduling offline (it is never queued)', () => {
  offlineStore.setOffline(true);
  render(<Composer {...props} send={vi.fn()} onSchedule={vi.fn()} />);
  type('Written offline');
  expect((screen.getByRole('button', { name: 'Schedule send (needs a connection)' }) as HTMLButtonElement).disabled).toBe(true);
});

it('refuses a DST gap and asks which instant of a repeated hour', async () => {
  const changes: { choice: { sendAt?: string; problem?: string } }[] = [];
  render(<ScheduleTimeFields initialZone="America/New_York" initialLocal="2027-03-14T02:30" onChange={(v) => changes.push(v)} />);
  expect((await screen.findByRole('alert')).textContent).toMatch(/does not exist/);
  cleanup();
  render(<ScheduleTimeFields initialZone="America/New_York" initialLocal="2027-11-07T01:30" onChange={(v) => changes.push(v)} />);
  const choices = await screen.findAllByRole('radio');
  expect(choices).toHaveLength(2);
  fireEvent.click(choices[1]);
  await waitFor(() => expect(changes.at(-1)?.choice.sendAt).toBe('2027-11-07T06:30:00.000Z'));
});

const row = (extra: Partial<ScheduledMessage> = {}): ScheduledMessage => ({
  id: 'sch-1',
  conversationId: 'room',
  clientMessageId: 'c-1',
  body: 'Board update',
  mentionIds: [],
  mentionAll: false,
  replyToId: '',
  sendAt: '2030-03-14T03:30:00Z',
  timeZone: 'Asia/Kolkata',
  localTime: '2030-03-14T09:00',
  status: 'scheduled',
  version: 2,
  createdAt: '',
  updatedAt: '',
  ...extra,
});

it('lists the room schedule with its zone and cancels it with the expected version', async () => {
  const key = scheduledStore.key('c', 'u');
  scheduledStore.set(key, [row(), row({ id: 'other', conversationId: 'elsewhere' })]);
  const command = vi.fn(async () => ({ scheduledMessage: row({ status: 'cancelled', version: 3 }) }));
  render(<ScheduledMessages storeKey={key} rows={scheduledStore.get(key)} conversationId="room" command={command as never} reload={async () => {}} />);
  expect(screen.getByText('Board update')).toBeTruthy();
  expect(screen.getByText(/09:00 Asia\/Kolkata/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel schedule' }));
  await screen.findByText('Scheduled message cancelled.');
  expect(command).toHaveBeenCalledWith('/connect/v2/scheduled-messages/sch-1/cancel', { expectedVersion: 2 });
  expect(scheduledStore.get(key).map((r) => r.id)).toEqual(['other']);
});

it('says a cancel lost the race to the dispatch', async () => {
  const key = scheduledStore.key('c', 'u');
  scheduledStore.set(key, [row()]);
  const reload = vi.fn(async () => scheduledStore.set(key, []));
  const command = vi.fn(async () => {
    throw new ApiError('This message was already sent.', 409, 'scheduled_already_sent');
  });
  render(<ScheduledMessages storeKey={key} rows={scheduledStore.get(key)} conversationId="room" command={command as never} reload={reload} />);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel schedule' }));
  await screen.findByText('Already sent: the scheduled time came first.');
  expect(reload).toHaveBeenCalled();
});

it('shows why a schedule was not sent and lets the sender dismiss it', async () => {
  const key = scheduledStore.key('c', 'u');
  scheduledStore.set(key, [row({ status: 'failed', failureReason: 'not_allowed' })]);
  const command = vi.fn(async () => ({ ok: true }));
  render(<ScheduledMessages storeKey={key} rows={scheduledStore.get(key)} conversationId="room" command={command as never} reload={async () => {}} />);
  expect(screen.getByRole('alert').textContent).toMatch(/could no longer post/);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  await waitFor(() => expect(scheduledStore.get(key)).toEqual([]));
  expect(command).toHaveBeenCalledWith('/connect/v2/scheduled-messages/sch-1/dismiss', {});
});

const message = { id: 'm1', conversationId: 'src', senderId: 'b', clientMessageId: 'x', body: 'Figures', replyToId: '', sequence: 3, revision: 1, removed: false, createdAt: '', updatedAt: '' } as Message;
const room = (id: string, title: string, extra: Partial<Conversation> = {}) =>
  ({ id, title, kind: 'channel', public: false, forwarding: 'deny', version: 1, archived: false, companyId: 'c', createdBy: '', createdAt: '', ...extra }) as Conversation;

it('previews a forward and posts it once to the chosen room', async () => {
  const calls: unknown[][] = [];
  const command = vi.fn(async (...args: unknown[]) => {
    calls.push(args);
    if (String(args[0]).includes('/forwards/preview'))
      return { allowed: true, omittedAttachments: 2, sourceVisibility: 'members', body: 'Figures' };
    return { message: {} };
  });
  const onForwarded = vi.fn();
  render(
    <ForwardDialog
      message={message}
      sourceConversationId="src"
      sourceTitle="Board"
      rooms={[room('dst', 'Design'), room('arch', 'Archive', { archived: true })]}
      label={(r) => r.title}
      command={command as never}
      onClose={() => {}}
      onForwarded={onForwarded}
    />,
  );
  // Archived rooms are not offered.
  expect(screen.queryByLabelText('Archive')).toBeNull();
  fireEvent.click(screen.getByLabelText('Design'));
  await screen.findByText('2 attachments will not be forwarded.');
  expect(screen.getByText(/Forwarded from a private conversation/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Forward to Design' }));
  await waitFor(() => expect(onForwarded).toHaveBeenCalled());
  const post = calls.find((c) => c[0] === '/conversations/dst/forwards')!;
  expect(post[1]).toMatchObject({ sourceConversationId: 'src', sourceMessageId: 'm1' });
  expect((post[1] as { clientMessageId: string }).clientMessageId).toBeTruthy();
});

it('explains a refused forward and never posts it', async () => {
  const command = vi.fn(async () => ({ allowed: false, reason: 'forwarding_not_allowed', omittedAttachments: 0, sourceVisibility: 'members', body: '' }));
  render(
    <ForwardDialog
      message={message}
      sourceConversationId="src"
      sourceTitle="Board"
      rooms={[room('dst', 'Design')]}
      label={(r) => r.title}
      command={command as never}
      onClose={() => {}}
      onForwarded={() => {}}
    />,
  );
  fireEvent.click(screen.getByLabelText('Design'));
  expect((await screen.findByRole('alert')).textContent).toMatch(/does not allow forwarding/);
  expect((screen.getByRole('button', { name: 'Forward to Design' }) as HTMLButtonElement).disabled).toBe(true);
  expect(command).toHaveBeenCalledTimes(1);
});

// T052 fix 1: content leaves the company only after an explicit yes.
const openForward = (rooms: Conversation[], command: unknown, onForwarded = vi.fn()) => {
  render(
    <ForwardDialog message={message} sourceConversationId="src" sourceTitle="Board" rooms={rooms} label={(r) => r.title} command={command as never} onClose={() => {}} onForwarded={onForwarded} />,
  );
  return onForwarded;
};
const forwardButton = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

it('marks a destination outsiders read and asks before forwarding there', async () => {
  const posts: unknown[] = [];
  const command = vi.fn(async (path: string, body: unknown) => {
    if (path.includes('/preview')) return { allowed: true, omittedAttachments: 0, sourceVisibility: 'members', body: 'Figures', ...(path.includes('/vendor/') ? { destinationExternal: true } : {}) };
    posts.push(body);
    return { message: {} };
  });
  const done = openForward([room('vendor', 'Vendor', { externalShared: true }), room('dst', 'Design')], command);
  fireEvent.click(screen.getByLabelText('Vendor · Shared externally'));
  const confirm = (await screen.findByRole('checkbox')) as HTMLInputElement;
  expect(screen.getByRole('note').textContent).toContain('People outside your company can read this channel');
  expect(forwardButton('Forward to Vendor').disabled).toBe(true);
  fireEvent.submit(forwardButton('Forward to Vendor').closest('form')!);
  expect(posts).toHaveLength(0);
  fireEvent.click(confirm);
  // The yes belongs to this destination only.
  fireEvent.click(screen.getByLabelText('Design'));
  await waitFor(() => expect(forwardButton('Forward to Design').disabled).toBe(false));
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.click(screen.getByLabelText('Vendor · Shared externally'));
  expect(((await screen.findByRole('checkbox')) as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(forwardButton('Forward to Vendor'));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ confirmExternal: true });
});

it('asks when the channel was shared after the list was loaded', async () => {
  const posts: any[] = [];
  const command = vi.fn(async (path: string, body: any) => {
    if (path.includes('/preview')) return { allowed: true, omittedAttachments: 0, sourceVisibility: 'members', body: 'Figures' };
    posts.push(body);
    if (!body.confirmExternal) throw new ApiError('Confirm that you want to share this message with them.', 409, 'external_confirmation_required');
    return { message: {} };
  });
  const done = openForward([room('dst', 'Design')], command);
  fireEvent.click(screen.getByLabelText('Design'));
  await waitFor(() => expect(forwardButton('Forward to Design').disabled).toBe(false));
  fireEvent.click(forwardButton('Forward to Design'));
  fireEvent.click(await screen.findByRole('checkbox'));
  fireEvent.click(forwardButton('Forward to Design'));
  await waitFor(() => expect(done).toHaveBeenCalled());
  // The same forward, now confirmed.
  expect(posts.map((b) => [b.clientMessageId === posts[0].clientMessageId, !!b.confirmExternal])).toEqual([[true, false], [true, true]]);
});
