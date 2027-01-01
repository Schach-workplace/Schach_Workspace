// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import MyStorage from './MyStorage';

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/api')>()),
  request: mocks.request,
}));
vi.mock('../store', () => ({ useWorkspace: () => ({ companyId: 'c1' }) }));

const file = {
  type: 'file', id: 'med_1', kind: 'document', name: 'plan.pdf', size: 2_097_152,
  createdAt: '2027-01-01T08:00:00Z', conversationId: 'con_1', messageId: 'msg_1', roomTitle: 'Site team', canOpen: true,
};
const recording = {
  type: 'recording', id: 'rec_1', kind: 'recording', name: 'Site review', size: 104_857_600,
  createdAt: '2026-12-31T08:00:00Z', expiresAt: '2027-01-10T08:00:00Z', conversationId: 'con_1', callId: 'call_1', roomTitle: 'Site team', canOpen: true,
};
const left = { ...file, id: 'med_2', name: 'old.pdf', roomTitle: undefined, canOpen: false };
let items: object[] = [];
const page = () => ({
  limitBytes: 5 * 1024 ** 3, usedBytes: 1_288_490_189, items,
  kinds: [{ kind: 'document', count: 2, bytes: 4_194_304 }, { kind: 'recording', count: 1, bytes: 104_857_600 }],
});
const deletes = () => mocks.request.mock.calls.filter(([, options]) => options?.method === 'DELETE').map(([path]) => path);

beforeEach(() => {
  items = [file, recording, left];
  mocks.request.mockReset().mockImplementation(async (path: string, options?: { method?: string }) => {
    if (options?.method !== 'DELETE') return page();
    items = items.filter((one) => !path.endsWith((one as { id: string }).id));
    return { ok: true };
  });
});
afterEach(cleanup);

it('shows how much is used, and where a file can be downloaded', async () => {
  render(<MyStorage />);
  await screen.findByText('1.2 GB of 5 GB used');
  expect(screen.getByText('3.8 GB free')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Download plan.pdf' }).getAttribute('href')).toBe(
    '/api/companies/c1/conversations/con_1/media/med_1/download',
  );
  expect(screen.getByRole('link', { name: 'Download Recording of Site review' }).getAttribute('href')).toBe(
    '/api/companies/c1/recordings/rec_1/play?download=1',
  );
  // The person left that chat: only deleting is possible
  expect(screen.queryByRole('link', { name: 'Download old.pdf' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Delete old.pdf' })).toBeTruthy();
});

it('deletes only after the caution, which says that it is for everybody', async () => {
  render(<MyStorage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Delete plan.pdf' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Delete this file for everybody?' }));
  expect(dialog.getByText(/deleted for everybody, not only for you.*You get back 2.0 MB.*cannot undo/)).toBeTruthy();
  expect(deletes()).toEqual([]);
  fireEvent.click(dialog.getByRole('button', { name: 'Keep' }));
  expect(deletes()).toEqual([]);

  fireEvent.click(screen.getByRole('button', { name: 'Delete plan.pdf' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
  await screen.findByText('Deleted. You got back 2.0 MB.');
  expect(deletes()).toEqual(['/companies/c1/storage/file/med_1']);
  await waitFor(() => expect(screen.queryByText('plan.pdf')).toBeNull());
});

it('deletes several, and keeps the question open for what the server refused', async () => {
  const normal = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (path: string, options?: { method?: string }) => {
    if (path.endsWith('rec_1') && options?.method === 'DELETE') throw new Error('Your company keeps this recording.');
    return normal(path, options);
  });
  render(<MyStorage />);
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Choose plan.pdf' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Choose Recording of Site review' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete 2 (102.0 MB)' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Delete 2 things for everybody?' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Delete 2' }));
  await screen.findByText('Your company keeps this recording.');
  expect(screen.getByRole('dialog', { name: 'Delete this recording for everybody?' })).toBeTruthy();
  await waitFor(() => expect(screen.queryByText('plan.pdf')).toBeNull());
});

it('asks the server for one kind and the largest first', async () => {
  render(<MyStorage />);
  fireEvent.click(await screen.findByRole('button', { name: /^Recordings \(1\)/ }));
  await waitFor(() => expect(mocks.request).toHaveBeenLastCalledWith('/companies/c1/storage?kind=recording&sort=new'));
  fireEvent.change(screen.getByLabelText('Order'), { target: { value: 'large' } });
  await waitFor(() => expect(mocks.request).toHaveBeenLastCalledWith('/companies/c1/storage?kind=recording&sort=large'));
});

it('says when the storage did not load, and tries again', async () => {
  mocks.request.mockRejectedValueOnce(new Error('No connection.'));
  render(<MyStorage />);
  await screen.findByText('No connection.');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByText('1.2 GB of 5 GB used');
});
