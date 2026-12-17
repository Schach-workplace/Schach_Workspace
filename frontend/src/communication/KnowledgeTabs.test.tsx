// @vitest-environment happy-dom
// Connect 2.0 T048 (web): files tab, boards and notes editor, exports and
// linked knowledge cards, against the shared fake board server behind a
// mocked fetch (so the real fetch transport is exercised too).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import KnowledgeTabs, { KnowledgeLinkCards } from './KnowledgeTabs';
import { fakeBoardServer } from '../../../shared/communication/boards.cases';
import { clearBoardReplicas } from '../../../shared/communication/boards';
import { LINK_DENIED_TEXT, clearChannelFiles, knowledgeLink, type ChannelFile } from '../../../shared/communication/channelFiles';

type Answer = { status: number; body: unknown };
type Route = (method: string, path: string, body: any) => Answer | undefined;

let requests: Array<{ method: string; path: string; body: any }> = [];

/** Routes /api/companies/co/... to `route`, then to the fake board server. */
function mockApi(route: Route, server?: ReturnType<typeof fakeBoardServer>) {
  requests = [];
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const path = String(url).replace(/^.*\/api\/companies\/co/, '');
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    requests.push({ method, path, body });
    const answer: Answer = route(method, path, body) ??
      (server
        ? await server.transport('alice')(method as 'GET' | 'POST', path, body)
        : { status: 404, body: { error: { code: 'not_found', message: 'Not found.' } } });
    return {
      ok: answer.status >= 200 && answer.status < 300,
      status: answer.status,
      json: async () => answer.body,
    } as Response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const file = (id: string, name: string, kind: ChannelFile['kind'] = 'document'): ChannelFile => ({
  id,
  conversationId: 'room-a',
  messageId: 'm-' + id,
  userId: 'u1',
  fileName: name,
  size: 2048,
  mimeType: 'application/pdf',
  sha256: 'x',
  kind,
  state: 'clean',
  sequence: 1,
  createdAt: '2026-05-01T10:00:00Z',
});

const boardRow = (kind: 'board' | 'notes') => ({
  id: 'brd_1',
  conversationId: 'room-a',
  kind,
  title: 'Plan',
  revision: 0,
  elementCount: 0,
  createdBy: 'u1',
  updatedBy: 'u1',
  createdAt: '',
  updatedAt: '',
});

function renderTabs(props: Partial<Parameters<typeof KnowledgeTabs>[0]> = {}) {
  return render(
    <KnowledgeTabs companyId="co" userId="u1" conversationId="room-a" flushDelay={0} pollInterval={60_000} {...props} />,
  );
}

beforeEach(() => {
  clearBoardReplicas();
  clearChannelFiles();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('lists the shared files with kind, size and download, filters them and loads more', async () => {
  mockApi((method, path) => {
    if (path === '/conversations/room-a/files?limit=50')
      return { status: 200, body: { files: [file('f1', 'Budget.pdf'), file('f2', 'Logo.png', 'image')], nextCursor: 'c1' } };
    if (path === '/conversations/room-a/files?limit=50&before=c1')
      return { status: 200, body: { files: [file('f3', 'Minutes.docx')] } };
    return undefined;
  });
  renderTabs();
  expect(await screen.findByText('Budget.pdf')).toBeTruthy();
  const list = screen.getByRole('list', { name: 'Files' });
  expect(within(list).getAllByRole('listitem')).toHaveLength(2);
  expect(within(list).getByText(/Document · 2\.0 KB/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Download Budget.pdf' }).getAttribute('href')).toMatch(
    /\/api\/companies\/co\/conversations\/room-a\/media\/f1\/download$/,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  expect(await screen.findByText('Minutes.docx')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  expect(within(screen.getByRole('list', { name: 'Files' })).getAllByRole('listitem')).toHaveLength(3);
  // Kind filter and name search.
  fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'image' } });
  expect(screen.queryByText('Budget.pdf')).toBeNull();
  expect(screen.getByText('Logo.png')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'all' } });
  fireEvent.change(screen.getByLabelText('Search files'), { target: { value: 'minutes' } });
  expect(screen.getByText('Minutes.docx')).toBeTruthy();
  expect(screen.queryByText('Logo.png')).toBeNull();
});

it('shows a read-only board explicitly, with no create or edit controls', async () => {
  const server = fakeBoardServer('board', { edit: false });
  server.apply('bob', 'k1', [{ op: 'set', id: 's1', kind: 'sticky', baseVersion: 0, data: { x: 10, y: 10, text: 'Ship it', color: 'yellow' } }]);
  mockApi((method, path) => {
    if (method === 'GET' && path === '/conversations/room-a/boards')
      return { status: 200, body: { boards: [boardRow('board')], permissions: { edit: false, export: false } } };
    if (path.includes('/exports')) return { status: 200, body: { exports: [] } };
    return undefined;
  }, server);
  renderTabs({ initialTab: 'boards' });
  expect(await screen.findByText(/not create new ones/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Create/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open Plan' }));
  expect(await screen.findByText('Read-only: you can view this board but not change it.')).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'Sticky note: Ship it' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Add / })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Sticky note: Ship it' }));
  expect(screen.queryByLabelText('Text')).toBeNull();
  expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();
  expect(requests.some((r) => r.method === 'POST')).toBe(false);
});

it('adds a sticky on an editable board and sends it as one ops batch, then edits its text', async () => {
  const server = fakeBoardServer('board');
  mockApi((method, path) => (path.includes('/exports') ? { status: 200, body: { exports: [] } } : undefined), server);
  renderTabs({ initialBoardId: 'brd_1' });
  expect(await screen.findByText('Saved')).toBeTruthy();
  expect(screen.queryByText(/Read-only/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Add sticky note' }));
  // The local edit shows at once, before the server answers.
  expect(screen.getByRole('button', { name: 'Sticky note' })).toBeTruthy();
  await waitFor(() => expect(server.state()).toHaveLength(1));
  const ops = requests.filter((r) => r.method === 'POST' && r.path === '/conversations/room-a/boards/brd_1/ops');
  expect(ops).toHaveLength(1);
  expect(ops[0].body.clientOpId).toBeTruthy();
  expect(ops[0].body.ops).toEqual([
    expect.objectContaining({ op: 'set', kind: 'sticky', baseVersion: 0, data: expect.objectContaining({ color: 'yellow', x: 40, y: 40 }) }),
  ]);
  await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());
  const text = screen.getByLabelText('Text');
  fireEvent.focus(text);
  fireEvent.change(text, { target: { value: 'Launch plan' } });
  fireEvent.blur(text);
  await waitFor(() => expect(server.state()[0].data.text).toBe('Launch plan'));
  expect(screen.getByRole('button', { name: 'Sticky note: Launch plan' })).toBeTruthy();
  // Keyboard move: arrow keys nudge the selected element.
  fireEvent.keyDown(screen.getByRole('button', { name: 'Sticky note: Launch plan' }), { key: 'ArrowRight' });
  await waitFor(() => expect(server.state()[0].data.x).toBe(50));
});

it('adds note blocks, changes a block to a to-do and checks it', async () => {
  const server = fakeBoardServer('notes');
  mockApi((method, path) => (path.includes('/exports') ? { status: 200, body: { exports: [] } } : undefined), server);
  renderTabs({ initialBoardId: 'brd_1' });
  expect(await screen.findByText('These notes are empty.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Add block' }));
  await waitFor(() => expect(server.state()).toHaveLength(1));
  expect(server.state()[0].data).toEqual(expect.objectContaining({ style: 'p', text: '' }));
  fireEvent.change(screen.getByLabelText('Style of block 1'), { target: { value: 'todo' } });
  const done = await screen.findByRole('checkbox', { name: 'Done: block 1' });
  expect((done as HTMLInputElement).checked).toBe(false);
  fireEvent.click(done);
  await waitFor(() => expect(server.state()[0].data).toEqual(expect.objectContaining({ style: 'todo', checked: true })));
  expect((screen.getByRole('checkbox', { name: 'Done: block 1' }) as HTMLInputElement).checked).toBe(true);
  // Insert after block 1, then append: the order keys keep the sequence.
  fireEvent.click(screen.getByRole('button', { name: 'Add block' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add block after block 1' }));
  await waitFor(() => expect(server.state()).toHaveLength(3));
  const orders = server.state().map((e) => e.data.order!);
  expect(new Set(orders).size).toBe(3);
  expect(screen.getAllByRole('textbox', { name: /^Block \d text$/ })).toHaveLength(3);
});

it('exports a board, lists the download link and shows a refusal', async () => {
  const server = fakeBoardServer('board');
  let refuse = false;
  mockApi((method, path, body) => {
    if (method === 'GET' && path === '/conversations/room-a/boards/brd_1/exports') return { status: 200, body: { exports: [] } };
    if (method === 'POST' && path === '/conversations/room-a/boards/brd_1/exports') {
      if (refuse) return { status: 503, body: { error: { code: 'scanner_unavailable', message: 'File scanning is unavailable. Try again later.' } } };
      return {
        status: 201,
        body: {
          export: {
            id: 'ex1',
            boardId: 'brd_1',
            conversationId: 'room-a',
            format: body.format,
            revision: 0,
            createdBy: 'u1',
            createdAt: '2026-05-01T10:00:00Z',
            fileName: 'plan.json',
            size: 120,
            sha256: 'x',
            mimeType: 'application/json',
            state: 'clean',
            expiresAt: '',
          },
        },
      };
    }
    return undefined;
  }, server);
  renderTabs({ initialBoardId: 'brd_1' });
  const exportJson = await screen.findByRole('button', { name: 'Export JSON' });
  await act(async () => fireEvent.click(exportJson));
  const link = await screen.findByRole('link', { name: 'Download plan.json' });
  expect(link.getAttribute('href')).toMatch(/\/api\/companies\/co\/conversations\/room-a\/boards\/brd_1\/exports\/ex1\/download$/);
  expect(requests.find((r) => r.method === 'POST' && r.path.endsWith('/exports'))!.body).toEqual({ format: 'json' });
  expect(screen.getByRole('button', { name: 'Copy link to plan.json' })).toBeTruthy();
  refuse = true;
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Export Markdown' })));
  expect((await screen.findByRole('alert')).textContent).toBe('File scanning is unavailable. Try again later.');
});

it('creates a board with a validated title and an idempotency key', async () => {
  mockApi((method, path, body) => {
    if (method === 'GET' && path === '/conversations/room-a/boards')
      return { status: 200, body: { boards: [], permissions: { edit: true, export: true } } };
    if (method === 'POST' && path === '/conversations/room-a/boards')
      return { status: 201, body: { board: { ...boardRow(body.kind), id: 'brd_new', title: body.title } } };
    if (method === 'GET' && path === '/conversations/room-a/boards/brd_new')
      return { status: 200, body: { board: { ...boardRow('notes'), id: 'brd_new', title: 'Retro' }, revision: 0, elements: [], permissions: { edit: true, export: true } } };
    if (path.includes('/exports')) return { status: 200, body: { exports: [] } };
    return undefined;
  });
  renderTabs({ initialTab: 'boards' });
  fireEvent.click(await screen.findByRole('button', { name: /Create/ }));
  expect(screen.getByRole('alert').textContent).toMatch(/1 to 120 characters/);
  expect(requests.some((r) => r.method === 'POST')).toBe(false);
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: ' Retro ' } });
  fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'notes' } });
  fireEvent.click(screen.getByRole('button', { name: /Create/ }));
  expect(await screen.findByText('These notes are empty.')).toBeTruthy();
  const post = requests.find((r) => r.method === 'POST')!;
  expect(post.body).toEqual({ clientBoardId: expect.stringMatching(/^board-/), kind: 'notes', title: 'Retro' });
});

it('shows a linked file by name when readable and the denied text on 404', async () => {
  const origin = window.location.origin;
  const readable = knowledgeLink(origin, 'co', { kind: 'file', conversationId: 'room-a', mediaId: 'f1' });
  const hidden = knowledgeLink(origin, 'co', { kind: 'file', conversationId: 'room-secret', mediaId: 'f9' });
  expect(readable).not.toBe('');
  mockApi((method, path) => {
    if (path === '/conversations/room-a/files/f1') return { status: 200, body: { file: file('f1', 'Budget.pdf') } };
    if (path === '/conversations/room-secret/files/f9') return { status: 404, body: { error: { code: 'not_found', message: 'Not found.' } } };
    return undefined;
  });
  render(
    <KnowledgeLinkCards
      body={`See ${readable} and ${hidden}`}
      companyId="co"
      canOpenConversation={() => true}
      onOpenBoard={() => {}}
    />,
  );
  expect(await screen.findByText('Budget.pdf')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Download Budget.pdf' }).getAttribute('href')).toMatch(/\/conversations\/room-a\/media\/f1\/download$/);
  // Denied although the link was posted in a room the reader can see.
  expect(await screen.findByText(LINK_DENIED_TEXT)).toBeTruthy();
  expect(screen.getAllByRole('group', { name: 'Linked file' })).toHaveLength(2);
});

it('opens a linked board only when the reader can open its conversation', async () => {
  const origin = window.location.origin;
  const open = knowledgeLink(origin, 'co', { kind: 'board', conversationId: 'room-a', boardId: 'brd_1' });
  const closed = knowledgeLink(origin, 'co', { kind: 'export', conversationId: 'room-x', boardId: 'brd_2', exportId: 'ex2' });
  const other = knowledgeLink(origin, 'other-co', { kind: 'board', conversationId: 'room-a', boardId: 'brd_3' });
  const onOpenBoard = vi.fn();
  render(
    <KnowledgeLinkCards
      body={`${open}\n${closed}\n${other}`}
      companyId="co"
      canOpenConversation={(id) => id === 'room-a'}
      onOpenBoard={onOpenBoard}
    />,
  );
  // A link made in another workspace is ignored.
  expect(screen.getAllByRole('group')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Open board' }));
  expect(onOpenBoard).toHaveBeenCalledWith({ conversationId: 'room-a', boardId: 'brd_1' });
  expect(within(screen.getByRole('group', { name: 'Linked board export' })).getByText("You don't have access to this board, or it is no longer available.")).toBeTruthy();
});

it('never writes an untouched draft over another edit and refuses a typed one based on the focus-time version', async () => {
  const server = fakeBoardServer('board');
  server.apply('bob', 'b0', [{ op: 'set', id: 's1', kind: 'sticky', baseVersion: 0, data: { text: 'first', x: 1, y: 1 } }]);
  mockApi((method, path) => (path.includes('/exports') ? { status: 200, body: { exports: [] } } : undefined), server);
  renderTabs({ initialBoardId: 'brd_1' });
  fireEvent.keyDown(await screen.findByRole('button', { name: 'Sticky note: first' }), { key: 'Enter' });
  const text = screen.getByLabelText('Text') as HTMLTextAreaElement;
  fireEvent.focus(text);
  // Bob changes the text while Alice's field is focused; her poll brings it in.
  server.apply('bob', 'b1', [{ op: 'set', id: 's1', baseVersion: 1, data: { text: "bob's text" } }]);
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  await screen.findByRole('button', { name: "Sticky note: bob's text" });
  expect(text.value).toBe('first');
  // Leaving the field without typing sends nothing and shows Bob's text.
  fireEvent.blur(text);
  await act(async () => new Promise((r) => setTimeout(r, 20)));
  expect(requests.filter((r) => r.method === 'POST' && r.path.endsWith('/ops'))).toHaveLength(0);
  expect(text.value).toBe("bob's text");
  expect(server.state()[0].data.text).toBe("bob's text");
  // Alice focuses again (version 2), Bob edits again, Alice types and leaves.
  fireEvent.focus(text);
  server.apply('bob', 'b2', [{ op: 'set', id: 's1', baseVersion: 2, data: { text: 'bob again' } }]);
  fireEvent.change(text, { target: { value: "alice's text" } });
  fireEvent.blur(text);
  expect(await screen.findByText(/Someone else changed this while you were editing it/)).toBeTruthy();
  const ops = requests.filter((r) => r.method === 'POST' && r.path.endsWith('/ops'));
  expect(ops[0].body.ops).toEqual([{ op: 'set', id: 's1', baseVersion: 2, data: { text: "alice's text" } }]);
  expect(server.state()[0].data.text).toBe('bob again');
  // "Use my version" is the explicit overwrite.
  fireEvent.click(screen.getByRole('button', { name: 'Use my version' }));
  await waitFor(() => expect(server.state()[0].data.text).toBe("alice's text"));
});

it('commits a pending draft when the editor unmounts', async () => {
  const server = fakeBoardServer('notes');
  server.apply('bob', 'b0', [{ op: 'set', id: 'b1', kind: 'block', baseVersion: 0, data: { order: 'i', style: 'p', text: '' } }]);
  mockApi((method, path) => (path.includes('/exports') ? { status: 200, body: { exports: [] } } : undefined), server);
  const view = renderTabs({ initialBoardId: 'brd_1' });
  const block = await screen.findByRole('textbox', { name: 'Block 1 text' });
  fireEvent.focus(block);
  fireEvent.change(block, { target: { value: 'typed just before closing' } });
  view.unmount();
  await waitFor(() => expect(server.state()[0].data.text).toBe('typed just before closing'));
});

it('deletes a board and an export the reader may delete', async () => {
  const server = fakeBoardServer('board');
  const deleted: string[] = [];
  mockApi((method, path) => {
    if (method === 'DELETE') {
      deleted.push(path);
      return { status: 200, body: { id: 'x' } };
    }
    if (method === 'GET' && path === '/conversations/room-a/boards/brd_1/exports')
      return {
        status: 200,
        body: {
          exports: [
            { id: 'ex1', boardId: 'brd_1', conversationId: 'room-a', format: 'json', revision: 0, createdBy: 'u1', createdAt: '', fileName: 'mine.json', size: 1, sha256: 'x', mimeType: 'application/json', state: 'clean', expiresAt: '' },
            { id: 'ex2', boardId: 'brd_1', conversationId: 'room-a', format: 'json', revision: 0, createdBy: 'u2', createdAt: '', fileName: 'theirs.json', size: 1, sha256: 'x', mimeType: 'application/json', state: 'clean', expiresAt: '' },
          ],
        },
      };
    if (method === 'GET' && path === '/conversations/room-a/boards') return { status: 200, body: { boards: [], permissions: { edit: true, export: true } } };
    return undefined;
  }, server);
  vi.stubGlobal('confirm', () => true);
  renderTabs({ initialBoardId: 'brd_1' });
  await screen.findByRole('link', { name: 'Download mine.json' });
  // Only one's own export (no manager right) offers delete.
  expect(screen.queryByRole('button', { name: 'Delete theirs.json' })).toBeNull();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Delete mine.json' })));
  await waitFor(() => expect(screen.queryByRole('link', { name: 'Download mine.json' })).toBeNull());
  expect(deleted).toEqual(['/conversations/room-a/boards/brd_1/exports/ex1']);
  // The creator deletes the board and returns to the list.
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Delete this board' })));
  expect(await screen.findByText('No boards or notes yet.')).toBeTruthy();
  expect(deleted[1]).toBe('/conversations/room-a/boards/brd_1');
});

it('saves position drafts typed with pauses without a false conflict', async () => {
  const server = fakeBoardServer('board');
  server.apply('bob', 'b0', [{ op: 'set', id: 's1', kind: 'sticky', baseVersion: 0, data: { text: 'first', x: 40, y: 40 } }]);
  mockApi((method, path) => (path.includes('/exports') ? { status: 200, body: { exports: [] } } : undefined), server);
  renderTabs({ initialBoardId: 'brd_1' });
  fireEvent.keyDown(await screen.findByRole('button', { name: 'Sticky note: first' }), { key: 'Enter' });
  const conflictText = () => screen.queryByText(/Someone else changed this/);
  const pause = () => act(async () => void (await new Promise((r) => setTimeout(r, 700))));
  const x = screen.getByLabelText('X') as HTMLInputElement;
  // Nobody else is on the board: "1.0", a pause, "1.05" (stored as 1), then 7.
  fireEvent.focus(x);
  fireEvent.change(x, { target: { value: '1.0' } });
  await pause();
  expect(server.state()[0].data.x).toBe(1);
  expect(x.value).toBe('1.0');
  fireEvent.change(x, { target: { value: '1.05' } });
  await pause();
  expect(conflictText()).toBeNull();
  fireEvent.change(x, { target: { value: '7' } });
  fireEvent.blur(x);
  await waitFor(() => expect(server.state()[0].data.x).toBe(7));
  expect(conflictText()).toBeNull();
  // A clamped value, a pause, then an edit of it.
  const y = screen.getByLabelText('Y') as HTMLInputElement;
  fireEvent.focus(y);
  fireEvent.change(y, { target: { value: '999999' } });
  await pause();
  expect(server.state()[0].data.y).toBe(100000);
  fireEvent.change(y, { target: { value: '99999' } });
  fireEvent.blur(y);
  await waitFor(() => expect(server.state()[0].data.y).toBe(99999));
  expect(conflictText()).toBeNull();
  // The field shows the stored value once editing ends.
  await waitFor(() => expect(y.value).toBe('99999'));
}, 15_000);
