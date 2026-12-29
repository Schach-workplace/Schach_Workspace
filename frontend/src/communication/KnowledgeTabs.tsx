import { webEnv } from '@/webEnv';
// Connect 2.0 T048 (web): the "Files and boards" panel of a conversation and
// the linked knowledge cards under message bodies.
//
// Files: the room's shared files (shared/communication/channelFiles.ts),
// cached per server, company, user and room. Boards and notes: a list with
// create, and an editor over a BoardReplica (shared/communication/boards.ts)
// that shows local edits at once, flushes them debounced, polls for other
// people's changes while the board is open and visible, and is explicitly
// read-only when the server says the reader may not edit. Links carry IDs
// only; opening one always goes through the reader's own access to the
// source room (a 404 shows the neutral denied text).
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { ArrowLeft, Copy, FileDown, LayoutDashboard, Maximize, Minus, NotebookText, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { communicationRequest } from './api';
import {
  BLOCK_STYLES,
  BLOCK_STYLE_LABELS,
  BOARD_COLORS,
  BOARD_ELEMENT_LABELS,
  BOARD_LIMITS,
  DraftField,
  boardExportDownloadPath,
  boardExportPath,
  boardExportsPath,
  boardPath,
  canDeleteBoard,
  canDeleteExport,
  draftGuard,
  normaliseCoord,
  boardRefusalText,
  boardReplicas,
  boardTitleProblem,
  boardsPath,
  BOARD_LINK_DENIED_TEXT,
  newBoardKey,
  newElementId,
  type BlockStyle,
  type DraftNormalise,
  type Board,
  type BoardElement,
  type BoardElementData,
  type BoardElementKind,
  type BoardExport,
  type BoardKind,
  type BoardPermissions,
  type BoardReplica,
  type BoardTransport,
} from '../../../shared/communication/boards';
import {
  CHANNEL_FILE_KIND_LABELS,
  LINK_DENIED_TEXT,
  channelFileDownloadPath,
  channelFilesPath,
  channelFilesStore,
  filterChannelFiles,
  findKnowledgeLinks,
  formatFileSize,
  knowledgeLink,
  resolveFileLink,
  type ChannelFile,
  type ChannelFileKind,
  type ChannelFilesPage,
  type JsonGet,
  type KnowledgeLinkTarget,
  type LinkedFile,
} from '../../../shared/communication/channelFiles';
import './KnowledgeTabs.css';

// --- Transport ------------------------------------------------------------------

const apiBase = () => (webEnv.VITE_API_URL ?? '').replace(/\/$/, '');

/** The absolute URL of a path relative to /companies/{cid} (download links). */
export function companyURL(companyId: string, path: string) {
  return `${apiBase()}/api/companies/${encodeURIComponent(companyId)}${path}`;
}

/** A BoardTransport over fetch with the session cookie; a network failure is status 0. */
export function boardTransport(companyId: string): BoardTransport {
  return async (method, path, body) => {
    let response: Response;
    try {
      response = await fetch(companyURL(companyId, path), {
        method,
        credentials: 'include',
        headers: {
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      return { status: 0, body: null };
    }
    let parsed: unknown = null;
    try {
      parsed = await response.json();
    } catch {
      parsed = null; // empty or non-JSON answer (proxy)
    }
    return { status: response.status, body: parsed };
  };
}

function refusal(r: { status: number; body: any }, offline: string) {
  if (r.status === 0) return offline;
  return boardRefusalText(r.status, r.body?.error?.code, r.body?.error?.message);
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (!text || !navigator.clipboard) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const COPY_FAILED = 'Copying is not available in this browser.';
const LINK_COPIED = 'Link copied. Only people who can read this conversation can open it.';
const BOARD_DENIED_TEXT = BOARD_LINK_DENIED_TEXT;

function shortDate(value: string) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString();
}

/**
 * A local draft committed on blur, after a pause in typing and on unmount
 * (shared DraftField): only a draft that differs from what the field showed
 * when editing began is committed, with the element version from then, so
 * focusing and leaving a field never writes a stale copy over someone
 * else's change.
 */
function useDraft(
  value: string,
  version: number,
  commit: (next: string, focus: { value: string; version: number }) => void,
  delay = 800,
  normalise?: DraftNormalise,
) {
  const field = useRef<DraftField | null>(null);
  if (!field.current) field.current = new DraftField(value, version, normalise);
  const [draft, setDraft] = useState(value);
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => {
    // Someone else's change shows unless the reader is editing here.
    setDraft(field.current!.sync(value, version));
  }, [value, version]);
  const run = useCallback((c: ReturnType<DraftField['end']>) => {
    if (c) latest.current(c.value, c.focus);
  }, []);
  useEffect(
    () => () => {
      // Unmounting (the item was deselected, the panel closed) commits the
      // pending edit instead of dropping it.
      window.clearTimeout(timer.current);
      run(field.current!.end());
    },
    [run],
  );
  return {
    value: draft,
    onFocus: () => field.current!.begin(),
    onBlur: () => {
      window.clearTimeout(timer.current);
      run(field.current!.end());
      setDraft(field.current!.draft);
    },
    onChange: (e: { target: { value: string } }) => {
      field.current!.edit(e.target.value);
      setDraft(e.target.value);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        run(field.current!.pause());
        setDraft(field.current!.draft);
      }, delay);
    },
  };
}

const showText = (d: BoardElementData) => d.text ?? '';
const showX = (d: BoardElementData) => String(d.x ?? 0);
const showY = (d: BoardElementData) => String(d.y ?? 0);

// --- Panel -------------------------------------------------------------------------

export interface KnowledgeTabsProps {
  companyId: string;
  userId: string;
  conversationId: string;
  /** Opens this board of the conversation at once (a board link). */
  initialBoardId?: string;
  initialTab?: 'files' | 'boards';
  onOpenWhiteboard?: (boardId: string) => void;
  /** Injected in tests; defaults to fetch with the session cookie. */
  transport?: BoardTransport;
  flushDelay?: number;
  pollInterval?: number;
}

export default function KnowledgeTabs({
  companyId,
  userId,
  conversationId,
  initialBoardId = '',
  initialTab,
  onOpenWhiteboard,
  transport,
  flushDelay = 300,
  pollInterval = 2000,
}: KnowledgeTabsProps) {
  const id = useId();
  const [tab, setTab] = useState<'files' | 'boards'>(initialTab ?? (initialBoardId ? 'boards' : 'files'));
  const send = useMemo(() => transport ?? boardTransport(companyId), [transport, companyId]);
  const origin = window.location.origin;
  const tabs: Array<['files' | 'boards', string]> = [
    ['files', 'Files'],
    ['boards', 'Boards & notes'],
  ];
  return (
    <div className="knowledge-tabs">
      <div role="tablist" aria-label="Files and boards" className="knowledge-tablist">
        {tabs.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            id={`${id}-${value}-tab`}
            aria-selected={tab === value}
            aria-controls={`${id}-${value}-panel`}
            className="knowledge-tab"
            onClick={() => setTab(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-${tab}-panel`} aria-labelledby={`${id}-${tab}-tab`} className="knowledge-panel">
        {tab === 'files' ? (
          <FilesTab companyId={companyId} userId={userId} conversationId={conversationId} origin={origin} />
        ) : (
          <BoardsTab
            companyId={companyId}
            userId={userId}
            conversationId={conversationId}
            origin={origin}
            transport={send}
            initialBoardId={initialBoardId}
            onOpenWhiteboard={onOpenWhiteboard}
            flushDelay={flushDelay}
            pollInterval={pollInterval}
          />
        )}
      </div>
    </div>
  );
}

// --- Files -------------------------------------------------------------------------

function filesErrorText(e: unknown) {
  const status = (e as { status?: number })?.status;
  if (status === 404 || status === 403) return 'The files of this conversation are not available to you.';
  if (status === 0) return 'Files could not be loaded. Check the connection and try again.';
  return (e as Error)?.message || 'Files could not be loaded. Try again.';
}

function FilesTab({
  companyId,
  userId,
  conversationId,
  origin,
}: {
  companyId: string;
  userId: string;
  conversationId: string;
  origin: string;
}) {
  const id = useId();
  const key = channelFilesStore.key(origin, companyId, userId, conversationId);
  const [page, setPage] = useState<ChannelFilesPage | undefined>(() => channelFilesStore.get(key));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [kind, setKind] = useState<ChannelFileKind | 'all'>('all');
  const [query, setQuery] = useState('');
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    let current = true;
    setPage(channelFilesStore.get(key));
    setLoading(true);
    setError('');
    communicationRequest<ChannelFilesPage>(companyId, channelFilesPath(conversationId))
      .then((p) => {
        if (!current) return;
        channelFilesStore.set(key, { files: p.files ?? [], nextCursor: p.nextCursor });
        setPage(channelFilesStore.get(key));
      })
      .catch((e) => current && setError(filesErrorText(e)))
      .finally(() => current && setLoading(false));
    return () => {
      current = false;
    };
  }, [key, companyId, conversationId]);
  function loadMore() {
    const cursor = page?.nextCursor;
    if (!cursor || loading) return;
    setLoading(true);
    setError('');
    communicationRequest<ChannelFilesPage>(companyId, channelFilesPath(conversationId, cursor))
      .then((p) => {
        if (!live.current) return;
        channelFilesStore.append(key, { files: p.files ?? [], nextCursor: p.nextCursor });
        setPage(channelFilesStore.get(key));
      })
      .catch((e) => live.current && setError(filesErrorText(e)))
      .finally(() => live.current && setLoading(false));
  }
  async function copyLink(f: ChannelFile) {
    const link = knowledgeLink(origin, companyId, { kind: 'file', conversationId, mediaId: f.id });
    const ok = await copyText(link);
    if (live.current) setNotice(ok ? LINK_COPIED : COPY_FAILED);
  }
  const files = page?.files ?? [];
  const shown = filterChannelFiles(files, kind, query);
  return (
    <section className="knowledge-files" aria-label="Shared files">
      <div className="knowledge-filters">
        <label htmlFor={id + '-q'}>
          Search files
          <Input id={id + '-q'} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="File name" />
        </label>
        <label htmlFor={id + '-kind'}>
          Type
          <select id={id + '-kind'} value={kind} onChange={(e) => setKind(e.target.value as ChannelFileKind | 'all')}>
            <option value="all">All files</option>
            {(Object.keys(CHANNEL_FILE_KIND_LABELS) as ChannelFileKind[]).map((k) => (
              <option key={k} value={k}>
                {CHANNEL_FILE_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && (
        <p className="knowledge-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="knowledge-notice" role="status">
          {notice}
        </p>
      )}
      {!page && loading && <p className="knowledge-muted">Loading files…</p>}
      {page && !files.length && !loading && <p className="knowledge-muted">No files have been shared here yet.</p>}
      {!!files.length && !shown.length && <p className="knowledge-muted">No files match.</p>}
      {!!shown.length && (
        <ul className="knowledge-list" aria-label="Files">
          {shown.map((f) => (
            <li key={f.id} className="knowledge-row">
              <FileDown size={18} aria-hidden="true" />
              <div className="knowledge-row-copy">
                <strong>{f.fileName}</strong>
                <small>
                  {CHANNEL_FILE_KIND_LABELS[f.kind] ?? 'File'} · {formatFileSize(f.size)}
                  {shortDate(f.createdAt) && (
                    <>
                      {' · '}
                      <time dateTime={f.createdAt}>{shortDate(f.createdAt)}</time>
                    </>
                  )}
                </small>
              </div>
              {f.state === 'unavailable' ? (
                <span className="knowledge-muted">Unavailable</span>
              ) : (
                <a
                  className="knowledge-link"
                  href={companyURL(companyId, channelFileDownloadPath(conversationId, f.id))}
                  aria-label={`Download ${f.fileName}`}
                >
                  Download
                </a>
              )}
              <Button type="button" className="knowledge-icon" aria-label={`Copy link to ${f.fileName}`} onClick={() => void copyLink(f)}>
                <Copy size={16} />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {page?.nextCursor && (
        <Button type="button" className="knowledge-more" disabled={loading} onClick={loadMore}>
          {loading ? 'Loading…' : 'Load more'}
        </Button>
      )}
    </section>
  );
}

// --- Boards list ---------------------------------------------------------------------

interface BoardsTabProps {
  companyId: string;
  userId: string;
  conversationId: string;
  origin: string;
  transport: BoardTransport;
  initialBoardId: string;
  onOpenWhiteboard?: (boardId: string) => void;
  flushDelay: number;
  pollInterval: number;
}

function BoardsTab(props: BoardsTabProps) {
  const { companyId, conversationId, origin, transport, initialBoardId, onOpenWhiteboard } = props;
  const id = useId();
  const [boards, setBoards] = useState<Board[] | null>(null);
  const [permissions, setPermissions] = useState<BoardPermissions>({ edit: false, export: false });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [openId, setOpenId] = useState(initialBoardId);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<BoardKind>('board');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  // One key per create attempt: a retry after a lost answer creates once.
  const createKey = useRef(newBoardKey());
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const load = useCallback(async () => {
    const r = await transport('GET', boardsPath(conversationId));
    if (!live.current) return;
    if (r.status === 200) {
      setBoards(r.body?.boards ?? []);
      setPermissions(r.body?.permissions ?? { edit: false, export: false });
      setError('');
    } else {
      setError(refusal(r, 'Boards could not be loaded. Check the connection and try again.'));
    }
  }, [transport, conversationId]);
  useEffect(() => {
    if (!openId) void load();
  }, [openId, load]);
  async function create() {
    const p = boardTitleProblem(title);
    setProblem(p);
    if (p || busy) return;
    setBusy(true);
    const r = await transport('POST', boardsPath(conversationId), {
      clientBoardId: createKey.current,
      kind,
      title: title.trim(),
    });
    if (!live.current) return;
    setBusy(false);
    if ((r.status === 200 || r.status === 201) && r.body?.board) {
      const board = r.body.board as Board;
      createKey.current = newBoardKey();
      setTitle('');
      setBoards((prev) => [board, ...(prev ?? []).filter((b) => b.id !== board.id)]);
      open(board);
    } else {
      setProblem(refusal(r, 'The board could not be created. Check the connection and try again.'));
    }
  }
  function open(board: Board) {
    if (board.kind === 'board' && onOpenWhiteboard) onOpenWhiteboard(board.id);
    else setOpenId(board.id);
  }
  async function copyLink(board: Board) {
    const ok = await copyText(knowledgeLink(origin, companyId, { kind: 'board', conversationId, boardId: board.id }));
    if (live.current) setNotice(ok ? LINK_COPIED : COPY_FAILED);
  }
  if (openId) return <BoardEditor {...props} boardId={openId} onBack={() => setOpenId('')} />;
  return (
    <section className="knowledge-boards" aria-label="Boards and notes">
      {error && (
        <p className="knowledge-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="knowledge-notice" role="status">
          {notice}
        </p>
      )}
      {permissions.edit ? (
        <form
          className="knowledge-create"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <label htmlFor={id + '-title'}>
            Title
            <Input
              id={id + '-title'}
              value={title}
              maxLength={BOARD_LIMITS.titleRunes * 2}
              aria-invalid={!!problem}
              aria-describedby={problem ? id + '-problem' : undefined}
              onChange={(e) => {
                setTitle(e.target.value);
                setProblem('');
              }}
            />
          </label>
          <label htmlFor={id + '-kind'}>
            Type
            <select id={id + '-kind'} value={kind} onChange={(e) => setKind(e.target.value as BoardKind)}>
              <option value="board">Whiteboard</option>
              <option value="notes">Notes</option>
            </select>
          </label>
          <Button type="submit" disabled={busy}>
            <Plus size={16} aria-hidden="true" /> {busy ? 'Creating…' : 'Create'}
          </Button>
          {problem && (
            <p className="knowledge-error" id={id + '-problem'} role="alert">
              {problem}
            </p>
          )}
        </form>
      ) : (
        boards && <p className="knowledge-muted">You can open the boards here but not create new ones.</p>
      )}
      {!boards && !error && <p className="knowledge-muted">Loading boards…</p>}
      {boards && !boards.length && <p className="knowledge-muted">No boards or notes yet.</p>}
      {!!boards?.length && (
        <ul className="knowledge-list" aria-label="Boards">
          {boards.map((b) => (
            <li key={b.id} className="knowledge-row">
              {b.kind === 'notes' ? <NotebookText size={18} aria-hidden="true" /> : <LayoutDashboard size={18} aria-hidden="true" />}
              <button type="button" className="knowledge-row-copy knowledge-open" onClick={() => open(b)} aria-label={`Open ${b.title}`}>
                <strong>{b.title}</strong>
                <small>
                  {b.kind === 'notes' ? 'Notes' : 'Whiteboard'} · {b.elementCount} {b.elementCount === 1 ? 'item' : 'items'}
                  {shortDate(b.updatedAt) && ` · ${shortDate(b.updatedAt)}`}
                </small>
              </button>
              <Button type="button" className="knowledge-icon" aria-label={`Copy link to ${b.title}`} onClick={() => void copyLink(b)}>
                <Copy size={16} />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// --- Board editor ----------------------------------------------------------------------

function syncText(r: BoardReplica) {
  if (r.state === 'denied') return 'Not available';
  if (r.state === 'offline') return 'Offline – changes will be sent';
  if (r.state === 'saving' || r.hasUnsaved) return 'Saving…';
  if (!r.loaded) return 'Loading…';
  return 'Saved';
}

type Change = (fn: () => void) => boolean;

export function BoardWorkspace({
  companyId,
  userId,
  conversationId,
  boardId,
  allowOpen = true,
  showExports = false,
  onBack,
}: {
  companyId: string;
  userId: string;
  conversationId: string;
  boardId: string;
  allowOpen?: boolean;
  showExports?: boolean;
  onBack: () => void;
}) {
  const workspace = useRef<HTMLElement>(null);
  const transport = useMemo(() => boardTransport(companyId), [companyId]);
  useLayoutEffect(() => workspace.current?.focus(), []);
  return (
    <section ref={workspace} className="board-workspace" aria-label="Board workspace" tabIndex={-1}>
      {allowOpen ? (
        <BoardEditor
          companyId={companyId}
          userId={userId}
          conversationId={conversationId}
          boardId={boardId}
          origin={window.location.origin}
          transport={transport}
          flushDelay={300}
          pollInterval={2000}
          workspace
          initialExportsOpen={showExports}
          onBack={onBack}
        />
      ) : (
        <div className="board-workspace-denied">
          <Button type="button" onClick={onBack}>Back to chat</Button>
          <p className="knowledge-error" role="alert">{BOARD_DENIED_TEXT}</p>
        </div>
      )}
    </section>
  );
}

function BoardEditor({
  companyId,
  userId,
  conversationId,
  boardId,
  origin,
  transport,
  flushDelay,
  pollInterval,
  onBack,
  workspace = false,
  initialExportsOpen = false,
}: Omit<BoardsTabProps, 'initialBoardId' | 'onOpenWhiteboard'> & {
  boardId: string;
  onBack: () => void;
  workspace?: boolean;
  initialExportsOpen?: boolean;
}) {
  const replica = useMemo(
    () => boardReplicas.get(boardReplicas.key(origin, companyId, userId, conversationId, boardId), conversationId, boardId),
    [origin, companyId, userId, conversationId, boardId],
  );
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [localError, setLocalError] = useState('');
  const [notice, setNotice] = useState('');
  const [exportsOpen, setExportsOpen] = useState(initialExportsOpen);
  const exportsId = useId();
  const flushTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const off = replica.subscribe(rerender);
    return () => {
      off();
    };
  }, [replica]);
  useEffect(() => {
    let live = true;
    let polling = false;
    void replica.open(transport).then((ok) => {
      if (live && ok && replica.hasUnsaved) void replica.flush(transport);
    });
    const tick = async () => {
      if (polling || document.visibilityState === 'hidden') return;
      polling = true;
      try {
        await replica.poll(transport);
        if (live && replica.hasUnsaved) await replica.flush(transport);
      } finally {
        polling = false;
      }
    };
    const timer = window.setInterval(() => void tick(), pollInterval);
    const online = () => void replica.flush(transport).then(() => tick());
    const visible = () => {
      if (document.visibilityState === 'visible') void tick();
    };
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', visible);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', visible);
      window.clearTimeout(flushTimer.current);
      // Unsent edits leave with the panel: send them now (they stay in the
      // scoped replica if the server cannot be reached).
      if (replica.hasUnsaved) void replica.flush(transport);
    };
  }, [replica, transport, pollInterval]);
  const change: Change = useCallback(
    (fn) => {
      try {
        fn();
      } catch (e) {
        setLocalError((e as Error).message || 'That change is not possible.');
        return false;
      }
      setLocalError('');
      window.clearTimeout(flushTimer.current);
      flushTimer.current = window.setTimeout(() => void replica.flush(transport), flushDelay);
      return true;
    },
    [replica, transport, flushDelay],
  );
  async function copyLink() {
    const ok = await copyText(knowledgeLink(origin, companyId, { kind: 'board', conversationId, boardId }));
    setNotice(ok ? LINK_COPIED : COPY_FAILED);
  }
  const board = replica.board;
  const denied = replica.state === 'denied';
  const editable = replica.loaded && replica.permissions.edit && !denied;
  const error = localError || replica.error;
  const [deleting, setDeleting] = useState(false);
  async function deleteBoard() {
    if (!board || deleting || !window.confirm(`Delete "${board.title}" for everyone in this conversation? Its exports are deleted too.`)) return;
    setDeleting(true);
    const r = await transport('DELETE', boardPath(conversationId, boardId));
    setDeleting(false);
    if (r.status === 200) {
      replica.reset();
      onBack();
    } else {
      setLocalError(refusal(r, 'The board could not be deleted. Check the connection and try again.'));
    }
  }
  return (
    <section className="knowledge-editor" aria-label={board ? board.title : 'Board'}>
      <header className="knowledge-editor-head">
        <Button type="button" className="knowledge-icon" aria-label={workspace ? 'Back to chat' : 'All boards'} onClick={onBack}>
          <ArrowLeft size={18} aria-hidden="true" />
        </Button>
        <div className="knowledge-row-copy">
          {workspace ? <h2>{board?.title ?? 'Board'}</h2> : <strong>{board?.title ?? 'Board'}</strong>}
          <small>{board ? (board.kind === 'notes' ? 'Notes' : 'Whiteboard') : ''}</small>
        </div>
        <span className={'knowledge-sync knowledge-sync-' + replica.state} role="status">
          {syncText(replica)}
        </span>
        {workspace && board && !denied && (
          <Button type="button" className="knowledge-icon" aria-label="Board exports" aria-expanded={exportsOpen}
            aria-controls={exportsOpen ? exportsId : undefined} onClick={() => setExportsOpen((open) => !open)}>
            <FileDown size={17} aria-hidden="true" />
          </Button>
        )}
        {!denied && (
          <Button type="button" className="knowledge-icon" aria-label="Copy link to this board" onClick={() => void copyLink()}>
            <Copy size={16} />
          </Button>
        )}
        {!denied && board && canDeleteBoard(board, replica.permissions, userId) && (
          <Button type="button" className="knowledge-icon" aria-label="Delete this board" disabled={deleting} onClick={() => void deleteBoard()}>
            <Trash2 size={16} />
          </Button>
        )}
      </header>
      {error && (
        <div className="knowledge-error" role="alert">
          <p>{error}</p>
          {replica.conflict && !localError && (
            <div className="knowledge-toolbar">
              {!replica.conflict.deleted && (
                <Button type="button" onClick={() => change(() => replica.keepMine())}>
                  Use my version
                </Button>
              )}
              <Button type="button" onClick={() => replica.dismissConflict()}>
                {replica.conflict.deleted ? 'OK' : 'Keep theirs'}
              </Button>
            </div>
          )}
        </div>
      )}
      {notice && (
        <p className="knowledge-notice" role="status">
          {notice}
        </p>
      )}
      {replica.loaded && !editable && !denied && (
        <p className="knowledge-readonly" role="note">
          Read-only: you can view this board but not change it.
        </p>
      )}
      {replica.loaded && !denied && board && (
        <>
          {workspace && exportsOpen && (
            <div className="board-workspace-exports" id={exportsId}>
              <BoardExports userId={userId} replica={replica} transport={transport} companyId={companyId}
                conversationId={conversationId} boardId={boardId} origin={origin} />
            </div>
          )}
          {board.kind === 'notes' ? (
            <NotesBlocks replica={replica} editable={editable} change={change} />
          ) : (
            <BoardCanvas replica={replica} editable={editable} change={change} workspace={workspace} />
          )}
          {!workspace && <BoardExports
            userId={userId}
            replica={replica}
            transport={transport}
            companyId={companyId}
            conversationId={conversationId}
            boardId={boardId}
            origin={origin}
          />}
        </>
      )}
    </section>
  );
}

// --- Whiteboard canvas -----------------------------------------------------------------

const CANVAS = { width: 1600, height: 1000 };
const NEW_SIZES: Record<string, { w: number; h: number; color: string }> = {
  sticky: { w: 160, h: 120, color: 'yellow' },
  text: { w: 200, h: 48, color: 'gray' },
  rect: { w: 160, h: 100, color: 'blue' },
  ellipse: { w: 140, h: 100, color: 'green' },
};
const COLOR_VALUES: Record<string, { fill: string; stroke: string }> = {
  yellow: { fill: '#fef3c7', stroke: '#d97706' },
  orange: { fill: '#ffedd5', stroke: '#ea580c' },
  red: { fill: '#fee2e2', stroke: '#dc2626' },
  pink: { fill: '#fce7f3', stroke: '#db2777' },
  purple: { fill: '#ede9fe', stroke: '#7c3aed' },
  blue: { fill: '#dbeafe', stroke: '#2563eb' },
  green: { fill: '#dcfce7', stroke: '#16a34a' },
  gray: { fill: '#f3f4f6', stroke: '#4b5563' },
};
const colorOf = (c?: string) => (c && COLOR_VALUES[c]) || (c && /^#[0-9a-f]{6}$/i.test(c) ? { fill: c + '33', stroke: c } : COLOR_VALUES.gray);
const clampCoord = (n: number) => Math.round(Math.max(-BOARD_LIMITS.coord, Math.min(BOARD_LIMITS.coord, n)));
const ADDABLE: BoardElementKind[] = ['sticky', 'text', 'rect', 'ellipse'];

function elementLabel(e: BoardElement) {
  const text = (e.data.text ?? '').trim();
  return `${BOARD_ELEMENT_LABELS[e.kind]}${text ? `: ${text.slice(0, 60)}` : ''}`;
}

function boardExtent(elements: BoardElement[]) {
  let left = 0;
  let top = 0;
  let right = CANVAS.width;
  let bottom = CANVAS.height;
  function include(x: number, y: number) {
    left = Math.min(left, x - 24);
    top = Math.min(top, y - 24);
    right = Math.max(right, x + 24);
    bottom = Math.max(bottom, y + 24);
  }
  for (const { data, kind } of elements) {
    const x = data.x ?? 0;
    const y = data.y ?? 0;
    include(x, y);
    if (kind === 'line') {
      const points = data.points ?? [];
      for (let i = 0; i + 1 < points.length; i += 2) include(x + points[i], y + points[i + 1]);
    } else {
      include(x + (data.w ?? 120), y + (data.h ?? 80));
    }
  }
  return { left, top, width: right - left, height: bottom - top };
}

function BoardCanvas({
  replica,
  editable,
  change,
  workspace = false,
}: {
  replica: BoardReplica;
  editable: boolean;
  change: Change;
  workspace?: boolean;
}) {
  const elements = replica.view();
  const [selected, setSelected] = useState('');
  const [zoom, setZoom] = useState(1);
  const viewport = useRef<HTMLDivElement>(null);
  const zoomPosition = useRef<{ left: number; top: number } | null>(null);
  const bounds = workspace ? boardExtent(elements) : { ...CANVAS, left: 0, top: 0 };
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const start = useRef<{
    id: string;
    px: number;
    py: number;
    x: number;
    y: number;
    moved: boolean;
  } | null>(null);
  const current = elements.find((e) => e.id === selected);
  useLayoutEffect(() => {
    if (zoomPosition.current) viewport.current?.scrollTo(zoomPosition.current);
    zoomPosition.current = null;
  }, [zoom]);
  function zoomBy(factor: number) {
    const view = viewport.current;
    if (!view) return;
    const next = Math.min(2.5, Math.max(0.05, zoom * factor));
    if (next === zoom) return;
    const x = view.clientWidth / 2;
    const y = view.clientHeight / 2;
    zoomPosition.current = {
      left: ((view.scrollLeft + x) * next) / zoom - x,
      top: ((view.scrollTop + y) * next) / zoom - y,
    };
    setZoom(next);
  }
  function fitBoard() {
    const view = viewport.current;
    if (!view) return;
    const next = Math.min(1, view.clientWidth / bounds.width, view.clientHeight / bounds.height);
    if (next <= 0) return;
    const origin = { left: 0, top: 0 };
    if (next === zoom) view.scrollTo(origin);
    else {
      zoomPosition.current = origin;
      setZoom(next);
    }
  }
  function add(kind: BoardElementKind) {
    const n = elements.length % 12;
    const size = NEW_SIZES[kind];
    const id = newElementId();
    const view = viewport.current;
    const x =
      workspace && view
        ? clampCoord(
            bounds.left +
              (view.scrollLeft + view.clientWidth / 2) / zoom -
              size.w / 2 +
              (n % 5) * 8,
          )
        : 40 + n * 24;
    const y =
      workspace && view
        ? clampCoord(
            bounds.top + (view.scrollTop + view.clientHeight / 2) / zoom - size.h / 2 + (n % 5) * 8,
          )
        : 40 + n * 24;
    if (
      change(() =>
        replica.insert(id, kind, { x, y, w: size.w, h: size.h, text: '', color: size.color }),
      )
    )
      setSelected(id);
  }
  function move(e: BoardElement, x: number, y: number) {
    change(() => replica.set(e.id, { x: clampCoord(x), y: clampCoord(y) }));
  }
  function onKey(e: KeyboardEvent<HTMLDivElement>, el: BoardElement) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSelected(el.id);
      return;
    }
    if (!editable) return;
    const step = e.shiftKey ? 50 : 10;
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (delta[e.key]) {
      e.preventDefault();
      setSelected(el.id);
      move(el, (el.data.x ?? 0) + delta[e.key][0], (el.data.y ?? 0) + delta[e.key][1]);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      if (change(() => replica.remove(el.id))) setSelected('');
    }
  }
  function onPointerDown(e: PointerEvent<HTMLDivElement>, el: BoardElement) {
    setSelected(el.id);
    if (!editable || e.button !== 0) return;
    start.current = {
      id: el.id,
      px: e.clientX,
      py: e.clientY,
      x: el.data.x ?? 0,
      y: el.data.y ?? 0,
      moved: false,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const s = start.current;
    if (!s) return;
    const dx = e.clientX - s.px;
    const dy = e.clientY - s.py;
    if (!s.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    s.moved = true;
    setDrag({ id: s.id, x: s.x + dx / zoom, y: s.y + dy / zoom });
  }
  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    const s = start.current;
    start.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    if (!s?.moved) return;
    const el = replica.element(s.id);
    setDrag(null);
    if (el) move(el, s.x + (e.clientX - s.px) / zoom, s.y + (e.clientY - s.py) / zoom);
  }
  return (
    <div className="knowledge-board">
      {(editable || workspace) && (
        <div className="knowledge-board-tools">
          {editable && (
            <div className="knowledge-toolbar" role="toolbar" aria-label="Add to board">
              {ADDABLE.map((k) => (
                <Button key={k} type="button" onClick={() => add(k)}>
                  <Plus size={15} aria-hidden="true" /> Add {BOARD_ELEMENT_LABELS[k].toLowerCase()}
                </Button>
              ))}
            </div>
          )}
          {workspace && (
            <div className="knowledge-board-zoom" role="group" aria-label="Board zoom">
              <Button
                type="button"
                aria-label="Zoom out"
                disabled={zoom <= 0.05}
                onClick={() => zoomBy(0.8)}
              >
                <Minus size={17} aria-hidden="true" />
              </Button>
              <output aria-label="Zoom level">{Math.max(1, Math.round(zoom * 100))}%</output>
              <Button
                type="button"
                aria-label="Zoom in"
                disabled={zoom >= 2.5}
                onClick={() => zoomBy(1.25)}
              >
                <Plus size={17} aria-hidden="true" />
              </Button>
              <Button type="button" onClick={fitBoard}>
                <Maximize size={16} aria-hidden="true" /> Fit board
              </Button>
            </div>
          )}
        </div>
      )}
      <div className="knowledge-board-stage">
        <div
          ref={viewport}
          className="knowledge-canvas-scroll"
          tabIndex={workspace ? 0 : undefined}
          role={workspace ? 'region' : undefined}
          aria-label={workspace ? 'Whiteboard viewport' : undefined}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setSelected('');
          }}
        >
          <div
            className="knowledge-canvas-size"
            style={{ width: bounds.width * zoom, height: bounds.height * zoom }}
          >
            <div
              className="knowledge-canvas"
              role="group"
              aria-label="Board canvas"
              style={{
                width: bounds.width,
                height: bounds.height,
                transform: workspace ? `scale(${zoom})` : undefined,
              }}
              onPointerDown={(e) => {
                if (e.target === e.currentTarget) setSelected('');
              }}
            >
              {!elements.length && (
                <p className="knowledge-muted knowledge-canvas-empty">This board is empty.</p>
              )}
              {elements.map((el) => {
                const pos = drag?.id === el.id ? drag : { x: el.data.x ?? 0, y: el.data.y ?? 0 };
                const color = colorOf(el.data.color);
                if (el.kind === 'line') {
                  const pts = el.data.points ?? [];
                  const pairs: string[] = [];
                  for (let i = 0; i + 1 < pts.length; i += 2) pairs.push(`${pts[i]},${pts[i + 1]}`);
                  return (
                    <svg
                      key={el.id}
                      className="knowledge-line"
                      role="img"
                      aria-label={BOARD_ELEMENT_LABELS.line}
                      style={{ left: pos.x - bounds.left, top: pos.y - bounds.top }}
                      width={1}
                      height={1}
                      onClick={() => setSelected(el.id)}
                    >
                      <polyline
                        points={pairs.join(' ')}
                        fill="none"
                        stroke={color.stroke}
                        strokeWidth={3}
                      />
                    </svg>
                  );
                }
                return (
                  <div
                    key={el.id}
                    role="button"
                    tabIndex={0}
                    aria-label={elementLabel(el)}
                    aria-pressed={selected === el.id}
                    className={
                      `knowledge-el knowledge-el-${el.kind}` +
                      (selected === el.id ? ' is-selected' : '') +
                      (editable ? ' is-editable' : '')
                    }
                    style={{
                      left: pos.x - bounds.left,
                      top: pos.y - bounds.top,
                      width: el.data.w ?? 120,
                      height: el.data.h ?? 80,
                      background: el.kind === 'text' ? 'transparent' : color.fill,
                      borderColor: color.stroke,
                    }}
                    onKeyDown={(e) => onKey(e, el)}
                    onPointerDown={(e) => onPointerDown(e, el)}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={() => {
                      start.current = null;
                      setDrag(null);
                    }}
                  >
                    <span>{el.data.text}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        {current && editable && (
          <ElementInspector
            key={current.id}
            element={current}
            replica={replica}
            change={change}
            onDeleted={() => setSelected('')}
          />
        )}
      </div>
      {editable && (
        <p className="knowledge-muted">
          Tip: select an item and use the arrow keys to move it, Delete to remove it.
        </p>
      )}
    </div>
  );
}

function ElementInspector({
  element,
  replica,
  change,
  onDeleted,
}: {
  element: BoardElement;
  replica: BoardReplica;
  change: Change;
  onDeleted: () => void;
}) {
  const id = useId();
  const label = BOARD_ELEMENT_LABELS[element.kind];
  const text = useDraft(showText(element.data), element.version, (next, focus) =>
    change(() => replica.commitDraft(element.id, { text: next }, draftGuard({ value: next, focus }, showText))),
  );
  const coord = (key: 'x' | 'y', show: (d: BoardElementData) => string) => (v: string, focus: { value: string; version: number }) =>
    change(() => replica.commitDraft(element.id, { [key]: Number(v) }, draftGuard({ value: v, focus }, show)));
  const x = useDraft(showX(element.data), element.version, coord('x', showX), 600, normaliseCoord);
  const y = useDraft(showY(element.data), element.version, coord('y', showY), 600, normaliseCoord);
  const color = element.data.color ?? '';
  const colors: string[] = [...BOARD_COLORS];
  if (color && !colors.includes(color)) colors.push(color);
  return (
    <div className="knowledge-inspector" role="group" aria-label={`Edit ${label.toLowerCase()}`}>
      {element.kind !== 'line' && (
        <label htmlFor={id + '-text'}>
          Text
          <Textarea id={id + '-text'} rows={3} maxLength={BOARD_LIMITS.textRunes} {...text} />
        </label>
      )}
      <label htmlFor={id + '-color'}>
        Color
        <select
          id={id + '-color'}
          value={color}
          onChange={(e) => change(() => replica.set(element.id, { color: e.target.value }))}
        >
          {!color && <option value="">Default</option>}
          {colors.map((c) => (
            <option key={c} value={c}>
              {c[0].toUpperCase() + c.slice(1)}
            </option>
          ))}
        </select>
      </label>
      <label htmlFor={id + '-x'}>
        X
        <Input id={id + '-x'} type="number" step={10} {...x} />
      </label>
      <label htmlFor={id + '-y'}>
        Y
        <Input id={id + '-y'} type="number" step={10} {...y} />
      </label>
      <Button
        type="button"
        className="knowledge-danger"
        onClick={() => {
          if (change(() => replica.remove(element.id))) onDeleted();
        }}
      >
        <Trash2 size={15} aria-hidden="true" /> Delete {label.toLowerCase()}
      </Button>
    </div>
  );
}

// --- Notes -----------------------------------------------------------------------------

function NotesBlocks({ replica, editable, change }: { replica: BoardReplica; editable: boolean; change: Change }) {
  const blocks = replica.view().filter((e) => e.kind === 'block');
  const [focusId, setFocusId] = useState('');
  function insertAfter(index: number) {
    // Ties of concurrent inserts and long keys are respaced (orderAt).
    const id = newElementId();
    if (change(() => replica.insert(id, 'block', { style: 'p', text: '' }, index < 0 ? Number.POSITIVE_INFINITY : index + 1))) setFocusId(id);
  }
  let number = 0;
  return (
    <div className="knowledge-notes">
      {!blocks.length && <p className="knowledge-muted">These notes are empty.</p>}
      <ol className="knowledge-blocks" aria-label="Note blocks">
        {blocks.map((b, i) => {
          number = b.data.style === 'number' ? number + 1 : 0;
          return (
            <li key={b.id} className={'knowledge-block knowledge-block-' + (b.data.style ?? 'p')}>
              {editable ? (
                <BlockEditor
                  block={b}
                  index={i}
                  replica={replica}
                  change={change}
                  autoFocus={focusId === b.id}
                  onInsertAfter={() => insertAfter(i)}
                />
              ) : (
                <BlockView block={b} number={number} />
              )}
            </li>
          );
        })}
      </ol>
      {editable && (
        <Button type="button" onClick={() => insertAfter(-1)}>
          <Plus size={15} aria-hidden="true" /> Add block
        </Button>
      )}
    </div>
  );
}

function BlockView({ block, number }: { block: BoardElement; number: number }) {
  const style = block.data.style ?? 'p';
  const text = block.data.text ?? '';
  if (style === 'todo')
    return (
      <label className="knowledge-todo">
        <input type="checkbox" checked={!!block.data.checked} disabled readOnly /> <span>{text}</span>
      </label>
    );
  if (style === 'h1') return <h3 className="knowledge-h1">{text}</h3>;
  if (style === 'h2') return <h4 className="knowledge-h2">{text}</h4>;
  if (style === 'h3') return <h5 className="knowledge-h3">{text}</h5>;
  if (style === 'quote') return <blockquote>{text}</blockquote>;
  if (style === 'code') return <pre>{text}</pre>;
  if (style === 'bullet') return <p>• {text}</p>;
  if (style === 'number') return <p>{number}. {text}</p>;
  return <p>{text}</p>;
}

function BlockEditor({
  block,
  index,
  replica,
  change,
  autoFocus,
  onInsertAfter,
}: {
  block: BoardElement;
  index: number;
  replica: BoardReplica;
  change: Change;
  autoFocus: boolean;
  onInsertAfter: () => void;
}) {
  const n = index + 1;
  const style = block.data.style ?? 'p';
  const text = useDraft(
    showText(block.data),
    block.version,
    (next, focus) => change(() => replica.commitDraft(block.id, { text: next }, draftGuard({ value: next, focus }, showText))),
    600,
  );
  return (
    <div className="knowledge-block-edit">
      <select
        aria-label={`Style of block ${n}`}
        value={style}
        onChange={(e) => change(() => replica.set(block.id, { style: e.target.value as BlockStyle }))}
      >
        {BLOCK_STYLES.map((s) => (
          <option key={s} value={s}>
            {BLOCK_STYLE_LABELS[s]}
          </option>
        ))}
      </select>
      {style === 'todo' && (
        <input
          type="checkbox"
          aria-label={`Done: block ${n}`}
          checked={!!block.data.checked}
          onChange={() => change(() => replica.set(block.id, { checked: !block.data.checked }))}
        />
      )}
      <Textarea
        aria-label={`Block ${n} text`}
        rows={style === 'code' ? 4 : 1}
        autoFocus={autoFocus}
        maxLength={BOARD_LIMITS.textRunes}
        className={'knowledge-block-text knowledge-block-text-' + style}
        {...text}
      />
      <Button type="button" className="knowledge-icon" aria-label={`Add block after block ${n}`} onClick={onInsertAfter}>
        <Plus size={15} />
      </Button>
      <Button type="button" className="knowledge-icon" aria-label={`Delete block ${n}`} onClick={() => change(() => replica.remove(block.id))}>
        <Trash2 size={15} />
      </Button>
    </div>
  );
}

// --- Exports -----------------------------------------------------------------------------

function BoardExports({
  userId,
  replica,
  transport,
  companyId,
  conversationId,
  boardId,
  origin,
}: {
  userId: string;
  replica: BoardReplica;
  transport: BoardTransport;
  companyId: string;
  conversationId: string;
  boardId: string;
  origin: string;
}) {
  const [exports, setExports] = useState<BoardExport[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    void transport('GET', boardExportsPath(conversationId, boardId)).then((r) => {
      if (live.current && r.status === 200) setExports(r.body?.exports ?? []);
    });
    return () => {
      live.current = false;
    };
  }, [transport, conversationId, boardId]);
  async function create(format: 'json' | 'markdown') {
    if (busy) return;
    setBusy(format);
    setError('');
    // The export reads the server's board: send this user's edits first.
    if (replica.hasUnsaved) await replica.flush(transport);
    const r = await transport('POST', boardExportsPath(conversationId, boardId), { format });
    if (!live.current) return;
    setBusy('');
    if ((r.status === 200 || r.status === 201) && r.body?.export) {
      const created = r.body.export as BoardExport;
      setExports((prev) => [created, ...prev.filter((x) => x.id !== created.id)]);
    } else {
      setError(refusal(r, 'The export could not be requested. Check the connection and try again.'));
    }
  }
  async function remove(x: BoardExport) {
    if (busy || !window.confirm(`Delete the export "${x.fileName}"?`)) return;
    setBusy('delete');
    setError('');
    const r = await transport('DELETE', boardExportPath(conversationId, boardId, x.id));
    if (!live.current) return;
    setBusy('');
    if (r.status === 200 || r.status === 404) setExports((prev) => prev.filter((e) => e.id !== x.id));
    else setError(refusal(r, 'The export could not be deleted. Check the connection and try again.'));
  }
  async function copyLink(x: BoardExport) {
    const ok = await copyText(knowledgeLink(origin, companyId, { kind: 'export', conversationId, boardId, exportId: x.id }));
    if (live.current) setNotice(ok ? LINK_COPIED : COPY_FAILED);
  }
  if (!replica.permissions.export && !exports.length) return null;
  return (
    <section className="knowledge-exports" aria-label="Exports">
      <h3>Exports</h3>
      {replica.permissions.export && (
        <div className="knowledge-toolbar">
          <Button type="button" disabled={!!busy} onClick={() => void create('json')}>
            {busy === 'json' ? 'Exporting…' : 'Export JSON'}
          </Button>
          <Button type="button" disabled={!!busy} onClick={() => void create('markdown')}>
            {busy === 'markdown' ? 'Exporting…' : 'Export Markdown'}
          </Button>
        </div>
      )}
      {error && (
        <p className="knowledge-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="knowledge-notice" role="status">
          {notice}
        </p>
      )}
      {!!exports.length && (
        <ul className="knowledge-list" aria-label="Board exports">
          {exports.map((x) => (
            <li key={x.id} className="knowledge-row">
              <FileDown size={18} aria-hidden="true" />
              <div className="knowledge-row-copy">
                <strong>{x.fileName}</strong>
                <small>
                  {x.format === 'json' ? 'JSON' : 'Markdown'} · revision {x.revision} · {formatFileSize(x.size)}
                  {shortDate(x.createdAt) && ` · ${shortDate(x.createdAt)}`}
                </small>
              </div>
              {x.state === 'unavailable' ? (
                <span className="knowledge-muted">Unavailable</span>
              ) : (
                <a
                  className="knowledge-link"
                  href={companyURL(companyId, boardExportDownloadPath(conversationId, boardId, x.id))}
                  aria-label={`Download ${x.fileName}`}
                >
                  Download
                </a>
              )}
              <Button type="button" className="knowledge-icon" aria-label={`Copy link to ${x.fileName}`} onClick={() => void copyLink(x)}>
                <Copy size={16} />
              </Button>
              {canDeleteExport(x, replica.permissions, userId) && (
                <Button type="button" className="knowledge-icon" aria-label={`Delete ${x.fileName}`} disabled={!!busy} onClick={() => void remove(x)}>
                  <Trash2 size={16} />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// --- Linked knowledge cards (message bodies) -------------------------------------------------

export interface KnowledgeLinkCardsProps {
  body: string;
  companyId: string;
  /** Whether the reader can open this conversation (it is in their list). */
  canOpenConversation: (conversationId: string) => boolean;
  onOpenBoard: (target: { conversationId: string; boardId: string }) => void;
}

/** Small cards for the file, board and export links of a message body. */
export function KnowledgeLinkCards({ body, companyId, canOpenConversation, onOpenBoard }: KnowledgeLinkCardsProps) {
  const targets = useMemo(() => (body ? findKnowledgeLinks(body, window.location.origin, companyId) : []), [body, companyId]);
  if (!targets.length) return null;
  return (
    <div className="knowledge-cards">
      {targets.map((t) =>
        t.kind === 'file' ? (
          <FileLinkCard key={`f:${t.conversationId}:${t.mediaId}`} companyId={companyId} target={t} />
        ) : (
          <BoardLinkCard
            key={`${t.kind}:${t.conversationId}:${t.boardId}:${t.kind === 'export' ? t.exportId : ''}`}
            companyId={companyId}
            target={t}
            canOpen={canOpenConversation(t.conversationId)}
            onOpenBoard={onOpenBoard}
          />
        ),
      )}
    </div>
  );
}

function FileLinkCard({
  companyId,
  target,
}: {
  companyId: string;
  target: Extract<KnowledgeLinkTarget, { kind: 'file' }>;
}) {
  const [state, setState] = useState<LinkedFile | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { conversationId, mediaId } = target;
  useEffect(() => {
    let live = true;
    setState(null);
    const get: JsonGet = <T,>(path: string) => communicationRequest<T>(companyId, path);
    void resolveFileLink(get, { conversationId, mediaId }).then((r) => live && setState(r));
    return () => {
      live = false;
    };
  }, [companyId, conversationId, mediaId, attempt]);
  return (
    <div className="knowledge-card" role="group" aria-label="Linked file">
      <FileDown size={16} aria-hidden="true" />
      {!state && <span className="knowledge-muted">Checking access…</span>}
      {state?.state === 'denied' && <span className="knowledge-muted">{LINK_DENIED_TEXT}</span>}
      {state?.state === 'error' && (
        <>
          <span className="knowledge-muted">{state.message}</span>
          <button type="button" className="knowledge-link" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </button>
        </>
      )}
      {state?.state === 'ok' && (
        <>
          <span className="knowledge-row-copy">
            <strong>{state.file.fileName}</strong>
            <small>
              {CHANNEL_FILE_KIND_LABELS[state.file.kind] ?? 'File'} · {formatFileSize(state.file.size)}
            </small>
          </span>
          {state.file.state === 'unavailable' ? (
            <span className="knowledge-muted">Unavailable</span>
          ) : (
            <a
              className="knowledge-link"
              href={companyURL(companyId, channelFileDownloadPath(state.file.conversationId || conversationId, state.file.id || mediaId))}
              aria-label={`Download ${state.file.fileName}`}
            >
              Download
            </a>
          )}
        </>
      )}
    </div>
  );
}

function BoardLinkCard({
  companyId,
  target,
  canOpen,
  onOpenBoard,
}: {
  companyId: string;
  target: Extract<KnowledgeLinkTarget, { kind: 'board' | 'export' }>;
  canOpen: boolean;
  onOpenBoard: (target: { conversationId: string; boardId: string }) => void;
}) {
  const isExport = target.kind === 'export';
  return (
    <div className="knowledge-card" role="group" aria-label={isExport ? 'Linked board export' : 'Linked board'}>
      <LayoutDashboard size={16} aria-hidden="true" />
      {!canOpen ? (
        <span className="knowledge-muted">{BOARD_DENIED_TEXT}</span>
      ) : (
        <>
          <span className="knowledge-row-copy">
            <strong>{isExport ? 'Board export' : 'Board'}</strong>
          </span>
          {target.kind === 'export' && (
            <a className="knowledge-link" href={companyURL(companyId, boardExportDownloadPath(target.conversationId, target.boardId, target.exportId))}>
              Download export
            </a>
          )}
          <button
            type="button"
            className="knowledge-link"
            onClick={() => onOpenBoard({ conversationId: target.conversationId, boardId: target.boardId })}
          >
            Open board
          </button>
        </>
      )}
    </div>
  );
}
