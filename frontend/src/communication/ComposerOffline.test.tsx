// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import Composer from './Composer';
import { clearAllDrafts, readDraft } from './drafts';
import { ApiError } from '../data/api';
import { offlineStore } from '../../../shared/communication/offline';
import { fakeDeviceStore, fakeKeychain, fakeServer } from '../../../shared/communication/offline.cases';
import { sealedVault } from '../../../shared/communication/offlineVault';

const ns = { serverOrigin: 'https://test', companyId: 'c', userId: 'u' };
const scope = { ...ns, conversationId: 'room' };
const props = { disabled: false, reply: null, onClearReply: () => {}, durable: true, scope };
const field = () => screen.getByLabelText('Message') as HTMLTextAreaElement;
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });
const submit = () => fireEvent.submit(field().closest('form')!);

beforeEach(async () => {
  offlineStore.configure(null);
  await offlineStore.attach(ns);
});
afterEach(() => {
  cleanup();
  offlineStore.reset('logout');
  offlineStore.setOffline(false);
  clearAllDrafts();
});

it('queues a message written offline, clears the composer and lets it be cancelled', async () => {
  const send = vi.fn();
  offlineStore.setOffline(true);
  render(<Composer {...props} send={send} onAttach={() => {}} />);
  // Media is not queued: attaching needs a connection.
  expect((screen.getByRole('button', { name: 'Attach media (needs a connection)' }) as HTMLButtonElement).disabled).toBe(true);
  type('Written on the train');
  submit();
  await screen.findByText('Written on the train');
  expect(field().value).toBe('');
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByText('Waiting for a connection. It is sent automatically.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByText('Written on the train')).toBeNull());
  expect(offlineStore.items()).toEqual([]);
});

it('moves an unanswered send into the queue under the same client ID and delivers it once', async () => {
  const sends: unknown[] = [];
  const send = vi.fn(async (input) => {
    sends.push(input);
    throw new ApiError('Cannot reach the server.', 0, 'network');
  });
  render(<Composer {...props} send={send} />);
  type('Lost connection mid-send');
  submit();
  await screen.findByText('Lost connection mid-send');
  expect(field().value).toBe('');
  const [item] = offlineStore.items();
  expect(item).toMatchObject({ attempts: 1, payload: sends[0] });
  // A later message in the same room waits behind it, even when online.
  type('Second thought');
  submit();
  await screen.findByText('Second thought');
  expect(send).toHaveBeenCalledTimes(1);
  const server = fakeServer();
  await act(() => offlineStore.flush(server.deps));
  expect(server.messages.map((m) => [m.key, m.body])).toEqual([
    [(sends[0] as { clientMessageId: string }).clientMessageId, 'Lost connection mid-send'],
    [expect.any(String), 'Second thought'],
  ]);
  await waitFor(() => expect(screen.queryByText('Second thought')).toBeNull());
});

it('shows a failed send with copy, edit and discard, and never drops it silently', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  offlineStore.setOffline(true);
  render(<Composer {...props} send={vi.fn()} />);
  type('Posting policy changed');
  submit();
  await screen.findByText('Posting policy changed');
  const server = fakeServer();
  server.control.rooms.set('room', { access: 'ok', canPost: false });
  await act(() => offlineStore.flush(server.deps));
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Not sent. You can no longer post in this conversation.',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Copy text' }));
  expect(writeText).toHaveBeenCalledWith('Posting policy changed');
  type('busy composer');
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  expect(await screen.findByText('Send or clear the message you are writing, then choose Edit again.')).toBeTruthy();
  type('');
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  await waitFor(() => expect(field().value).toBe('Posting policy changed'));
  expect(offlineStore.items()).toEqual([]);
});

it('restores a durable draft once into the composer after a reload', async () => {
  const device = fakeDeviceStore();
  const keys = fakeKeychain();
  offlineStore.configure(sealedVault(device, keys));
  offlineStore.setPolicy('device');
  render(<Composer {...props} send={vi.fn()} />);
  type('Draft that survives a reload');
  await offlineStore.persistNow();
  expect(readDraft(scope).body).toBe('Draft that survives a reload');
  cleanup();
  // A reload: fresh modules (memory gone), same device storage.
  vi.resetModules();
  const fresh = await import('../../../shared/communication/offline');
  const FreshComposer = (await import('./Composer')).default;
  fresh.offlineStore.configure(sealedVault(device, keys));
  await fresh.offlineStore.attach(ns);
  render(<FreshComposer {...props} send={vi.fn()} />);
  expect(field().value).toBe('Draft that survives a reload');
  fresh.offlineStore.reset('logout');
});
