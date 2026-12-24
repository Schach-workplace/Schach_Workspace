// Connect 2.0 T048 (mobile): the "Files and boards" sheet of a conversation
// and the linked knowledge cards under message bodies, with the same
// behavior as the web panel (frontend/src/communication/KnowledgeTabs.tsx).
//
// Files: the room's shared files (shared/communication/channelFiles.ts),
// cached per server, company, user and room; opened through the existing
// authenticated download and the system share sheet. Boards and notes: a
// list with create, and an editor over a BoardReplica
// (shared/communication/boards.ts) that shows local edits at once, flushes
// them debounced, polls for other people's changes while the board is open
// and the app is in the foreground, and is explicitly read-only when the
// server says the reader may not edit. The whiteboard is edited as a list of
// items (add, text, color, nudge, delete): the same ops as the web canvas.
// Links carry IDs only; opening one always goes through the reader's own
// access to the source room (a 404 shows the neutral denied text).
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { AppState, Share, type TextStyle, type ViewStyle } from "react-native";
import { Box, Pressable, Text, TextInput } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { colors, metrics, space } from "./mobileTheme";
import { client } from "./client";
import { downloadPath } from "./features/chat/logic/mediaDownload";
import { isRefused, notAvailableText } from "./features/shell/accessRule";
import {
  BLOCK_STYLES,
  BLOCK_STYLE_LABELS,
  BOARD_COLORS,
  BOARD_ELEMENT_LABELS,
  BOARD_LIMITS,
  BOARD_LINK_DENIED_TEXT,
  DraftField,
  boardExportDownloadPath,
  boardExportPath,
  boardExportsPath,
  boardPath,
  canDeleteBoard,
  canDeleteExport,
  draftGuard,
  boardRefusalText,
  boardReplicas,
  boardTitleProblem,
  boardsPath,
  newBoardKey,
  newElementId,
  type Board,
  type BoardElement,
  type BoardElementData,
  type BoardElementKind,
  type BoardExport,
  type BoardKind,
  type BoardPermissions,
  type BoardReplica,
  type BoardTransport,
} from "../../shared/communication/boards";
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
} from "../../shared/communication/channelFiles";

// --- Transport and device actions ---------------------------------------------------

/** A BoardTransport over the signed-in client; a network failure is status 0. */
export function knowledgeTransport(companyId: string): BoardTransport {
  return (method, path, body) => client.requestKnowledge(companyId, method, path, body);
}

/** A throwing JSON read over a transport (for resolveFileLink). */
function jsonGet(transport: BoardTransport): JsonGet {
  return async <T,>(path: string) => {
    const r = await transport("GET", path);
    if (r.status >= 200 && r.status < 300) return r.body as T;
    const message =
      r.status === 0 ? "The file could not be checked. Check the connection and try again." : r.body?.error?.message || "";
    throw Object.assign(new Error(message), { status: r.status });
  };
}

/** Downloads a company path (relative to /companies/{cid}) and opens it in the system share sheet. */
export type KnowledgeDownload = (companyPath: string, fileName: string) => Promise<void>;
export type KnowledgeShare = (message: string) => Promise<void>;

function safeName(id: string, fileName: string) {
  const name = fileName.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "").slice(0, 80);
  return name ? `${id}-${name}` : id;
}

const defaultDownload =
  (companyId: string): KnowledgeDownload =>
  (path, fileName) =>
    downloadPath(`/companies/${encodeURIComponent(companyId)}${path}`, safeName(String(Date.now()), fileName));

const defaultShare: KnowledgeShare = async (message) => {
  await Share.share({ message });
};

function refusal(r: { status: number; body: any }, offline: string) {
  if (r.status === 0) return offline;
  return boardRefusalText(r.status, r.body?.error?.code, r.body?.error?.message);
}

const LINK_SHARED = "Link ready to share. Only people who can read this conversation can open it.";
const SHARE_FAILED = "Sharing is not available on this device.";
const BOARD_DENIED_TEXT = boardRefusalText(404);

function shortDate(value: string) {
  const d = new Date(value);
  return !value || Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString();
}

function useLive() {
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  return live;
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
) {
  const field = useRef<DraftField | null>(null);
  if (!field.current) field.current = new DraftField(value, version);
  const [draft, setDraft] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => {
    // Someone else's change shows unless the reader is editing here.
    setDraft(field.current!.sync(value, version));
  }, [value, version]);
  const run = useCallback((c: ReturnType<DraftField["end"]>) => {
    if (c) latest.current(c.value, c.focus);
  }, []);
  useEffect(
    () => () => {
      // Unmounting (the item was deselected, the sheet closed) commits the
      // pending edit instead of dropping it.
      clearTimeout(timer.current);
      run(field.current!.end());
    },
    [run],
  );
  return {
    value: draft,
    onFocus: () => field.current!.begin(),
    onBlur: () => {
      clearTimeout(timer.current);
      run(field.current!.end());
      setDraft(field.current!.draft);
    },
    onChangeText: (next: string) => {
      field.current!.edit(next);
      setDraft(next);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        run(field.current!.pause());
        setDraft(field.current!.draft);
      }, delay);
    },
  };
}

const showText = (d: BoardElementData) => d.text ?? "";

function Notice({ error, notice }: { error?: string; notice?: string }) {
  return (
    <>
      {!!error && (
        <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={ui.error}>
          {error}
        </Text>
      )}
      {!!notice && (
        <Text accessibilityLiveRegion="polite" style={ui.subtitle}>
          {notice}
        </Text>
      )}
    </>
  );
}

// --- Sheet contents ----------------------------------------------------------------

export interface KnowledgeTabsProps {
  companyId: string;
  userId: string;
  conversationId: string;
  /** Opens this board of the conversation at once (a board link). */
  initialBoardId?: string;
  initialTab?: "files" | "boards";
  /** Injected in tests; defaults to the signed-in client. */
  transport?: BoardTransport;
  /** The server origin for links and scoped caches; defaults to the client's server. */
  serverOrigin?: string;
  download?: KnowledgeDownload;
  share?: KnowledgeShare;
  flushDelay?: number;
  pollInterval?: number;
}

interface Shared {
  companyId: string;
  userId: string;
  conversationId: string;
  origin: string;
  transport: BoardTransport;
  download: KnowledgeDownload;
  share: KnowledgeShare;
}

export default function KnowledgeTabs({
  companyId,
  userId,
  conversationId,
  initialBoardId = "",
  initialTab,
  transport,
  serverOrigin,
  download,
  share,
  flushDelay = 300,
  pollInterval = 2000,
}: KnowledgeTabsProps) {
  const [tab, setTab] = useState<"files" | "boards">(initialTab ?? (initialBoardId ? "boards" : "files"));
  const shared: Shared = useMemo(
    () => ({
      companyId,
      userId,
      conversationId,
      origin: serverOrigin ?? client.endpoint,
      transport: transport ?? knowledgeTransport(companyId),
      download: download ?? defaultDownload(companyId),
      share: share ?? defaultShare,
    }),
    [companyId, userId, conversationId, serverOrigin, transport, download, share],
  );
  return (
    <Box style={styles.stack}>
      <Box style={styles.row} accessibilityRole="tablist" accessibilityLabel="Files and boards">
        <Action title="Files" selected={tab === "files"} onPress={() => setTab("files")} />
        <Action title="Boards & notes" selected={tab === "boards"} onPress={() => setTab("boards")} />
      </Box>
      {tab === "files" ? (
        <FilesTab {...shared} />
      ) : (
        <BoardsTab {...shared} initialBoardId={initialBoardId} flushDelay={flushDelay} pollInterval={pollInterval} />
      )}
    </Box>
  );
}

// --- Files -------------------------------------------------------------------------

const NOT_AVAILABLE_FILES = "Not available: this server does not offer the files of this conversation.";
const NOT_AVAILABLE_BOARDS = "Not available: this server does not offer boards and notes for this conversation.";

function FilesTab({ companyId, userId, conversationId, origin, transport, download, share }: Shared) {
  const key = channelFilesStore.key(origin, companyId, userId, conversationId);
  const [page, setPage] = useState<ChannelFilesPage | undefined>(() => channelFilesStore.get(key));
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [kind, setKind] = useState<ChannelFileKind | "all">("all");
  const [query, setQuery] = useState("");
  const [opening, setOpening] = useState("");
  const live = useLive();
  const failed = useCallback((r: { status: number; body: any }) => {
    // Files were shown here before: the room is gone for this person, not the feature.
    const shown = !!channelFilesStore.get(key);
    if (isRefused(r)) {
      channelFilesStore.clear();
      setPage(undefined);
      setNotice("");
    }
    if (isRefused(r) && shown) setError(notAvailableText);
    else if (r.status === 404) setUnavailable(true);
    else if (r.status === 403) setError("The files of this conversation are not available to you.");
    else if (r.status === 0) setError("Files could not be loaded. Check the connection and try again.");
    else setError(r.body?.error?.message || "Files could not be loaded. Try again.");
  }, [key]);
  useEffect(() => {
    let current = true;
    setPage(channelFilesStore.get(key));
    setLoading(true);
    setError("");
    setUnavailable(false);
    void transport("GET", channelFilesPath(conversationId)).then((r) => {
      if (!current) return;
      setLoading(false);
      if (r.status !== 200) return failed(r);
      channelFilesStore.set(key, { files: r.body?.files ?? [], nextCursor: r.body?.nextCursor });
      setPage(channelFilesStore.get(key));
    });
    return () => {
      current = false;
    };
  }, [key, transport, conversationId, failed]);
  function loadMore() {
    const cursor = page?.nextCursor;
    if (!cursor || loading) return;
    setLoading(true);
    setError("");
    void transport("GET", channelFilesPath(conversationId, cursor)).then((r) => {
      if (!live.current) return;
      setLoading(false);
      if (r.status !== 200) return failed(r);
      channelFilesStore.append(key, { files: r.body?.files ?? [], nextCursor: r.body?.nextCursor });
      setPage(channelFilesStore.get(key));
    });
  }
  async function open(f: ChannelFile) {
    if (opening) return;
    setOpening(f.id);
    setError("");
    try {
      await download(channelFileDownloadPath(conversationId, f.id), f.fileName);
    } catch (e) {
      if (live.current) setError((e as Error)?.message || "The file could not be opened. Try again.");
    } finally {
      if (live.current) setOpening("");
    }
  }
  async function shareLink(f: ChannelFile) {
    const link = knowledgeLink(origin, companyId, { kind: "file", conversationId, mediaId: f.id });
    const ok = !!link && (await share(link).then(() => true, () => false));
    if (live.current) setNotice(ok ? LINK_SHARED : SHARE_FAILED);
  }
  if (unavailable) return <Text style={ui.subtitle}>{NOT_AVAILABLE_FILES}</Text>;
  const files = page?.files ?? [];
  const shown = filterChannelFiles(files, kind, query);
  return (
    <Box style={styles.stack} accessibilityLabel="Shared files">
      <TextInput
        accessibilityLabel="Search files"
        placeholder="File name"
        placeholderTextColor={colors.secondary}
        style={ui.input}
        value={query}
        onChangeText={setQuery}
      />
      <Box style={styles.row} accessibilityLabel="File type">
        <Action title="All files" selected={kind === "all"} onPress={() => setKind("all")} />
        {(Object.keys(CHANNEL_FILE_KIND_LABELS) as ChannelFileKind[]).map((k) => (
          <Action key={k} title={CHANNEL_FILE_KIND_LABELS[k]} selected={kind === k} onPress={() => setKind(k)} />
        ))}
      </Box>
      <Notice error={error} notice={notice} />
      {!page && loading && <Text style={ui.subtitle}>Loading files…</Text>}
      {page && !files.length && !loading && <Text style={ui.subtitle}>No files have been shared here yet.</Text>}
      {!!files.length && !shown.length && <Text style={ui.subtitle}>No files match.</Text>}
      {shown.map((f) => (
        <Box key={f.id} style={styles.card} accessibilityLabel={f.fileName}>
          <Text style={ui.name}>{f.fileName}</Text>
          <Text style={ui.metadata}>
            {[CHANNEL_FILE_KIND_LABELS[f.kind] ?? "File", formatFileSize(f.size), shortDate(f.createdAt)].filter(Boolean).join(" · ")}
          </Text>
          <Box style={styles.row}>
            {f.state === "unavailable" ? (
              <Text style={ui.subtitle}>Unavailable</Text>
            ) : (
              <Action
                title="Open"
                accessibilityLabel={`Open ${f.fileName}`}
                busy={opening === f.id}
                disabled={!!opening && opening !== f.id}
                onPress={() => void open(f)}
              />
            )}
            <Action title="Share link" accessibilityLabel={`Share link to ${f.fileName}`} onPress={() => void shareLink(f)} />
          </Box>
        </Box>
      ))}
      {!!page?.nextCursor && (
        <Action title={loading ? "Loading…" : "Load more"} accessibilityLabel="Load more" disabled={loading} onPress={loadMore} />
      )}
    </Box>
  );
}

// --- Boards list ---------------------------------------------------------------------

interface BoardsTabProps extends Shared {
  initialBoardId: string;
  flushDelay: number;
  pollInterval: number;
}

function BoardsTab(props: BoardsTabProps) {
  const { companyId, conversationId, origin, transport, share, initialBoardId } = props;
  const [boards, setBoards] = useState<Board[] | null>(null);
  const [permissions, setPermissions] = useState<BoardPermissions>({ edit: false, export: false });
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [openId, setOpenId] = useState(initialBoardId);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<BoardKind>("board");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  // One key per create attempt: a retry after a lost answer creates once.
  const createKey = useRef(newBoardKey());
  const shown = useRef(false);
  const live = useLive();
  const load = useCallback(async () => {
    const r = await transport("GET", boardsPath(conversationId));
    if (!live.current) return;
    if (r.status === 200) {
      shown.current = true;
      setBoards(r.body?.boards ?? []);
      setPermissions(r.body?.permissions ?? { edit: false, export: false });
      setError("");
      setUnavailable(false);
    } else if (isRefused(r) && shown.current) {
      setBoards(null);
      setPermissions({ edit: false, export: false });
      setTitle("");
      setNotice("");
      setError(notAvailableText);
    } else if (r.status === 404) {
      setUnavailable(true);
    } else {
      setError(refusal(r, "Boards could not be loaded. Check the connection and try again."));
    }
  }, [transport, conversationId, live]);
  useEffect(() => {
    if (!openId) void load();
  }, [openId, load]);
  async function create() {
    const p = boardTitleProblem(title);
    setProblem(p);
    if (p || busy) return;
    setBusy(true);
    const r = await transport("POST", boardsPath(conversationId), { clientBoardId: createKey.current, kind, title: title.trim() });
    if (!live.current) return;
    setBusy(false);
    if ((r.status === 200 || r.status === 201) && r.body?.board) {
      const board = r.body.board as Board;
      createKey.current = newBoardKey();
      setTitle("");
      setBoards((prev) => [board, ...(prev ?? []).filter((b) => b.id !== board.id)]);
      setOpenId(board.id);
    } else {
      setProblem(refusal(r, "The board could not be created. Check the connection and try again."));
    }
  }
  async function shareLink(board: Board) {
    const link = knowledgeLink(origin, companyId, { kind: "board", conversationId, boardId: board.id });
    const ok = !!link && (await share(link).then(() => true, () => false));
    if (live.current) setNotice(ok ? LINK_SHARED : SHARE_FAILED);
  }
  if (openId) return <BoardEditor {...props} boardId={openId} onBack={() => setOpenId("")} />;
  if (unavailable) return <Text style={ui.subtitle}>{NOT_AVAILABLE_BOARDS}</Text>;
  return (
    <Box style={styles.stack} accessibilityLabel="Boards and notes">
      <Notice error={error} notice={notice} />
      {permissions.edit ? (
        <Box style={styles.card}>
          <TextInput
            accessibilityLabel="Board title"
            placeholder="Title"
            placeholderTextColor={colors.secondary}
            style={ui.input}
            maxLength={BOARD_LIMITS.titleRunes * 2}
            editable={!busy}
            value={title}
            onChangeText={(v: string) => {
              setTitle(v);
              setProblem("");
            }}
          />
          <Box style={styles.row} accessibilityLabel="Board type">
            <Action title="Whiteboard" selected={kind === "board"} onPress={() => setKind("board")} />
            <Action title="Notes" selected={kind === "notes"} onPress={() => setKind("notes")} />
          </Box>
          <Action title={busy ? "Creating…" : "Create"} accessibilityLabel="Create" primary busy={busy} onPress={() => void create()} />
          {!!problem && (
            <Text accessibilityRole="alert" style={ui.error}>
              {problem}
            </Text>
          )}
        </Box>
      ) : (
        boards && <Text style={ui.subtitle}>You can open the boards here but not create new ones.</Text>
      )}
      {!boards && !error && <Text style={ui.subtitle}>Loading boards…</Text>}
      {boards && !boards.length && <Text style={ui.subtitle}>No boards or notes yet.</Text>}
      {(boards ?? []).map((b) => (
        <Box key={b.id} style={styles.card}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open ${b.title}`}
            onPress={() => setOpenId(b.id)}
            style={styles.touch}
          >
            <Text style={ui.name}>{b.title}</Text>
            <Text style={ui.metadata}>
              {[
                b.kind === "notes" ? "Notes" : "Whiteboard",
                `${b.elementCount} ${b.elementCount === 1 ? "item" : "items"}`,
                shortDate(b.updatedAt),
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </Pressable>
          <Action title="Share link" accessibilityLabel={`Share link to ${b.title}`} onPress={() => void shareLink(b)} />
        </Box>
      ))}
    </Box>
  );
}

// --- Board editor ----------------------------------------------------------------------

function syncText(r: BoardReplica) {
  if (r.state === "denied") return "Not available";
  if (r.state === "offline") return "Offline – changes will be sent";
  if (r.state === "saving" || r.hasUnsaved) return "Saving…";
  if (!r.loaded) return "Loading…";
  return "Saved";
}

type Change = (fn: () => void) => boolean;

function foreground() {
  let state: string | null | undefined;
  try {
    state = AppState.currentState;
  } catch {
    state = undefined;
  }
  // No app state source (a test renderer) counts as the foreground.
  return (state ?? "active") === "active";
}

function BoardEditor({
  companyId,
  userId,
  conversationId,
  boardId,
  origin,
  transport,
  download,
  share,
  flushDelay,
  pollInterval,
  onBack,
}: BoardsTabProps & { boardId: string; onBack: () => void }) {
  const replica = useMemo(
    () => boardReplicas.get(boardReplicas.key(origin, companyId, userId, conversationId, boardId), conversationId, boardId),
    [origin, companyId, userId, conversationId, boardId],
  );
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [localError, setLocalError] = useState("");
  const [notice, setNotice] = useState("");
  const flushTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => replica.subscribe(rerender), [replica]);
  useEffect(() => {
    let live = true;
    let polling = false;
    void replica.open(transport).then((ok) => {
      if (live && ok && replica.hasUnsaved) void replica.flush(transport);
    });
    const tick = async () => {
      if (polling || !live || !foreground()) return;
      polling = true;
      try {
        await replica.poll(transport);
        if (live && replica.hasUnsaved) await replica.flush(transport);
      } finally {
        polling = false;
      }
    };
    const timer = setInterval(() => void tick(), pollInterval);
    let subscription: { remove(): void } | undefined;
    try {
      subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") void tick();
      });
    } catch {
      // No app state source: the interval still polls.
    }
    return () => {
      live = false;
      clearInterval(timer);
      subscription?.remove();
      clearTimeout(flushTimer.current);
      // Unsent edits leave with the sheet: send them now (they stay in the
      // scoped replica if the server cannot be reached).
      if (replica.hasUnsaved) void replica.flush(transport);
    };
  }, [replica, transport, pollInterval]);
  const change: Change = useCallback(
    (fn) => {
      try {
        fn();
      } catch (e) {
        setLocalError((e as Error).message || "That change is not possible.");
        return false;
      }
      setLocalError("");
      clearTimeout(flushTimer.current);
      flushTimer.current = setTimeout(() => void replica.flush(transport), flushDelay);
      return true;
    },
    [replica, transport, flushDelay],
  );
  async function shareLink() {
    const link = knowledgeLink(origin, companyId, { kind: "board", conversationId, boardId });
    const ok = !!link && (await share(link).then(() => true, () => false));
    setNotice(ok ? LINK_SHARED : SHARE_FAILED);
  }
  const denied = replica.state === "denied";
  const board = denied ? null : replica.board;
  const editable = replica.loaded && replica.permissions.edit && !denied;
  // The replica still knows a board that was shown before the refusal.
  const error = localError || (denied && replica.board ? notAvailableText : replica.error);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  async function deleteBoard() {
    if (deleting) return;
    setDeleting(true);
    const r = await transport("DELETE", boardPath(conversationId, boardId));
    setDeleting(false);
    setConfirmDelete(false);
    if (r.status === 200) {
      replica.reset();
      onBack();
    } else {
      setLocalError(refusal(r, "The board could not be deleted. Check the connection and try again."));
    }
  }
  const deletable = !denied && !!board && canDeleteBoard(board, replica.permissions, userId);
  return (
    <Box style={styles.stack} accessibilityLabel={board ? board.title : "Board"}>
      <Box style={styles.row}>
        <Action title="All boards" onPress={onBack} />
        {!denied && <Action title="Share link" accessibilityLabel="Share link to this board" onPress={() => void shareLink()} />}
        {deletable && !confirmDelete && <Action title="Delete" accessibilityLabel="Delete this board" onPress={() => setConfirmDelete(true)} />}
      </Box>
      {deletable && confirmDelete && (
        <Box style={styles.row} accessibilityLabel="Confirm board deletion">
          <Text style={ui.subtitle}>Delete it for everyone in this conversation? Its exports are deleted too.</Text>
          <Action title={deleting ? "Deleting…" : "Delete board"} accessibilityLabel="Confirm delete board" disabled={deleting} onPress={() => void deleteBoard()} />
          <Action title="Cancel" accessibilityLabel="Cancel delete" onPress={() => setConfirmDelete(false)} />
        </Box>
      )}
      <Text accessibilityRole="header" style={ui.title}>
        {board?.title ?? "Board"}
      </Text>
      <Text style={ui.metadata} accessibilityLiveRegion="polite">
        {[board ? (board.kind === "notes" ? "Notes" : "Whiteboard") : "", syncText(replica)].filter(Boolean).join(" · ")}
      </Text>
      <Notice error={error} notice={notice} />
      {replica.conflict && !localError && (
        <Box style={styles.row} accessibilityLabel="Resolve the conflicting edit">
          {!replica.conflict.deleted && <Action title="Use my version" onPress={() => change(() => replica.keepMine())} />}
          <Action title={replica.conflict.deleted ? "OK" : "Keep theirs"} onPress={() => replica.dismissConflict()} />
        </Box>
      )}
      {replica.loaded && !editable && !denied && (
        <Text style={styles.readOnly} accessibilityRole="text">
          Read-only: you can view this board but not change it.
        </Text>
      )}
      {replica.loaded && !denied && board && (
        <>
          {board.kind === "notes" ? (
            <NotesBlocks replica={replica} editable={editable} change={change} />
          ) : (
            <BoardItems replica={replica} editable={editable} change={change} />
          )}
          <BoardExports
            userId={userId}
            replica={replica}
            transport={transport}
            companyId={companyId}
            conversationId={conversationId}
            boardId={boardId}
            origin={origin}
            download={download}
            share={share}
          />
        </>
      )}
    </Box>
  );
}

// --- Whiteboard items ----------------------------------------------------------------

const NEW_SIZES: Record<string, { w: number; h: number; color: string }> = {
  sticky: { w: 160, h: 120, color: "yellow" },
  text: { w: 200, h: 48, color: "gray" },
  rect: { w: 160, h: 100, color: "blue" },
  ellipse: { w: 140, h: 100, color: "green" },
};
const COLOR_VALUES: Record<string, string> = {
  yellow: "#fef3c7",
  orange: "#ffedd5",
  red: "#fee2e2",
  pink: "#fce7f3",
  purple: "#ede9fe",
  blue: "#dbeafe",
  green: "#dcfce7",
  gray: "#f3f4f6",
};
const fillOf = (c?: string) => (c && COLOR_VALUES[c]) || (c && /^#[0-9a-f]{6}$/i.test(c) ? c + "33" : COLOR_VALUES.gray);
const clampCoord = (n: number) => Math.round(Math.max(-BOARD_LIMITS.coord, Math.min(BOARD_LIMITS.coord, n)));
const ADDABLE: BoardElementKind[] = ["sticky", "text", "rect", "ellipse"];
const NUDGE = 20;
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

function elementLabel(e: BoardElement) {
  const text = (e.data.text ?? "").trim();
  return `${BOARD_ELEMENT_LABELS[e.kind]}${text ? `: ${text.slice(0, 60)}` : ""}`;
}

// Use one scale for both axes. Fit negative positions and large boards without
// moving the underlying elements or making small shapes into touch targets.
export function boardOverview(elements: BoardElement[]) {
  if (!elements.length) return [];
  const rects = elements.map(({ id, kind, data }) => ({
    id, kind, x: data.x ?? 0, y: data.y ?? 0, w: Math.max(1, data.w ?? 160),
    h: Math.max(1, data.h ?? 100), color: fillOf(data.color),
  }));
  const left = Math.min(...rects.map(r => r.x));
  const top = Math.min(...rects.map(r => r.y));
  const width = Math.max(...rects.map(r => r.x + r.w)) - left;
  const height = Math.max(...rects.map(r => r.y + r.h)) - top;
  const scale = Math.min(184 / width, 88 / height);
  return rects.map(r => ({
    id: r.id,
    style: {
      left: `${(200 - width * scale) / 4 + (r.x - left) * scale / 2}%` as const,
      top: `${(100 - height * scale) / 2 + (r.y - top) * scale}%` as const,
      width: `${r.w * scale / 2}%` as const, height: `${r.h * scale}%` as const,
      borderRadius: r.kind === "ellipse" ? 999 : 2, backgroundColor: r.color,
    },
  }));
}

function BoardItems({ replica, editable, change }: { replica: BoardReplica; editable: boolean; change: Change }) {
  const elements = replica.view();
  const [selected, setSelected] = useState("");
  const current = elements.find((e) => e.id === selected);
  function add(kind: BoardElementKind) {
    const n = elements.length % 12;
    const size = NEW_SIZES[kind];
    const id = newElementId();
    if (
      change(() =>
        replica.insert(id, kind, { x: 40 + n * 24, y: 40 + n * 24, w: size.w, h: size.h, text: "", color: size.color }),
      )
    )
      setSelected(id);
  }
  return (
    <Box style={styles.stack}>
      {editable && (
        <Box style={styles.row} accessibilityLabel="Add to board">
          {ADDABLE.map((k) => (
            <Action key={k} title={`Add ${BOARD_ELEMENT_LABELS[k].toLowerCase()}`} onPress={() => add(k)} />
          ))}
        </Box>
      )}
      {!!elements.length && (
        <Box style={styles.stack}>
          <Text style={ui.metadata}>Board overview · {elements.length} {elements.length === 1 ? "item" : "items"}</Text>
          <Box accessible accessibilityRole="image" accessibilityLabel="Board overview. Select an item in the list for its details."
            style={{ width: "100%", aspectRatio: 2, backgroundColor: colors.surfaceMuted, borderRadius: 8, overflow: "hidden" }}>
            {boardOverview(elements).map(item => (
              <Box key={item.id} style={[{position: "absolute", borderWidth: 1, borderColor: colors.secondary,
                minWidth: 2, minHeight: 2}, item.style, item.id === selected && styles.selected]} />
            ))}
          </Box>
        </Box>
      )}
      {!elements.length && <Text style={ui.subtitle}>This board is empty.</Text>}
      {elements.map((el) => (
        <Pressable
          key={el.id}
          accessibilityRole="button"
          accessibilityLabel={elementLabel(el)}
          accessibilityState={{ selected: selected === el.id }}
          onPress={() => setSelected(selected === el.id ? "" : el.id)}
          style={[styles.item, { backgroundColor: el.kind === "text" ? colors.surface : fillOf(el.data.color) }, selected === el.id && styles.selected]}
        >
          <Text style={ui.name}>{elementLabel(el)}</Text>
          <Text style={ui.metadata}>
            {[
              `x ${el.data.x ?? 0}, y ${el.data.y ?? 0}`,
              el.data.w !== undefined && el.data.h !== undefined ? `${el.data.w} × ${el.data.h}` : "",
              el.data.color ? capital(el.data.color) : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </Pressable>
      ))}
      {current && editable && (
        <ElementInspector key={current.id} element={current} replica={replica} change={change} onDeleted={() => setSelected("")} />
      )}
    </Box>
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
  const label = BOARD_ELEMENT_LABELS[element.kind].toLowerCase();
  const text = useDraft(showText(element.data), element.version, (next, focus) =>
    change(() => replica.commitDraft(element.id, { text: next }, draftGuard({ value: next, focus }, showText))),
  );
  const color = element.data.color ?? "";
  const colors_: string[] = [...BOARD_COLORS];
  if (color && !colors_.includes(color)) colors_.push(color);
  const x = element.data.x ?? 0;
  const y = element.data.y ?? 0;
  const move = (dx: number, dy: number) => change(() => replica.set(element.id, { x: clampCoord(x + dx), y: clampCoord(y + dy) }));
  return (
    <Box style={styles.card} accessibilityLabel={`Edit ${label}`}>
      {element.kind !== "line" && (
        <TextInput
          accessibilityLabel="Text"
          placeholder="Text"
          placeholderTextColor={colors.secondary}
          style={ui.input}
          multiline
          maxLength={BOARD_LIMITS.textRunes}
          {...text}
        />
      )}
      <Text style={ui.metadata}>Color</Text>
      <Box style={styles.row}>
        {colors_.map((c) => (
          <Action
            key={c}
            title={capital(c)}
            accessibilityLabel={`Color ${c}`}
            selected={c === color}
            onPress={() => change(() => replica.set(element.id, { color: c }))}
          />
        ))}
      </Box>
      <Text style={ui.metadata}>{`Position x ${x}, y ${y}`}</Text>
      <Box style={styles.row}>
        <Action title="Move left" onPress={() => move(-NUDGE, 0)} />
        <Action title="Move right" onPress={() => move(NUDGE, 0)} />
        <Action title="Move up" onPress={() => move(0, -NUDGE)} />
        <Action title="Move down" onPress={() => move(0, NUDGE)} />
      </Box>
      <Action
        title={`Delete ${label}`}
        onPress={() => {
          if (change(() => replica.remove(element.id))) onDeleted();
        }}
      />
    </Box>
  );
}

// --- Notes -----------------------------------------------------------------------------

function NotesBlocks({ replica, editable, change }: { replica: BoardReplica; editable: boolean; change: Change }) {
  const blocks = replica.view().filter((e) => e.kind === "block");
  function insertAfter(index: number) {
    // Ties of concurrent inserts and long keys are respaced (orderAt).
    change(() => replica.insert(newElementId(), "block", { style: "p", text: "" }, index < 0 ? Number.POSITIVE_INFINITY : index + 1));
  }
  let number = 0;
  return (
    <Box style={styles.stack} accessibilityLabel="Note blocks">
      {!blocks.length && <Text style={ui.subtitle}>These notes are empty.</Text>}
      {blocks.map((b, i) => {
        number = b.data.style === "number" ? number + 1 : 0;
        return editable ? (
          <BlockEditor key={b.id} block={b} index={i} replica={replica} change={change} onInsertAfter={() => insertAfter(i)} />
        ) : (
          <BlockView key={b.id} block={b} number={number} />
        );
      })}
      {editable && <Action title="Add block" onPress={() => insertAfter(-1)} />}
    </Box>
  );
}

function BlockView({ block, number }: { block: BoardElement; number: number }) {
  const style = block.data.style ?? "p";
  const text = block.data.text ?? "";
  if (style === "todo")
    return (
      <Text style={ui.body} accessibilityRole="checkbox" accessibilityState={{ checked: !!block.data.checked, disabled: true }}>
        {(block.data.checked ? "☑ " : "☐ ") + text}
      </Text>
    );
  if (style === "h1" || style === "h2" || style === "h3")
    return (
      <Text accessibilityRole="header" style={[ui.name, style === "h1" ? styles.h1 : style === "h2" ? styles.h2 : undefined]}>
        {text}
      </Text>
    );
  if (style === "quote") return <Text style={[ui.body, styles.quote]}>{text}</Text>;
  if (style === "code") return <Text style={[ui.body, styles.code]}>{text}</Text>;
  if (style === "bullet") return <Text style={ui.body}>{"• " + text}</Text>;
  if (style === "number") return <Text style={ui.body}>{`${number}. ${text}`}</Text>;
  return <Text style={ui.body}>{text}</Text>;
}

function BlockEditor({
  block,
  index,
  replica,
  change,
  onInsertAfter,
}: {
  block: BoardElement;
  index: number;
  replica: BoardReplica;
  change: Change;
  onInsertAfter: () => void;
}) {
  const n = index + 1;
  const style = block.data.style ?? "p";
  const [picking, setPicking] = useState(false);
  const text = useDraft(
    showText(block.data),
    block.version,
    (next, focus) => change(() => replica.commitDraft(block.id, { text: next }, draftGuard({ value: next, focus }, showText))),
    600,
  );
  return (
    <Box style={styles.card}>
      <Box style={styles.row}>
        <Action
          title={`Style: ${BLOCK_STYLE_LABELS[style]}`}
          accessibilityLabel={`Style of block ${n}`}
          expanded={picking}
          onPress={() => setPicking((v) => !v)}
        />
        {style === "todo" && (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel={`Done: block ${n}`}
            accessibilityState={{ checked: !!block.data.checked }}
            onPress={() => change(() => replica.set(block.id, { checked: !block.data.checked }))}
            style={styles.check}
          >
            <Text style={ui.name}>{block.data.checked ? "☑" : "☐"}</Text>
          </Pressable>
        )}
      </Box>
      {picking && (
        <Box style={styles.row} accessibilityLabel={`Styles for block ${n}`}>
          {BLOCK_STYLES.map((s) => (
            <Action
              key={s}
              title={BLOCK_STYLE_LABELS[s]}
              accessibilityLabel={`${BLOCK_STYLE_LABELS[s]}: block ${n}`}
              selected={s === style}
              onPress={() => {
                setPicking(false);
                if (s !== style) change(() => replica.set(block.id, { style: s }));
              }}
            />
          ))}
        </Box>
      )}
      <TextInput
        accessibilityLabel={`Block ${n} text`}
        placeholder="Write something"
        placeholderTextColor={colors.secondary}
        style={[ui.input, style === "code" ? styles.code : undefined]}
        multiline={style === "code" || style === "p" || style === "quote"}
        maxLength={BOARD_LIMITS.textRunes}
        {...text}
      />
      <Box style={styles.row}>
        <Action title="Add after" accessibilityLabel={`Add block after block ${n}`} onPress={onInsertAfter} />
        <Action title="Delete" accessibilityLabel={`Delete block ${n}`} onPress={() => change(() => replica.remove(block.id))} />
      </Box>
    </Box>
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
  download,
  share,
}: {
  userId: string;
  replica: BoardReplica;
  transport: BoardTransport;
  companyId: string;
  conversationId: string;
  boardId: string;
  origin: string;
  download: KnowledgeDownload;
  share: KnowledgeShare;
}) {
  const [exports, setExports] = useState<BoardExport[]>([]);
  const [busy, setBusy] = useState("");
  const [opening, setOpening] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const live = useLive();
  useEffect(() => {
    void transport("GET", boardExportsPath(conversationId, boardId)).then((r) => {
      if (live.current && r.status === 200) setExports(r.body?.exports ?? []);
    });
  }, [transport, conversationId, boardId, live]);
  async function create(format: "json" | "markdown") {
    if (busy) return;
    setBusy(format);
    setError("");
    // The export reads the server's board: send this user's edits first.
    if (replica.hasUnsaved) await replica.flush(transport);
    const r = await transport("POST", boardExportsPath(conversationId, boardId), { format });
    if (!live.current) return;
    setBusy("");
    if ((r.status === 200 || r.status === 201) && r.body?.export) {
      const created = r.body.export as BoardExport;
      setExports((prev) => [created, ...prev.filter((x) => x.id !== created.id)]);
    } else {
      setError(refusal(r, "The export could not be requested. Check the connection and try again."));
    }
  }
  async function open(x: BoardExport) {
    if (opening) return;
    setOpening(x.id);
    setError("");
    try {
      await download(boardExportDownloadPath(conversationId, boardId, x.id), x.fileName);
    } catch (e) {
      if (live.current) setError((e as Error)?.message || "The export could not be opened. Try again.");
    } finally {
      if (live.current) setOpening("");
    }
  }
  const [confirming, setConfirming] = useState("");
  async function remove(x: BoardExport) {
    if (busy) return;
    setBusy("delete");
    setError("");
    const r = await transport("DELETE", boardExportPath(conversationId, boardId, x.id));
    if (!live.current) return;
    setBusy("");
    setConfirming("");
    if (r.status === 200 || r.status === 404) setExports((prev) => prev.filter((e) => e.id !== x.id));
    else setError(refusal(r, "The export could not be deleted. Check the connection and try again."));
  }
  async function shareLink(x: BoardExport) {
    const link = knowledgeLink(origin, companyId, { kind: "export", conversationId, boardId, exportId: x.id });
    const ok = !!link && (await share(link).then(() => true, () => false));
    if (live.current) setNotice(ok ? LINK_SHARED : SHARE_FAILED);
  }
  if (!replica.permissions.export && !exports.length) return null;
  return (
    <Box style={styles.stack} accessibilityLabel="Exports">
      <Text accessibilityRole="header" style={ui.name}>
        Exports
      </Text>
      {replica.permissions.export && (
        <Box style={styles.row}>
          <Action
            title={busy === "json" ? "Exporting…" : "Export JSON"}
            accessibilityLabel="Export JSON"
            disabled={!!busy}
            onPress={() => void create("json")}
          />
          <Action
            title={busy === "markdown" ? "Exporting…" : "Export Markdown"}
            accessibilityLabel="Export Markdown"
            disabled={!!busy}
            onPress={() => void create("markdown")}
          />
        </Box>
      )}
      <Notice error={error} notice={notice} />
      {exports.map((x) => (
        <Box key={x.id} style={styles.card} accessibilityLabel={x.fileName}>
          <Text style={ui.name}>{x.fileName}</Text>
          <Text style={ui.metadata}>
            {[x.format === "json" ? "JSON" : "Markdown", `revision ${x.revision}`, formatFileSize(x.size), shortDate(x.createdAt)]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          <Box style={styles.row}>
            {x.state === "unavailable" ? (
              <Text style={ui.subtitle}>Unavailable</Text>
            ) : (
              <Action
                title="Open"
                accessibilityLabel={`Open ${x.fileName}`}
                busy={opening === x.id}
                disabled={!!opening && opening !== x.id}
                onPress={() => void open(x)}
              />
            )}
            <Action title="Share link" accessibilityLabel={`Share link to ${x.fileName}`} onPress={() => void shareLink(x)} />
            {canDeleteExport(x, replica.permissions, userId) &&
              (confirming === x.id ? (
                <>
                  <Action title="Confirm delete" accessibilityLabel={`Confirm delete ${x.fileName}`} disabled={!!busy} onPress={() => void remove(x)} />
                  <Action title="Cancel" accessibilityLabel="Cancel delete" onPress={() => setConfirming("")} />
                </>
              ) : (
                <Action title="Delete" accessibilityLabel={`Delete ${x.fileName}`} disabled={!!busy} onPress={() => setConfirming(x.id)} />
              ))}
          </Box>
        </Box>
      ))}
    </Box>
  );
}

// --- Linked knowledge cards (message bodies) -------------------------------------------------

export interface KnowledgeLinkCardsProps {
  body: string;
  companyId: string;
  /** Whether the reader can open this conversation (it is in their list). */
  canOpenConversation: (conversationId: string) => boolean;
  onOpenBoard: (target: { conversationId: string; boardId: string }) => void;
  /** Injected in tests; default to the signed-in client and the system share sheet. */
  serverOrigin?: string;
  transport?: BoardTransport;
  download?: KnowledgeDownload;
}

/** Small cards for the file, board and export links of a message body. */
export function KnowledgeLinkCards({
  body,
  companyId,
  canOpenConversation,
  onOpenBoard,
  serverOrigin,
  transport,
  download,
}: KnowledgeLinkCardsProps) {
  const origin = serverOrigin ?? client.endpoint;
  const targets = useMemo(() => (body && origin ? findKnowledgeLinks(body, origin, companyId) : []), [body, origin, companyId]);
  const send = useMemo(() => transport ?? knowledgeTransport(companyId), [transport, companyId]);
  const open = useMemo(() => download ?? defaultDownload(companyId), [download, companyId]);
  if (!targets.length) return null;
  return (
    <Box style={styles.cards}>
      {targets.map((t) =>
        t.kind === "file" ? (
          <FileLinkCard key={`f:${t.conversationId}:${t.mediaId}`} target={t} transport={send} download={open} />
        ) : (
          <BoardLinkCard
            key={`${t.kind}:${t.conversationId}:${t.boardId}:${t.kind === "export" ? t.exportId : ""}`}
            target={t}
            canOpen={canOpenConversation(t.conversationId)}
            onOpenBoard={onOpenBoard}
            download={open}
          />
        ),
      )}
    </Box>
  );
}

function FileLinkCard({
  target,
  transport,
  download,
}: {
  target: Extract<KnowledgeLinkTarget, { kind: "file" }>;
  transport: BoardTransport;
  download: KnowledgeDownload;
}) {
  const [state, setState] = useState<LinkedFile | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [opening, setOpening] = useState(false);
  const { conversationId, mediaId } = target;
  useEffect(() => {
    let live = true;
    setState(null);
    void resolveFileLink(jsonGet(transport), { conversationId, mediaId }).then((r) => live && setState(r));
    return () => {
      live = false;
    };
  }, [transport, conversationId, mediaId, attempt]);
  async function open(file: ChannelFile) {
    if (opening) return;
    setOpening(true);
    setError("");
    try {
      await download(channelFileDownloadPath(file.conversationId || conversationId, file.id || mediaId), file.fileName);
    } catch (e) {
      setError((e as Error)?.message || "The file could not be opened. Try again.");
    } finally {
      setOpening(false);
    }
  }
  return (
    <Box style={styles.linkCard} accessibilityLabel="Linked file">
      {!state && <Text style={ui.metadata}>Checking access…</Text>}
      {state?.state === "denied" && <Text style={ui.metadata}>{LINK_DENIED_TEXT}</Text>}
      {state?.state === "error" && (
        <>
          <Text style={ui.metadata}>{state.message}</Text>
          <Action title="Retry" accessibilityLabel="Retry linked file" quiet onPress={() => setAttempt((n) => n + 1)} />
        </>
      )}
      {state?.state === "ok" && (
        <>
          <Text style={ui.name}>{state.file.fileName}</Text>
          <Text style={ui.metadata}>
            {[CHANNEL_FILE_KIND_LABELS[state.file.kind] ?? "File", formatFileSize(state.file.size)].filter(Boolean).join(" · ")}
          </Text>
          {state.file.state === "unavailable" ? (
            <Text style={ui.metadata}>Unavailable</Text>
          ) : (
            <Action
              title="Open"
              accessibilityLabel={`Open ${state.file.fileName}`}
              quiet
              busy={opening}
              onPress={() => void open(state.file)}
            />
          )}
          {!!error && (
            <Text accessibilityRole="alert" style={ui.error}>
              {error}
            </Text>
          )}
        </>
      )}
    </Box>
  );
}

function BoardLinkCard({
  target,
  canOpen,
  onOpenBoard,
  download,
}: {
  target: Extract<KnowledgeLinkTarget, { kind: "board" | "export" }>;
  canOpen: boolean;
  onOpenBoard: (target: { conversationId: string; boardId: string }) => void;
  download: KnowledgeDownload;
}) {
  const isExport = target.kind === "export";
  const [error, setError] = useState("");
  async function downloadExport() {
    if (target.kind !== "export") return;
    setError("");
    try {
      await download(boardExportDownloadPath(target.conversationId, target.boardId, target.exportId), `board-export-${target.exportId}`);
    } catch (e) {
      setError((e as Error)?.message || BOARD_DENIED_TEXT);
    }
  }
  return (
    <Box style={styles.linkCard} accessibilityLabel={isExport ? "Linked board export" : "Linked board"}>
      {!canOpen ? (
        <Text style={ui.metadata}>{BOARD_LINK_DENIED_TEXT}</Text>
      ) : (
        <>
          <Text style={ui.name}>{isExport ? "Board export" : "Board"}</Text>
          <Box style={styles.row}>
            {isExport && <Action title="Download export" quiet onPress={() => void downloadExport()} />}
            <Action
              title="Open board"
              quiet
              onPress={() => onOpenBoard({ conversationId: target.conversationId, boardId: target.boardId })}
            />
          </Box>
          {!!error && (
            <Text accessibilityRole="alert" style={ui.error}>
              {error}
            </Text>
          )}
        </>
      )}
    </Box>
  );
}

// Plain style objects (no StyleSheet at module load), like ConnectPresentation.
const styles: Record<string, ViewStyle & TextStyle> = {
  stack: { gap: space.sm },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
  card: {
    gap: space.xs,
    padding: space.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: metrics.radius,
    backgroundColor: colors.surface,
  },
  touch: { minHeight: metrics.touch, justifyContent: "center", gap: space.xs },
  item: {
    minHeight: metrics.touch,
    gap: space.xs,
    padding: space.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: metrics.radius,
  },
  selected: { borderColor: colors.focus, borderWidth: 2 },
  readOnly: {
    padding: space.md,
    borderRadius: metrics.radius,
    backgroundColor: colors.surfaceMuted,
    color: colors.text,
  },
  check: { minWidth: metrics.touch, minHeight: metrics.touch, alignItems: "center", justifyContent: "center" },
  h1: { fontSize: 22 },
  h2: { fontSize: 19 },
  quote: { borderLeftWidth: 3, borderLeftColor: colors.border, paddingLeft: space.sm, color: colors.secondary },
  code: { fontFamily: "monospace" },
  cards: { gap: space.xs, marginTop: space.xs },
  linkCard: {
    gap: space.xs,
    padding: space.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: metrics.radius,
    backgroundColor: colors.surfaceMuted,
  },
};
