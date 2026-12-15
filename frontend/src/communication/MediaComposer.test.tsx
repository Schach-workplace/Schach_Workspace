import { StrictMode } from 'react';
// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MediaComposer from './MediaComposer';
const request = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ communicationRequest: request }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  request.mockReset();
});
it('retries a media send after response loss without re-uploading or changing its message ID', async () => {
  request.mockImplementation((_company, path) =>
    Promise.resolve(path.endsWith('/media') ? { id: 'media-original' } : {}),
  );
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
  const send = vi.fn().mockRejectedValueOnce(new Error('Response lost')).mockResolvedValueOnce({});
  render(<MediaComposer company="a" conversation="b" disabled={false} onSend={send} />);
  const file = new File(['safe content'], 'notes.txt', { type: 'text/plain' });
  fireEvent.change(screen.getByLabelText('Attach media'), { target: { files: [file] } });
  fireEvent.click(screen.getByRole('button', { name: 'Send selected media' }));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: 'Retry same media message' }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(request.mock.calls.filter((c) => c[1].endsWith('/media'))).toHaveLength(1);
});

it('accepts an attachment in the real StrictMode development tree', async () => {
  request.mockImplementation((_company, path) =>
    Promise.resolve(path.endsWith('/media') ? { id: 'strict-media' } : {}),
  );
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
  const send = vi.fn().mockResolvedValue({});
  render(
    <StrictMode>
      <MediaComposer company="a" conversation="b" disabled={false} onSend={send} />
    </StrictMode>,
  );
  fireEvent.change(screen.getByLabelText('Attach media'), {
    target: { files: [new File(['content'], 'notes.txt', { type: 'text/plain' })] },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send selected media' }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
});

it.each([
  ['memo.m4a', 'audio/mp4', 'audio'],
  ['clip.mp4', 'video/mp4', 'video'],
  ['image.png', 'image/png', 'image'],
])('shows real upload, check and send stages for %s', async (name, type, kind) => {
  let acceptUpload!: (value: { ok: boolean }) => void;
  let acceptScan!: (value: object) => void;
  let acceptMessage!: (value: object) => void;
  request.mockImplementation((_company, path) =>
    path.endsWith('/finalize')
      ? new Promise((resolve) => { acceptScan = resolve; })
      : Promise.resolve({ id: 'progress-media' }),
  );
  vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { acceptUpload = resolve; })));
  const send = vi.fn(() => new Promise((resolve) => { acceptMessage = resolve; }));
  const transfer = vi.fn();
  render(<MediaComposer company="a" conversation="b" disabled={false} onSend={send} onTransfer={transfer} />);
  fireEvent.change(screen.getByLabelText('Attach media'), {
    target: { files: [new File(['content'], name, { type })] },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send selected media' }));
  await screen.findByRole('progressbar', { name: new RegExp('Uploading ' + kind) });
  acceptUpload({ ok: true });
  await screen.findByRole('progressbar', { name: new RegExp('Checking ' + kind) });
  acceptScan({});
  await screen.findByRole('progressbar', { name: new RegExp('Sending ' + kind) });
  acceptMessage({});
  await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
  expect(transfer.mock.calls.map(([value]) => value?.stage)).toEqual([
    'preparing', 'uploading', 'checking', 'sending', undefined,
  ]);
});

it('accepts media at exactly the shared limit and rejects one byte over', async () => {
  const { chatMediaMaxBytes } = await import('../../../shared/communication/media');
  render(<MediaComposer company="a" conversation="b" disabled={false} onSend={vi.fn()} />);
  const sized = (size: number) => {
    const file = new File(['x'], 'notes.txt', { type: 'text/plain' });
    Object.defineProperty(file, 'size', { value: size });
    return file;
  };
  fireEvent.change(screen.getByLabelText('Attach media'), { target: { files: [sized(chatMediaMaxBytes + 1)] } });
  expect((await screen.findByRole('alert')).textContent).toContain('Choose media up to 25 MiB.');
  expect(screen.queryByRole('button', { name: 'Send selected media' })).toBeNull();
  fireEvent.change(screen.getByLabelText('Attach media'), { target: { files: [sized(chatMediaMaxBytes)] } });
  expect(await screen.findByRole('button', { name: 'Send selected media' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});
