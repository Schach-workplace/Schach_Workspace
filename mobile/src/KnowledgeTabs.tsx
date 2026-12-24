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
import { useMemo, useState } from "react";
import type { TextStyle, ViewStyle } from "react-native";
import { Box, Pressable, Text, TextInput } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { colors, metrics, space } from "./mobileTheme";
import { client } from "./client";
import {
  LINK_SHARED,
  SHARE_FAILED,
  knowledgeTransport,
  phoneDownload,
  phoneShare,
  shareLinkTo,
  type KnowledgeDownload,
  type KnowledgeRoom,
  type KnowledgeShare,
} from "./features/chat/boards/boardTransport";
import {
  ADDABLE,
  NUDGE,
  boardOverview,
  capital,
  clampCoord,
  elementLabel,
  fillOf,
  newItem,
  showText,
  useBoard,
  useDraft,
  type Change,
} from "./features/chat/boards/useBoard";
import { useBoardExports, useBoardList, useLinkedFile, useOpenFile, useRoomFiles } from "./features/chat/boards/useRoomKnowledge";
import { notAvailableText } from "./features/shell/accessRule";
import {
  BLOCK_STYLES,
  BLOCK_STYLE_LABELS,
  BOARD_COLORS,
  BOARD_ELEMENT_LABELS,
  BOARD_LIMITS,
  BOARD_LINK_DENIED_TEXT,
  canDeleteExport,
  draftGuard,
  boardExportDownloadPath,
  boardRefusalText,
  newElementId,
  type Board,
  type BoardElement,
  type BoardElementKind,
  type BoardExport,
  type BoardKind,
  type BoardReplica,
  type BoardTransport,
} from "../../shared/communication/boards";
import {
  CHANNEL_FILE_KIND_LABELS,
  LINK_DENIED_TEXT,
  filterChannelFiles,
  findKnowledgeLinks,
  formatFileSize,
  type ChannelFile,
  type ChannelFileKind,
  type KnowledgeLinkTarget,
} from "../../shared/communication/channelFiles";

// The logic lives in features/chat/boards (M11-T31.1). This is only the old look, until nothing opens it any more.
export { boardOverview, knowledgeTransport };
export type { KnowledgeDownload, KnowledgeShare };

const BOARD_DENIED_TEXT = boardRefusalText(404);

function shortDate(value: string) {
  const d = new Date(value);
  return !value || Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString();
}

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

type Shared = KnowledgeRoom;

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
      download: download ?? phoneDownload(companyId),
      share: share ?? phoneShare,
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

function FilesTab(room: Shared) {
  const { conversationId, download } = room;
  const { page, loading, problem, loadMore } = useRoomFiles(room);
  const { opening, openFile } = useOpenFile(download);
  const [openError, setOpenError] = useState("");
  const [notice, setNotice] = useState("");
  const [kind, setKind] = useState<ChannelFileKind | "all">("all");
  const [query, setQuery] = useState("");
  const error = openError || problem?.text;
  async function open(f: ChannelFile) {
    if (opening) return;
    setOpenError("");
    setOpenError(await openFile(conversationId, f));
  }
  async function shareLink(f: ChannelFile) {
    const ok = await shareLinkTo(room, { kind: "file", conversationId, mediaId: f.id });
    setNotice(ok ? LINK_SHARED : SHARE_FAILED);
  }
  if (problem?.kind === "unsupported") return <Text style={ui.subtitle}>{problem.text}</Text>;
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
  const { conversationId, initialBoardId } = props;
  const [notice, setNotice] = useState("");
  const [openId, setOpenId] = useState(initialBoardId);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<BoardKind>("board");
  const [problem, setProblem] = useState("");
  const list = useBoardList(props, !openId);
  const { boards, permissions, creating: busy } = list;
  const error = list.problem?.text;
  async function create() {
    setProblem("");
    const made = await list.create(kind, title);
    if (!made) return;
    if ("problem" in made) return setProblem(made.problem);
    setTitle("");
    setOpenId(made.board.id);
  }
  async function shareLink(board: Board) {
    const ok = await shareLinkTo(props, { kind: "board", conversationId, boardId: board.id });
    setNotice(ok ? LINK_SHARED : SHARE_FAILED);
  }
  if (openId) return <BoardEditor {...props} boardId={openId} onBack={() => setOpenId("")} />;
  if (list.problem?.kind === "unsupported") return <Text style={ui.subtitle}>{list.problem.text}</Text>;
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

function BoardEditor(props: BoardsTabProps & { boardId: string; onBack: () => void }) {
  const { conversationId, boardId, flushDelay, pollInterval, onBack } = props;
  const { replica, board, denied, editable, deletable, localError, change, deleting, remove } = useBoard(props, boardId, {
    flushDelay,
    pollInterval,
  });
  const [notice, setNotice] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  async function shareLink() {
    const ok = await shareLinkTo(props, { kind: "board", conversationId, boardId });
    setNotice(ok ? LINK_SHARED : SHARE_FAILED);
  }
  const error = localError || (denied && replica.board ? notAvailableText : replica.error);
  async function deleteBoard() {
    const gone = await remove();
    setConfirmDelete(false);
    if (gone) onBack();
  }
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
          <BoardExports room={props} boardId={boardId} replica={replica} />
        </>
      )}
    </Box>
  );
}

// --- Whiteboard items ----------------------------------------------------------------

function BoardItems({ replica, editable, change }: { replica: BoardReplica; editable: boolean; change: Change }) {
  const elements = replica.view();
  const [selected, setSelected] = useState("");
  const current = elements.find((e) => e.id === selected);
  function add(kind: BoardElementKind) {
    const id = newElementId();
    if (change(() => replica.insert(id, kind, newItem(kind, elements.length)))) setSelected(id);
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

function BoardExports({ room, boardId, replica }: { room: Shared; boardId: string; replica: BoardReplica }) {
  const { userId, conversationId, download } = room;
  const list = useBoardExports(room, boardId, replica);
  const { exports, busy, error, create } = list;
  const { opening, openExport } = useOpenFile(download);
  const [notice, setNotice] = useState("");
  const [confirming, setConfirming] = useState("");
  async function open(x: BoardExport) {
    if (opening) return;
    list.setError("");
    list.setError(await openExport(conversationId, boardId, x));
  }
  async function remove(x: BoardExport) {
    await list.remove(x);
    setConfirming("");
  }
  async function shareLink(x: BoardExport) {
    const ok = await shareLinkTo(room, { kind: "export", conversationId, boardId, exportId: x.id });
    setNotice(ok ? LINK_SHARED : SHARE_FAILED);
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
  const open = useMemo(() => download ?? phoneDownload(companyId), [download, companyId]);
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
  const { conversationId, mediaId } = target;
  const { file: state, retry } = useLinkedFile(transport, conversationId, mediaId);
  const { opening, openFile } = useOpenFile(download);
  const [error, setError] = useState("");
  async function open(file: ChannelFile) {
    if (opening) return;
    setError("");
    setError(await openFile(file.conversationId || conversationId, { ...file, id: file.id || mediaId }));
  }
  return (
    <Box style={styles.linkCard} accessibilityLabel="Linked file">
      {!state && <Text style={ui.metadata}>Checking access…</Text>}
      {state?.state === "denied" && <Text style={ui.metadata}>{LINK_DENIED_TEXT}</Text>}
      {state?.state === "error" && (
        <>
          <Text style={ui.metadata}>{state.message}</Text>
          <Action title="Retry" accessibilityLabel="Retry linked file" quiet onPress={retry} />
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
              busy={!!opening}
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
