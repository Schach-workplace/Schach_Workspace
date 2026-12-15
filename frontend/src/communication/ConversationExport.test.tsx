// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import ConversationExport from './ConversationExport';
import type { Message } from './types';

const message = (i: number, revision = 1): Message =>
  ({
    id: `m${i}`,
    conversationId: 'c',
    senderId: 'u',
    clientMessageId: `k${i}`,
    body: `Message ${i}`,
    replyToId: '',
    sequence: i + 1,
    revision,
    removed: false,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
    updatedAt: '',
  }) as Message;

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

let scopes = 0;
function setup(messages: Message[], command: (...args: any[]) => Promise<any>, scope = `co:c${++scopes}`) {
  const onClose = vi.fn();
  const view = render(
    <ConversationExport
      scope={scope}
      conversation={{ id: 'c', version: 2 }}
      messages={messages}
      names={{ u: 'Alice' }}
      command={command as any}
      onClose={onClose}
    />,
  );
  return { onClose, view, scope };
}

it('exports only an explicit selection, bounded at 100 of 125 with limit feedback', async () => {
  const loaded = Array.from({ length: 125 }, (_, i) => message(i, 1 + (i % 2)));
  const command = vi.fn(async () => ({ auditId: 'a', messages: [] }));
  const { onClose } = setup(loaded, command);
  const submit = () => screen.getByRole('button', { name: /^Export \d+ selected/ });
  expect(screen.getByText(/0 of 100 selected/)).toBeTruthy();
  expect((submit() as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /Select newest 100/ }));
  expect(screen.getByText(/100 of 100 selected/)).toBeTruthy();
  expect(screen.getByText(/Selection limit reached/)).toBeTruthy();
  const oldest = screen.getByRole('checkbox', { name: /: Message 0$/ }) as HTMLInputElement;
  expect(oldest.checked).toBe(false);
  expect(oldest.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Purpose'), { target: { value: 'Legal hold' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /independent copy/ }));
  await act(async () => fireEvent.click(submit()));
  expect(command).toHaveBeenCalledTimes(1);
  const [path, body] = (command.mock.calls[0] as any[]) ?? [];
  expect(path).toBe('/conversations/c/exports');
  expect(body.messageIds).toHaveLength(100);
  expect(body.messageIds[0]).toBe('m25');
  expect(body.messageIds.at(-1)).toBe('m124');
  expect(body.messageRevisions).toMatchObject({ m25: 2, m26: 1 });
  expect(Object.keys(body.messageRevisions)).toHaveLength(100);
  expect(body.retryKey).toBeTruthy();
  expect(body.acknowledgedIndependentCopy).toBe(true);
  expect(onClose).toHaveBeenCalled();
});

it('reuses one retry key for retries and blocks export when a selected message changes', async () => {
  let fail = true;
  const command = vi.fn(async () => {
    if (fail) throw Error('Network unavailable');
    return { auditId: 'a', messages: [] };
  });
  const loaded = [message(0), message(1)];
  const { view, onClose, scope } = setup(loaded, command);
  fireEvent.click(screen.getByRole('checkbox', { name: /: Message 1$/ }));
  fireEvent.change(screen.getByLabelText('Purpose'), { target: { value: 'Audit' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /independent copy/ }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Export 1 selected/ })));
  expect(screen.getByRole('alert').textContent).toMatch(/Network unavailable/);
  fail = false;
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Retry export/ })));
  const keys = command.mock.calls.map((call: any[]) => call[1].retryKey);
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  expect(onClose).toHaveBeenCalledTimes(1);

  // A message edited after review blocks export until it is reviewed again.
  view.rerender(
    <ConversationExport
      scope={scope}
      conversation={{ id: 'c', version: 2 }}
      messages={[message(0), message(1, 2)]}
      names={{ u: 'Alice' }}
      command={command as any}
      onClose={onClose}
    />,
  );
  expect(screen.getByText(/changed after you reviewed/)).toBeTruthy();
  expect((screen.getByRole('button', { name: /^Retry export|^Export/ }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /Remove changed messages/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /: Message 1$/ }));
  fail = true;
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Export 1 selected/ })));
  const last = command.mock.calls.at(-1) as any[];
  expect(last[1].messageRevisions).toEqual({ m1: 2 });
  expect(last[1].retryKey).not.toBe(keys[0]);
});

it('reuses the frozen retry key after closing and reopening the dialog for the same review', async () => {
  const command = vi.fn(async () => {
    throw Error('Response lost');
  });
  const loaded = [message(0), message(1)];
  const review = () => {
    fireEvent.click(screen.getByRole('checkbox', { name: /: Message 1$/ }));
    fireEvent.change(screen.getByLabelText('Purpose'), { target: { value: 'Audit' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /independent copy/ }));
  };
  const first = setup(loaded, command, 'co:reopen');
  review();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Export 1 selected/ })));
  first.view.unmount();

  setup(loaded, command, 'co:reopen');
  review();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Retry export/ })));
  const keys = command.mock.calls.map((call: any[]) => call[1].retryKey);
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  cleanup();

  // Another conversation never reuses that key.
  setup(loaded, command, 'co:elsewhere');
  review();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Export 1 selected/ })));
  expect((command.mock.calls.at(-1) as any[])[1].retryKey).not.toBe(keys[0]);
});
