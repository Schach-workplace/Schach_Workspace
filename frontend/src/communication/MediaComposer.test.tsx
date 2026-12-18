import { StrictMode } from 'react';
// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MediaComposer from './MediaComposer';
import { mediaUploads, UploadCancelledError } from '../../../shared/communication/resumableUpload';
const request = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ communicationRequest: request }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  request.mockReset();
});

it('previews the selected file, formats its size and lets the user remove it before sending', async () => {
  const send = vi.fn();
  render(<MediaComposer company="a" conversation="b" disabled={false} onSend={send} />);
  const picker = screen.getByLabelText('Attach media');
  const file = new File([new Uint8Array(1536)], 'meeting photo.png', { type: 'image/png' });
  fireEvent.change(picker, { target: { files: [file] } });
  expect(screen.getByText('meeting photo.png')).toBeTruthy();
  expect(screen.getByText('1.5 KB')).toBeTruthy();
  expect(await screen.findByRole('img', { name: 'Selected photo preview' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Remove attachment' }));
  expect(screen.queryByText('meeting photo.png')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Send selected media' })).toBeNull();
  expect(document.activeElement).toBe(picker);
  expect(send).not.toHaveBeenCalled();
});

it('keeps an unsent attachment out of chat when cancelling the dialog', () => {
  const send = vi.fn();
  const close = vi.fn();
  render(<MediaComposer company="a" conversation="b" disabled={false} onSend={send} onClose={close} />);
  fireEvent.change(screen.getByLabelText('Attach media'), {
    target: { files: [new File(['draft'], 'notes.txt', { type: 'text/plain' })] },
  });
  fireEvent.click(screen.getByRole('button', { name: /^Cancel$/ }));
  expect(close).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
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

// T047.03: resumable upload in verified parts, with cancellation.
function multipartServer(partCount = 3) {
  request.mockImplementation((_company: string, path: string) => {
    if (path.endsWith('/media')) return Promise.resolve({ id: 'm1', multipart: { partSize: 4, partCount } });
    if (path.endsWith('/parts')) return Promise.resolve({ state: 'reserved', partSize: 4, partCount, parts: [] });
    return Promise.resolve({ ok: true, id: 'm1' });
  });
}

it('sends a file in verified parts, completes it and sends the message', async () => {
  multipartServer();
  const puts: { url: string; digest: string }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit) => {
      puts.push({ url, digest: (init.headers as Record<string, string>)['X-Part-SHA256'] });
      return Promise.resolve({ ok: true });
    }),
  );
  const send = vi.fn().mockResolvedValue({});
  render(<MediaComposer company="a" conversation="b" disabled={false} onSend={send} />);
  fireEvent.change(screen.getByLabelText('Attach media'), {
    target: { files: [new File(['twelve bytes'], 'notes.txt', { type: 'text/plain' })] },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send selected media' }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(send.mock.calls[0][1]).toEqual(['m1']);
  expect(puts.map((p) => p.url.replace(/^.*\/api/, ''))).toEqual([
    '/companies/a/conversations/b/media/m1/parts/1',
    '/companies/a/conversations/b/media/m1/parts/2',
    '/companies/a/conversations/b/media/m1/parts/3',
  ]);
  const first = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('twel'))))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  expect(puts[0].digest).toBe(first);
  expect(request.mock.calls.map((c) => c[1])).toContain('/conversations/b/media/m1/complete');
});

it('cancels an upload in flight and asks the server to discard it', async () => {
  multipartServer();
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit) =>
      url.endsWith('/parts/2')
        ? new Promise((_, reject) => {
            const abort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
            if (init.signal!.aborted) abort();
            init.signal!.addEventListener('abort', abort);
          })
        : Promise.resolve({ ok: true }),
    ),
  );
  const send = vi.fn().mockResolvedValue({});
  render(<MediaComposer company="a" conversation="b" disabled={false} onSend={send} />);
  fireEvent.change(screen.getByLabelText('Attach media'), {
    target: { files: [new File(['twelve bytes'], 'notes.txt', { type: 'text/plain' })] },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send selected media' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel upload' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('a', '/conversations/b/media/m1/abort', expect.objectContaining({ method: 'POST' })),
  );
  await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
  expect(send).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('button', { name: 'Send selected media' })).toBeTruthy();
  expect((fetch as unknown as { mock: { calls: string[][] } }).mock.calls.some(([url]) => url.endsWith('/parts/3'))).toBe(false);
});

it('keeps an upload that lost the connection waiting and resumes it when the browser is back online', async () => {
  multipartServer();
  const originalSleep = mediaUploads.sleep;
  mediaUploads.sleep = (ms, signal, wake) =>
    ms !== null
      ? Promise.resolve()
      : new Promise<void>((resolve, reject) => {
          wake(resolve);
          signal.addEventListener('abort', () => reject(new UploadCancelledError()), { once: true });
        });
  let online = false;
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) =>
      url.endsWith('/parts/2') && !online ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve({ ok: true }),
    ),
  );
  try {
    const send = vi.fn().mockResolvedValue({});
    render(<MediaComposer company="a" conversation="b" disabled={false} onSend={send} />);
    fireEvent.change(screen.getByLabelText('Attach media'), {
      target: { files: [new File(['twelve bytes'], 'notes.txt', { type: 'text/plain' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send selected media' }));
    await screen.findByText('Waiting for the connection. The upload resumes automatically.');
    expect(screen.getByRole('button', { name: 'Cancel upload' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(send).not.toHaveBeenCalled();
    online = true;
    window.dispatchEvent(new Event('online'));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][1]).toEqual(['m1']);
    expect(request.mock.calls.filter((c) => c[1].endsWith('/media'))).toHaveLength(1);
  } finally {
    mediaUploads.sleep = originalSleep;
  }
});
