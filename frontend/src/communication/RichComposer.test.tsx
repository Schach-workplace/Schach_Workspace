// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import Composer from './Composer';
import MessageEditDialog, { messageEdit } from './MessageEditDialog';
import { clearAllDrafts } from './drafts';
import type { Message } from './types';
import { RICH_TEXT_FORMAT } from '../../../shared/communication/richText';

afterEach(() => {
  cleanup();
  clearAllDrafts();
});

const scope = { serverOrigin: 'https://test', companyId: 'c', userId: 'u', conversationId: 'a' };

function message(over: Partial<Message> = {}): Message {
  return {
    id: 'm1',
    conversationId: 'a',
    senderId: 'u',
    body: 'Hi @Mira Member and @Ola',
    revision: 3,
    mentionIds: ['m', 'o'],
    ...over,
  } as Message;
}

it('sends a formatted message with the negotiated format and a toolbar shortcut', async () => {
  const send = vi.fn().mockResolvedValue({ message: {} });
  render(<Composer scope={scope} send={send} disabled={false} reply={null} onClearReply={() => {}} format={RICH_TEXT_FORMAT} />);
  const toolbar = screen.getByRole('toolbar', { name: /formatting/i });
  const bold = screen.getByRole('button', { name: /^Bold \(/ });
  expect(bold.getAttribute('aria-keyshortcuts')).toMatch(/B$/);
  expect(toolbar.contains(bold)).toBe(true);
  const field = screen.getByLabelText('Message') as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: 'hello' } });
  field.setSelectionRange(0, 5);
  fireEvent.keyDown(field, { key: 'b', code: 'KeyB', ctrlKey: true });
  expect(field.value).toBe('**hello**');
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ body: '**hello**', format: RICH_TEXT_FORMAT })),
  );
});

it('keeps the legacy payload and no formatting shortcuts against an older server', async () => {
  const send = vi.fn().mockResolvedValue({ message: {} });
  render(<Composer scope={scope} send={send} disabled={false} reply={null} onClearReply={() => {}} />);
  expect(screen.queryByRole('button', { name: /^Bold/ })).toBeNull();
  const field = screen.getByLabelText('Message') as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: 'hello' } });
  field.setSelectionRange(0, 5);
  fireEvent.keyDown(field, { key: 'b', code: 'KeyB', ctrlKey: true });
  expect(field.value).toBe('hello');
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(send).toHaveBeenCalled());
  expect(send.mock.calls[0][0]).not.toHaveProperty('format');
});

it('strips hidden controls before sending a rich message', async () => {
  const send = vi.fn().mockResolvedValue({ message: {} });
  render(<Composer scope={scope} send={send} disabled={false} reply={null} onClearReply={() => {}} format={RICH_TEXT_FORMAT} />);
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'safe\u202Etxt.exe' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(send).toHaveBeenCalled());
  expect(send.mock.calls[0][0].body).toBe('safetxt.exe');
});

it('inserts an emoji from the keyboard-operable picker and closes on Escape', () => {
  render(<Composer scope={scope} send={vi.fn()} disabled={false} reply={null} onClearReply={() => {}} format={RICH_TEXT_FORMAT} />);
  const field = screen.getByLabelText('Message') as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: 'ok ' } });
  field.setSelectionRange(3, 3);
  fireEvent.click(screen.getByRole('button', { name: 'Insert emoji' }));
  const picker = screen.getByRole('dialog', { name: 'Emoji' });
  fireEvent.change(screen.getByLabelText('Search emoji'), { target: { value: 'thumbs' } });
  fireEvent.keyDown(screen.getByLabelText('Search emoji'), { key: 'Enter' });
  expect(field.value).toMatch(/^ok \u{1F44D}/u);
  expect(screen.queryByRole('dialog', { name: 'Emoji' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Insert emoji' }));
  fireEvent.keyDown(screen.getByRole('dialog', { name: 'Emoji' }), { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: 'Emoji' })).toBeNull();
  expect(picker.isConnected).toBe(false);
});

it('loads the Unicode catalog in a popover and inserts a flag into the draft', async () => {
  render(<Composer scope={scope} send={vi.fn()} disabled={false} reply={null} onClearReply={() => {}} compact />);
  const field = screen.getByLabelText('Message') as HTMLTextAreaElement;
  fireEvent.click(screen.getByRole('button', { name: 'Insert emoji' }));
  const picker = screen.getByRole('dialog', { name: 'Emoji' });
  expect(field.form?.contains(picker)).toBe(false);
  await screen.findByRole('option', { name: 'Flags' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Emoji category' }), { target: { value: 'Flags' } });
  expect(screen.getByRole('group', { name: 'Flags' })).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Search emoji'), { target: { value: 'Flag: India' } });
  fireEvent.click(screen.getByRole('button', { name: /^Insert Flag: India/ }));
  expect(field.value).toBe(String.fromCodePoint(0x1f1ee, 0x1f1f3));
});

it('opens the last own message for editing with ArrowUp in an empty draft', () => {
  const onEditLast = vi.fn();
  render(<Composer scope={scope} send={vi.fn()} disabled={false} reply={null} onClearReply={() => {}} onEditLast={onEditLast} />);
  const field = screen.getByLabelText('Message');
  fireEvent.keyDown(field, { key: 'ArrowUp' });
  expect(onEditLast).toHaveBeenCalledTimes(1);
  fireEvent.change(field, { target: { value: 'draft' } });
  fireEvent.keyDown(field, { key: 'ArrowUp' });
  expect(onEditLast).toHaveBeenCalledTimes(1);
});

it('builds legacy edits without new fields and rich edits that only narrow mentions', () => {
  const names = { m: 'Mira Member', o: 'Ola' };
  expect(messageEdit(message(), 'Hi there', undefined, names)).toEqual({ expectedRevision: 3, body: 'Hi there' });
  expect(messageEdit(message(), 'Hi @Ola \u2066x', RICH_TEXT_FORMAT, names)).toEqual({
    expectedRevision: 3,
    body: 'Hi @Ola x',
    format: RICH_TEXT_FORMAT,
    mentionIds: ['o'],
  });
  const all = messageEdit(message({ body: '@everyone ship it', mentionAll: true, mentionIds: [] }), 'ship it', RICH_TEXT_FORMAT, names);
  expect(all.mentionAll).toBe(false);
});

it('submits the edit dialog with Ctrl+Enter and reports server refusals', async () => {
  const onSubmit = vi.fn().mockRejectedValueOnce(new Error('An edit can only remove mentions.')).mockResolvedValue(undefined);
  render(
    <MessageEditDialog message={message()} format={RICH_TEXT_FORMAT} names={{ m: 'Mira Member', o: 'Ola' }}
      onClose={() => {}} onSubmit={onSubmit} />,
  );
  const field = screen.getByLabelText('Message text') as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: 'Hi @Mira Member' } });
  fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
  await screen.findByText('An edit can only remove mentions.');
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ format: RICH_TEXT_FORMAT, mentionIds: ['m'] }));
  expect(screen.getByRole('toolbar', { name: 'Edit formatting' })).toBeTruthy();
});
