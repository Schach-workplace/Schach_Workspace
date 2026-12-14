// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import Composer from './Composer';
import type { Member } from './types';
import { clearAllDrafts, writeDraft, clearDraftSources } from './drafts';
afterEach(() => {
  cleanup();
  clearAllDrafts();
});
it('preserves frozen lost-ACK intent across A B A navigation and ignores double submit', async () => {
  const sends: any[] = [];
  const send = vi.fn(async (input) => {
    sends.push(input);
    if (sends.length === 1) throw Error('ACK lost');
    return { message: {} as any };
  });
  const scope = { serverOrigin: 'https://test', companyId: 'c', userId: 'u', conversationId: 'a' };
  const props = { send, disabled: false, reply: null, onClearReply: () => {} };
  const view = render(<Composer {...props} scope={scope} />);
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'authored A' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Send' }).closest('form')!);
  fireEvent.submit(screen.getByRole('button', { name: /Sending|Retry same/ }).closest('form')!);
  await screen.findByText(/ACK lost/);
  expect(sends).toHaveLength(1);
  view.unmount();
  const b = render(<Composer {...props} scope={{ ...scope, conversationId: 'b' }} />);
  expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('');
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'authored B' } });
  b.unmount();
  render(<Composer {...props} scope={scope} />);
  expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('authored A');
  fireEvent.click(screen.getByRole('button', { name: 'Retry same message' }));
  await waitFor(() => expect(sends).toHaveLength(2));
  expect(sends[1]).toEqual(sends[0]);
  expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('');
});

it('does not describe an unsent changed quote as an ambiguous committed send', () => {
  const scope = { serverOrigin: 'https://test', companyId: 'c', userId: 'u', conversationId: 'a' };
  writeDraft(scope, { body: 'Authored unsent text', replyToId: 'old' });
  clearDraftSources('c', 'u', 'a', ['old']);
  render(
    <Composer scope={scope} send={vi.fn()} disabled={false} reply={null} onClearReply={() => {}} />,
  );
  expect(screen.getByRole('alert').textContent).not.toMatch(/frozen retry|waiting for/i);
});

it('suggests active participants and drops a tag when its text is removed', async () => {
  const send = vi.fn().mockResolvedValue({ message: {} });
  const scope = { serverOrigin: 'https://test', companyId: 'c', userId: 'u', conversationId: 'a' };
  const state = { historyFromSequence: 1, epoch: 1, readSequence: 0 };
  const members: Member[] = [
    { ...state, userId: 'u', role: 'owner', active: true },
    { ...state, userId: 'm', role: 'member', active: true },
    { ...state, userId: 'old', role: 'member', active: false },
  ];
  render(<Composer scope={scope} send={send} disabled={false} reply={null} onClearReply={() => {}}
    members={members} names={{ u: 'Mira Owner', m: 'Mira Member', old: 'Mira Former' }} />);
  const field = screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: 'mail@example.com' } });
  expect(screen.queryByRole('group', { name: 'Mention suggestions' })).toBeNull();
  fireEvent.change(field, { target: { value: '@Mi' } });
  expect(screen.getByRole('group', { name: 'Mention suggestions' }).textContent).toBe('Mira Member');
  fireEvent.click(screen.getByRole('button', { name: 'Mention Mira Member' }));
  expect(field.value).toBe('@Mira Member ');
  fireEvent.change(field, { target: { value: 'ordinary message' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({
    body: 'ordinary message',
    mentionIds: [],
  })));
});

it('sends on LAN HTTP and preserves the message ID when retrying a lost response', async () => {
  const getRandomValues = crypto.getRandomValues.bind(crypto);
  vi.stubGlobal('crypto', { getRandomValues });
  try {
    const send = vi
      .fn()
      .mockRejectedValueOnce(Error('ACK lost'))
      .mockResolvedValue({ message: {} });
    render(<Composer send={send} disabled={false} reply={null} onClearReply={() => {}} />);
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'LAN test message' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText(/ACK lost/);
    expect(send.mock.calls[0][0]).toMatchObject({
      body: 'LAN test message',
      clientMessageId: expect.stringMatching(
        /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/,
      ),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Retry same message' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0]);
  } finally {
    vi.unstubAllGlobals();
  }
});
