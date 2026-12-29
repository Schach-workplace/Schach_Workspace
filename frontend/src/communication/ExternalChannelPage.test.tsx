// @vitest-environment happy-dom
// T052: the external guest's page: explicit consent, one channel, and an end
// that leaves nothing on screen.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ExternalChannelPage from './ExternalChannelPage';

const token = 'xgi_' + 'a'.repeat(64);
const channel = {
  company: 'Acme',
  channel: 'Launch',
  invitedBy: 'Ada Admin',
  name: 'Vera Vendor',
  organization: 'Vendor Ltd',
  history: 'from_acceptance',
  expiresAt: '2027-01-16T00:00:00Z',
};
const hello = { id: 'm1', sequence: 4, revision: 1, author: { name: 'Mia Member', kind: 'member' }, body: 'Welcome', createdAt: '2026-12-17T10:00:00Z', files: [{ id: 'f1', name: 'plan.pdf', mimeType: 'application/pdf', size: 9 }] };

let calls: { method: string; path: string; body: any }[] = [];
let answers: Record<string, () => [number, unknown]> = {};
const fetchImpl = (async (url: string, init: RequestInit = {}) => {
  const method = init.method ?? 'GET';
  const path = url.replace('https://h/api', '').split('?')[0]!;
  calls.push({ method, path, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body });
  const [status, body] = (answers[`${method} ${path}`] ?? (() => [200, {}] as [number, unknown]))();
  return new Response(JSON.stringify(body), { status });
}) as unknown as typeof fetch;
const refused = (status: number, code: string, message: string) => (): [number, unknown] => [status, { error: { code, message } }];

class FakeSocket {
  static last: FakeSocket | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  closed = false;
  constructor(public url: URL | string) {
    FakeSocket.last = this;
  }
  close() {
    this.closed = true;
  }
}

beforeEach(() => {
  calls = [];
  // Never a socket of the previous test: its page is gone and ignores frames.
  FakeSocket.last = null;
  answers = {
    'POST /external/invitation': () => [200, { invitation: channel, noticeVersion: 1 }],
    'GET /external/session': () => [200, { channel, canPost: true }],
    'GET /external/messages': () => [200, { messages: [hello], hasMore: false }],
  };
  vi.stubGlobal('WebSocket', FakeSocket);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = '';
});
const open = (hash: string) => {
  window.location.hash = hash;
  render(<ExternalChannelPage fetchImpl={fetchImpl} apiBase="https://h" />);
};
const count = (path: string) => calls.filter((c) => c.path === path).length;

describe('external channel page', () => {
  it('shows what is agreed to and accepts only after an explicit choice', async () => {
    open(`#/external?invite=${token}`);
    const accept = (await screen.findByRole('button', { name: /Accept and open/ })) as HTMLButtonElement;
    expect(window.location.hash).toBe('#/external');
    expect(accept.disabled).toBe(true);
    expect(screen.getByLabelText('Invitation').textContent).toContain('“Launch” only');
    expect(count('/external/accept')).toBe(0);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(accept);
    expect(await screen.findByText('Welcome')).toBeTruthy();
    expect(calls.find((c) => c.path === '/external/accept')!.body).toEqual({ token, accept: true, noticeVersion: 1 });
    expect(screen.getByText('External · Vendor Ltd')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'plan.pdf' }).getAttribute('href')).toBe('https://h/api/external/media/f1/download');
  });

  it('declines without joining', async () => {
    open(`#/external?invite=${token}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Decline' }));
    expect(await screen.findByText('You declined the invitation.')).toBeTruthy();
    expect(count('/external/accept')).toBe(0);
    expect(count('/external/session')).toBe(0);
  });

  it('opens and clears the invitation from the legacy fragment without a slash', async () => {
    open(`#external?invite=${token}`);
    await screen.findByRole('button', { name: /Accept and open/ });
    expect(window.location.hash).toBe('#/external');
    expect(calls.find((call) => call.path === '/external/invitation')?.body).toEqual({ token });
  });

  it('keeps the notice open when this browser already has a channel', async () => {
    answers['POST /external/accept'] = refused(409, 'external_session_active', 'Leave it first.');
    open(`#/external?invite=${token}`);
    await screen.findByRole('button', { name: /Accept and open/ });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Accept and open/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('Leave it first.');
    expect(screen.getByRole('button', { name: /Accept and open/ })).toBeTruthy();
  });

  it('answers a dead link and a missing session without detail', async () => {
    answers['POST /external/invitation'] = refused(404, 'invite_unavailable', 'This invitation is not valid.');
    open(`#/external?invite=${token}`);
    expect((await screen.findByRole('alert')).textContent).toBe('This invitation is not valid.');
    cleanup();
    answers['GET /external/session'] = refused(401, 'external_unauthenticated', 'x');
    open('#/external');
    expect((await screen.findByRole('alert')).textContent).toBe('Open your invitation link to continue.');
  });

  it('retries a lost send with the same key', async () => {
    let fail = true;
    answers['POST /external/messages'] = () => (fail ? [503, {}] : [200, { message: hello }]);
    open('#/external');
    fireEvent.change(await screen.findByLabelText('Message'), { target: { value: 'Our quote' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByRole('alert');
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe(''));
    const sends = calls.filter((c) => c.method === 'POST' && c.path === '/external/messages').map((c) => c.body);
    expect(sends).toHaveLength(2);
    expect(sends[0]).toEqual(sends[1]);
    expect(sends[0].body).toBe('Our quote');
  });

  it('says a file is gone without naming it', async () => {
    answers['GET /external/messages'] = () => [200, { messages: [{ ...hello, body: '', files: [], unavailableFiles: 1 }], hasMore: false }];
    open('#/external');
    expect(await screen.findByText('A file is no longer available')).toBeTruthy();
  });

  it('clears the channel as soon as access ends', async () => {
    open('#/external');
    expect(await screen.findByText('Welcome')).toBeTruthy();
    await waitFor(() => expect(FakeSocket.last).not.toBeNull());
    const socket = FakeSocket.last!;
    expect(String(socket.url)).toBe('wss://h/api/external/stream');
    answers['GET /external/session'] = refused(401, 'external_session_ended', 'Your access to this channel has ended.');
    socket.onmessage!({ data: '{"kind":"ended"}' });
    expect((await screen.findByRole('alert')).textContent).toBe('Your access to this channel has ended.');
    expect(screen.queryByText('Welcome')).toBeNull();
    expect(screen.queryByLabelText('Message')).toBeNull();
    expect(socket.closed).toBe(true);
  });
});
