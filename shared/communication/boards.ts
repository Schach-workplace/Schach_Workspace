// Connect 2.0 T048.02: shared boards and notes, the client half of the
// convergence model, shared by web and mobile.
//
// The server orders every accepted op batch into a gapless board revision;
// each element has its own version and every op names the version it was
// based on (backend/platform/connect_boards.go). A BoardReplica keeps:
//   - confirmed: the server's elements as last seen, and `revision`, the
//     last revision whose changes are all applied (so "changes since" never
//     skips a batch of someone else);
//   - inflight: the batch on the wire, with its idempotency key (a retry
//     after a lost answer resends the same key, so it is applied once);
//   - pending: local ops not sent yet (consecutive edits of one element are
//     coalesced).
// The view is confirmed + inflight + pending, so local edits show at once.
// On 409 board_conflict the replica takes the server's current elements and
// rebases: an op on an element deleted meanwhile is dropped (a delete wins),
// any other op is re-based on the current version and keeps only the fields
// this user changed. Because the server alone orders batches and every
// replica applies the server's results, all replicas converge once their
// ops are acknowledged and they read the changes since their revision.

export type BoardKind = "board" | "notes";
export type BoardElementKind = "sticky" | "text" | "rect" | "ellipse" | "line" | "block";
export type BlockStyle = "p" | "h1" | "h2" | "h3" | "bullet" | "number" | "todo" | "quote" | "code";

export interface BoardElementData {
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  text?: string;
  color?: string;
  points?: number[];
  order?: string;
  style?: BlockStyle;
  checked?: boolean;
}

export interface BoardElement {
  id: string;
  kind: BoardElementKind;
  version: number;
  deleted: boolean;
  data: BoardElementData;
  updatedBy: string;
  updatedRevision: number;
  updatedAt: string;
}

export interface Board {
  id: string;
  conversationId: string;
  kind: BoardKind;
  title: string;
  revision: number;
  elementCount: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface BoardPermissions {
  /** False: the board is shown read-only (viewer, archived room, announcement reader). */
  edit: boolean;
  /** False in an archived room (no new exports). */
  export: boolean;
  /** A room manager: deletes any board or export (absent from older servers). */
  manage?: boolean;
}

export interface BoardSnapshot {
  board: Board;
  revision: number;
  elements: BoardElement[];
  permissions: BoardPermissions;
}

export interface BoardChanges extends BoardSnapshot {
  /** The answer is too old or too large: reload the snapshot. */
  reset?: boolean;
}

export interface BoardExport {
  id: string;
  boardId: string;
  conversationId: string;
  format: "json" | "markdown";
  revision: number;
  createdBy: string;
  createdAt: string;
  fileName: string;
  size: number;
  sha256: string;
  mimeType: string;
  state: "clean" | "unavailable";
  expiresAt: string;
}

export type BoardPatch = { [K in keyof BoardElementData]?: BoardElementData[K] | null };

export type BoardOp =
  | { op: "set"; id: string; kind?: BoardElementKind; baseVersion: number; data: BoardPatch }
  | { op: "delete"; id: string; baseVersion: number };

/** Server bounds (backend/platform/connect_boards.go), checked early on the client. */
export const BOARD_LIMITS = {
  opsPerBatch: 100,
  requestBytes: 256 * 1024,
  elementBytes: 16 * 1024,
  textRunes: 4000,
  points: 400,
  coord: 100000,
  elements: 2000,
  titleRunes: 120,
  boardsPerRoom: 50,
  exportsPerBoard: 50,
  exportsPerUser: 5,
  orderKey: 64,
} as const;

export const BOARD_COLORS = ["yellow", "orange", "red", "pink", "purple", "blue", "green", "gray"] as const;
export const BLOCK_STYLES: readonly BlockStyle[] = ["p", "h1", "h2", "h3", "bullet", "number", "todo", "quote", "code"];
export const BLOCK_STYLE_LABELS: Record<BlockStyle, string> = {
  p: "Text",
  h1: "Heading 1",
  h2: "Heading 2",
  h3: "Heading 3",
  bullet: "Bullet",
  number: "Numbered",
  todo: "To-do",
  quote: "Quote",
  code: "Code",
};
export const BOARD_ELEMENT_LABELS: Record<BoardElementKind, string> = {
  sticky: "Sticky note",
  text: "Text",
  rect: "Rectangle",
  ellipse: "Ellipse",
  line: "Line",
  block: "Block",
};

const KIND_KEYS: Record<BoardElementKind, readonly (keyof BoardElementData)[]> = {
  sticky: ["x", "y", "w", "h", "text", "color", "order"],
  text: ["x", "y", "w", "h", "text", "color", "order"],
  rect: ["x", "y", "w", "h", "text", "color", "order"],
  ellipse: ["x", "y", "w", "h", "text", "color", "order"],
  line: ["x", "y", "points", "color", "order"],
  block: ["order", "style", "text", "checked"],
};

export function elementKindsFor(kind: BoardKind): BoardElementKind[] {
  return kind === "notes" ? ["block"] : ["sticky", "text", "rect", "ellipse", "line"];
}

// --- Paths (relative to /companies/{cid}) ---------------------------------

const enc = encodeURIComponent;
export const boardsPath = (conversationId: string) => `/conversations/${enc(conversationId)}/boards`;
export const boardPath = (conversationId: string, boardId: string) => `${boardsPath(conversationId)}/${enc(boardId)}`;
export const boardChangesPath = (conversationId: string, boardId: string, since: number) =>
  `${boardPath(conversationId, boardId)}/changes?since=${since}`;
export const boardOpsPath = (conversationId: string, boardId: string) => `${boardPath(conversationId, boardId)}/ops`;
export const boardExportsPath = (conversationId: string, boardId: string) => `${boardPath(conversationId, boardId)}/exports`;
export const boardExportPath = (conversationId: string, boardId: string, exportId: string) =>
  `${boardExportsPath(conversationId, boardId)}/${enc(exportId)}`;
export const boardExportDownloadPath = (conversationId: string, boardId: string, exportId: string) =>
  `${boardExportPath(conversationId, boardId, exportId)}/download`;

/** Who may delete a board: its creator while they can edit, or a room manager. */
export function canDeleteBoard(board: Pick<Board, "createdBy">, permissions: BoardPermissions, userId: string): boolean {
  return !!permissions.manage || (permissions.edit && board.createdBy === userId);
}

/** Who may delete an export: its creator, or a room manager. */
export function canDeleteExport(x: Pick<BoardExport, "createdBy">, permissions: BoardPermissions, userId: string): boolean {
  return !!permissions.manage || x.createdBy === userId;
}

// --- Validation (the server checks again) ---------------------------------------

const ORDER = /^[0-9a-z]{1,64}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
const runes = (s: string) => [...s].length;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

/** Why a patch would be refused for this kind, or "" when it is valid. */
export function boardPatchProblem(kind: BoardElementKind, patch: BoardPatch): string {
  for (const [key, value] of Object.entries(patch)) {
    if (!KIND_KEYS[kind].includes(key as keyof BoardElementData)) return `A ${BOARD_ELEMENT_LABELS[kind].toLowerCase()} has no ${key}.`;
    if (value === null || value === undefined) continue;
    const num = (v: unknown, low: number) => typeof v === "number" && Number.isFinite(v) && v >= low && v <= BOARD_LIMITS.coord;
    switch (key) {
      case "x":
      case "y":
        if (!num(value, -BOARD_LIMITS.coord)) return "The position is outside the board.";
        break;
      case "w":
      case "h":
        if (!num(value, 0)) return "The size is outside the board.";
        break;
      case "text":
        if (typeof value !== "string" || runes(value) > BOARD_LIMITS.textRunes || CONTROL.test(value))
          return `Text allows up to ${BOARD_LIMITS.textRunes} characters.`;
        break;
      case "color":
        if (typeof value !== "string" || !((BOARD_COLORS as readonly string[]).includes(value) || HEX.test(value))) return "Choose a listed color.";
        break;
      case "order":
        if (typeof value !== "string" || !ORDER.test(value)) return "The position key is not valid.";
        break;
      case "style":
        if (!BLOCK_STYLES.includes(value as BlockStyle)) return "Choose a listed block style.";
        break;
      case "checked":
        if (typeof value !== "boolean") return "A to-do is checked or not.";
        break;
      case "points":
        if (!Array.isArray(value) || value.length > BOARD_LIMITS.points || !value.every((v) => num(v, -BOARD_LIMITS.coord)))
          return `A line allows up to ${BOARD_LIMITS.points} coordinates.`;
        break;
    }
  }
  return "";
}

export function boardTitleProblem(title: string): string {
  const t = title.trim();
  if (!t || runes(t) > BOARD_LIMITS.titleRunes || /[\n\t]/.test(t) || CONTROL.test(t))
    return `A title has 1 to ${BOARD_LIMITS.titleRunes} characters on one line.`;
  return "";
}

// --- Order keys (notes block order, board z-order) -------------------------------

const DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz";

function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    let n = 0;
    while ((a[n] ?? "0") === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = a ? DIGITS.indexOf(a[0]) : 0;
  const db = b !== null ? DIGITS.indexOf(b[0]) : DIGITS.length;
  if (db - da > 1) return DIGITS[Math.round((da + db) / 2)];
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS[da] + midpoint(a.slice(1), null);
}

/**
 * An order key strictly between a and b (either may be absent). Keys sort
 * as plain strings on every client and on the server. Equal keys have no key
 * between them, and a key longer than the server's 64 characters is never
 * cut short (that would make ties): both throw, and orderAt places an
 * element by respacing its neighbours instead.
 */
export function orderBetween(a?: string, b?: string): string {
  const lo = a ?? "";
  const hi = b === undefined ? null : b;
  if (hi !== null && lo >= hi) throw new Error(lo === hi ? "orderBetween: equal keys have no key between them" : "orderBetween: a must sort before b");
  const key = hi === null ? orderAfter(lo) : midpoint(lo, hi);
  if (key.length > BOARD_LIMITS.orderKey) throw new Error("orderBetween: the key would exceed 64 characters");
  return key;
}

/** The shortest key after lo: appends grow by one character per 35. */
function orderAfter(lo: string): string {
  for (let i = 0; i < lo.length; i++) {
    const d = DIGITS.indexOf(lo[i]);
    if (d < DIGITS.length - 1) return lo.slice(0, i) + DIGITS[d + 1];
  }
  return lo + "1";
}

/** Keys longer than this are respaced before they get near the 64 cap. */
export const ORDER_REKEY_LENGTH = 24;
/** Respaced keys are at most this long (the window grows until they fit). */
const ORDER_SPACED_LENGTH = 8;

// Respacing works on keys of up to 10 base-36 digits: 36^10 < 2^53, so
// plain numbers stay exact (no BigInt, which older mobile engines lack).
const MAX_SPACED_DIGITS = 10;
function keyValue(key: string, digits: number): number {
  let v = 0;
  for (let i = 0; i < digits; i++) v = v * 36 + (i < key.length ? DIGITS.indexOf(key[i]) : 0);
  return v;
}
function keyText(value: number, digits: number): string {
  let out = "";
  for (let i = 0; i < digits; i++) {
    out = DIGITS[value % 36] + out;
    value = Math.floor(value / 36);
  }
  return out.replace(/0+$/, "");
}

/** n evenly spaced keys strictly between lo and hi (null: the end), or null when they need more than maxDigits. */
function spacedKeys(lo: string, hi: string | null, n: number, maxDigits: number): string[] | null {
  for (let digits = 1; digits <= Math.min(maxDigits, MAX_SPACED_DIGITS); digits++) {
    const low = keyValue(lo, digits);
    // A lo longer than digits rounds down; the keys must stay above it.
    const floor = lo.length > digits ? low + 1 : low;
    const high = hi === null ? 36 ** digits : keyValue(hi, digits);
    const step = Math.floor((high - floor) / (n + 1));
    if (step < 1) continue;
    const keys: string[] = [];
    for (let i = 1; i <= n; i++) keys.push(keyText(floor + step * i, digits));
    // Valid only when strictly increasing and inside (lo, hi) as strings.
    let prev = lo;
    let valid = true;
    for (const k of keys) {
      if (!k || k <= prev) valid = false;
      prev = k;
    }
    if (valid && (hi === null || prev < hi)) return keys;
  }
  return null;
}

export interface OrderPlacement {
  /** The new element's key. */
  order: string;
  /** Neighbours that get new keys first (ties or keys grown too long). */
  moves: Array<{ id: string; order: string }>;
}

/**
 * The key for a new element at position index of the sorted elements. When
 * the neighbours tie (concurrent inserts) or the key would grow past
 * ORDER_REKEY_LENGTH, a window of neighbours around the position is respaced
 * between the keys just outside it (the window grows until short keys fit;
 * at most the whole list), and those neighbours move.
 */
export function orderAt(sorted: ReadonlyArray<{ id: string; data: BoardElementData }>, index: number): OrderPlacement {
  const n = sorted.length;
  const at = Math.max(0, Math.min(n, index));
  const key = (i: number) => sorted[i]?.data.order ?? "";
  const lo = at > 0 ? key(at - 1) : undefined;
  const hi = at < n ? key(at) : undefined;
  try {
    const order = orderBetween(lo || undefined, hi);
    if (order.length <= ORDER_REKEY_LENGTH) return { order, moves: [] };
  } catch {
    // ties, or the key would be too long: respace below
  }
  for (let radius = 1; ; radius *= 2) {
    const from = Math.max(0, at - radius);
    const to = Math.min(n, at + radius);
    const below = from > 0 ? key(from - 1) : "";
    const above = to < n ? key(to) : null;
    const whole = from === 0 && to === n;
    const keys = above === null || below < above ? spacedKeys(below, above, to - from + 1, whole ? MAX_SPACED_DIGITS : ORDER_SPACED_LENGTH) : null;
    if (keys) {
      const moves: OrderPlacement["moves"] = [];
      let order = "";
      let k = 0;
      for (let i = from; i <= to; i++) {
        if (i === at) order = keys[k++];
        if (i < to) {
          const next = keys[k++];
          if (sorted[i].data.order !== next) moves.push({ id: sorted[i].id, order: next });
        }
      }
      return { order, moves };
    }
    if (whole) throw new Error("orderAt: no room for another key");
  }
}

export function sortElements<T extends { id: string; data: BoardElementData }>(elements: T[]): T[] {
  return elements.sort((a, b) => {
    const x = a.data.order ?? "";
    const y = b.data.order ?? "";
    if (x !== y) return x < y ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

// --- Replica ----------------------------------------------------------------------

/** One HTTP exchange. A network failure resolves with status 0 (never throws). */
export type BoardTransport = (method: "GET" | "POST" | "DELETE", path: string, body?: unknown) => Promise<{ status: number; body: any }>;

export class ReadOnlyBoardError extends Error {
  constructor() {
    super("This board is read-only for you.");
    this.name = "ReadOnlyBoardError";
  }
}

export type BoardSyncState = "idle" | "saving" | "offline" | "denied";

let keySeq = 0;
function newKey(): string {
  keySeq = (keySeq + 1) % 1_000_000;
  const random = Math.random().toString(36).slice(2, 10);
  return `op-${Date.now().toString(36)}-${random}-${keySeq}`;
}

function newer(a: BoardElement | undefined, b: BoardElement): boolean {
  return !a || b.version > a.version || (b.version === a.version && b.updatedRevision > a.updatedRevision);
}

function applyPatch(data: BoardElementData, patch: BoardPatch): BoardElementData {
  const next: Record<string, unknown> = { ...data };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined) delete next[k];
    else next[k] = Array.isArray(v) ? [...v] : v;
  }
  return next as BoardElementData;
}

/**
 * The expectation of a field edited from a draft (see DraftField): the
 * element's version and the field as shown when editing began. If someone
 * else changed the field meanwhile, the edit is not applied over theirs.
 */
export interface DraftGuard {
  version: number;
  shown: string;
  /** The field as the editor shows it (the same formatting as `shown`). */
  show: (data: BoardElementData) => string;
}

interface GuardEntry {
  keys: string[];
  shown: string;
  show: (data: BoardElementData) => string;
}

/** A local op; guards never go on the wire. */
type LocalOp = BoardOp & { guards?: GuardEntry[] };

function wire(op: LocalOp): BoardOp {
  const { guards: _guards, ...rest } = op;
  return rest as BoardOp;
}

function omitKeys(patch: BoardPatch, keys: readonly string[]): BoardPatch {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) if (!keys.includes(k)) out[k] = v;
  return out as BoardPatch;
}

function pickKeys(patch: BoardPatch, keys: readonly string[]): BoardPatch {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) if (keys.includes(k)) out[k] = v;
  return out as BoardPatch;
}

/** A draft edit that was not applied because someone else changed the same field. */
export interface BoardDraftConflict {
  id: string;
  /** The edit that was not applied ("Use mine" applies it over theirs). */
  patch: BoardPatch;
  /** The item was deleted meanwhile. */
  deleted: boolean;
}

/** A batch refusal the server gave for one op (the rest of the batch was sent). */
export interface BoardRefusedOp {
  id: string;
  message: string;
}

const SPLITTABLE = new Set([400, 413, 422]);

export class BoardReplica {
  board: Board | null = null;
  /** Last revision whose changes are all applied. */
  revision = 0;
  permissions: BoardPermissions = { edit: false, export: false };
  /** The last refusal shown to the user ("" when none). */
  error = "";
  state: BoardSyncState = "idle";
  /** The last draft edit that met someone else's change, until resolved. */
  conflict: BoardDraftConflict | null = null;
  /** Ops the server refused one by one (their other edits were saved). */
  refused: BoardRefusedOp[] = [];
  private confirmed = new Map<string, BoardElement>();
  private inflight: { key: string; ops: LocalOp[] } | null = null;
  /** Batches split from a refused one (or rebased), sent before `pending`. */
  private queued: LocalOp[][] = [];
  private pending: LocalOp[] = [];
  private listeners = new Set<() => void>();
  private flushing: Promise<void> | null = null;

  constructor(
    readonly conversationId: string,
    readonly boardId: string,
  ) {}

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  private emit() {
    for (const fn of [...this.listeners]) fn();
  }

  get loaded() {
    return this.board !== null;
  }
  get hasUnsaved() {
    return this.pending.length > 0 || this.inflight !== null || this.queued.length > 0;
  }

  private local(): LocalOp[] {
    return [...(this.inflight?.ops ?? []), ...this.queued.flat(), ...this.pending];
  }

  load(snapshot: BoardSnapshot) {
    this.board = snapshot.board;
    this.permissions = snapshot.permissions;
    this.revision = snapshot.revision;
    this.confirmed = new Map(snapshot.elements.map((e) => [e.id, e]));
    if (!snapshot.permissions.edit) this.dropLocal();
    this.emit();
  }

  /** Applies a "changes since" answer; false when the snapshot must be reloaded. */
  applyChanges(changes: BoardChanges): boolean {
    if (changes.reset) return false;
    this.board = changes.board;
    this.permissions = changes.permissions;
    for (const e of changes.elements) this.accept(e);
    if (changes.revision > this.revision) this.revision = changes.revision;
    if (!changes.permissions.edit) this.dropLocal();
    this.emit();
    return true;
  }

  private accept(e: BoardElement) {
    if (newer(this.confirmed.get(e.id), e)) this.confirmed.set(e.id, e);
  }

  private dropLocal() {
    this.pending = [];
    this.queued = [];
    this.inflight = null;
  }

  /** The elements to show: confirmed state with every unacknowledged local op applied. */
  view(): BoardElement[] {
    const out = new Map<string, BoardElement>();
    for (const [id, e] of this.confirmed) if (!e.deleted) out.set(id, e);
    for (const op of this.local()) {
      const current = out.get(op.id);
      if (op.op === "delete") {
        out.delete(op.id);
        continue;
      }
      if (!current) {
        const stored = this.confirmed.get(op.id);
        if (stored?.deleted || !op.kind) continue;
        out.set(op.id, { id: op.id, kind: op.kind, version: 0, deleted: false, data: applyPatch({}, op.data), updatedBy: "", updatedRevision: 0, updatedAt: "" });
        continue;
      }
      out.set(op.id, { ...current, data: applyPatch(current.data, op.data) });
    }
    return sortElements([...out.values()]);
  }

  element(id: string): BoardElement | undefined {
    return this.view().find((e) => e.id === id);
  }

  private base(id: string) {
    const c = this.confirmed.get(id);
    return c ? c.version : 0;
  }

  /** Creates or changes an element locally (null removes a property). */
  set(id: string, patch: BoardPatch, kind?: BoardElementKind, options: { baseVersion?: number; guard?: GuardEntry } = {}) {
    if (!this.permissions.edit) throw new ReadOnlyBoardError();
    const existing = this.element(id);
    // A delete is final: a deleted ID is never reused (new elements get new IDs).
    const deleted = this.confirmed.get(id)?.deleted || this.local().some((op) => op.id === id && op.op === "delete");
    if (!existing && deleted) throw new Error("This item was deleted.");
    const k = existing?.kind ?? kind;
    if (!k) throw new Error("A new element needs a kind.");
    const problem = boardPatchProblem(k, patch);
    if (problem) throw new Error(problem);
    const baseVersion = options.baseVersion ?? this.base(id);
    const last = this.pending[this.pending.length - 1];
    if (last && last.op === "set" && last.id === id && last.baseVersion === baseVersion) {
      last.data = { ...last.data, ...patch };
      // The earliest expectation of a field stands: the server has not seen
      // the later drafts yet.
      if (options.guard && !last.guards?.some((g) => g.keys.join() === options.guard!.keys.join())) last.guards = [...(last.guards ?? []), options.guard];
    } else {
      const op: LocalOp = { op: "set", id, baseVersion, data: { ...patch } };
      // Until the server confirmed the element, every op names its kind, so
      // it still creates it if the earlier create was refused.
      if (!this.confirmed.has(id)) op.kind = k;
      if (options.guard) op.guards = [options.guard];
      this.pending.push(op);
    }
    this.error = "";
    this.emit();
  }

  /**
   * Commits a field edited from a draft. When the field still shows what it
   * showed when editing began, the edit is based on the current version;
   * when someone else changed it meanwhile, it is based on the version seen
   * then, so the server refuses it (409) and the replica keeps their change
   * and reports the conflict instead of overwriting it.
   */
  commitDraft(id: string, patch: BoardPatch, guard: DraftGuard) {
    const current = this.element(id);
    if (!current) {
      if (this.permissions.edit) {
        this.conflict = { id, patch, deleted: true };
        this.error = DRAFT_DELETED_TEXT;
        this.emit();
      }
      return;
    }
    const entry: GuardEntry = { keys: Object.keys(patch), shown: guard.shown, show: guard.show };
    const unchanged = guard.show(current.data) === guard.shown;
    this.set(id, patch, undefined, { guard: entry, baseVersion: unchanged ? undefined : guard.version });
  }

  /** Applies the conflicting draft edit over the other change (an explicit choice). */
  keepMine() {
    const c = this.conflict;
    this.conflict = null;
    this.error = "";
    if (c && !c.deleted && this.element(c.id)) this.set(c.id, c.patch);
    else this.emit();
  }

  /** Keeps the other change and forgets the conflicting draft edit. */
  dismissConflict() {
    this.conflict = null;
    this.error = "";
    this.refused = [];
    this.emit();
  }

  /**
   * Inserts a new element at position index of the view (the end by
   * default), respacing neighbours whose keys tie or grew too long.
   */
  insert(id: string, kind: BoardElementKind, patch: BoardPatch, index = Number.POSITIVE_INFINITY): string {
    if (!this.permissions.edit) throw new ReadOnlyBoardError();
    const problem = boardPatchProblem(kind, patch);
    if (problem) throw new Error(problem);
    const { order, moves } = orderAt(this.view(), index);
    for (const m of moves) this.set(m.id, { order: m.order });
    this.set(id, { ...patch, order }, kind);
    return order;
  }

  /** Deletes an element locally. */
  remove(id: string) {
    if (!this.permissions.edit) throw new ReadOnlyBoardError();
    const known = this.confirmed.has(id) || !!this.inflight?.ops.some((op) => op.id === id);
    this.pending = this.pending.filter((op) => op.id !== id);
    this.queued = this.queued.map((batch) => batch.filter((op) => op.id !== id)).filter((batch) => batch.length > 0);
    if (known) this.pending.push({ op: "delete", id, baseVersion: this.base(id) });
    this.emit();
  }

  /** Loads the snapshot. */
  async open(transport: BoardTransport): Promise<boolean> {
    const r = await transport("GET", boardPath(this.conversationId, this.boardId));
    if (r.status === 200) {
      this.state = this.hasUnsaved ? this.state : "idle";
      this.load(r.body as BoardSnapshot);
      return true;
    }
    this.fail(r.status, r.body);
    return false;
  }

  /** Reads the changes since `revision` (reloading the snapshot when asked). */
  async poll(transport: BoardTransport): Promise<boolean> {
    if (!this.loaded) return this.open(transport);
    const r = await transport("GET", boardChangesPath(this.conversationId, this.boardId, this.revision));
    if (r.status !== 200) {
      this.fail(r.status, r.body);
      return false;
    }
    if (this.state === "offline" || this.state === "denied") this.state = this.hasUnsaved ? "saving" : "idle";
    if (!this.applyChanges(r.body as BoardChanges)) return this.open(transport);
    return true;
  }

  /** Sends unacknowledged ops until none are left or the server cannot be reached. */
  flush(transport: BoardTransport): Promise<void> {
    if (this.flushing) return this.flushing;
    this.flushing = this.flushLoop(transport).finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private async flushLoop(transport: BoardTransport) {
    let conflicts = 0;
    while (this.hasUnsaved) {
      if (!this.inflight) {
        const next = this.queued.shift() ?? this.pending.splice(0, BOARD_LIMITS.opsPerBatch);
        this.inflight = { key: newKey(), ops: next };
      }
      const batch = this.inflight;
      this.state = "saving";
      this.emit();
      const r = await transport("POST", boardOpsPath(this.conversationId, this.boardId), { clientOpId: batch.key, ops: batch.ops.map(wire) });
      if (this.inflight !== batch) return; // reset meanwhile
      if (r.status === 200) {
        const body = r.body as BoardSnapshot & { revision: number };
        const waiting = [...this.queued.flat(), ...this.pending];
        for (const e of body.elements ?? []) {
          this.accept(e);
          // Ops queued while this batch was on the wire were based on the
          // version it replaced; they now follow the acknowledged one.
          for (const op of waiting) if (op.id === e.id && op.baseVersion === e.version - 1) op.baseVersion = e.version;
        }
        if (body.board) this.board = body.board;
        // Only a contiguous answer moves the synced revision; otherwise
        // the next poll reads the batches in between.
        if (body.revision === this.revision + 1) this.revision = body.revision;
        this.inflight = null;
        this.state = "idle";
        conflicts = 0;
        this.emit();
        continue;
      }
      if (r.status === 409 && r.body?.error?.code === "board_conflict") {
        this.rebase(batch.ops, r.body.conflicts ?? []);
        if (++conflicts >= 3) {
          // A busy element: stop here; the rebased ops wait for the next flush.
          this.state = "idle";
          this.emit();
          return;
        }
        continue;
      }
      if (r.status === 0 || r.status === 408 || r.status === 429 || r.status >= 500) {
        // Unknown outcome: keep the batch and its key, so the retry is
        // applied once (the server replays a recorded key).
        this.state = "offline";
        this.emit();
        return;
      }
      if (SPLITTABLE.has(r.status) || r.body?.error?.code === "board_limit" || r.body?.error?.code === "board_payload_too_large") {
        // A batch is atomic: one bad op refuses all of it. Split it until
        // the refused ops are found; the others are saved, and only the
        // refused ones are dropped (and named).
        this.inflight = null;
        if (batch.ops.length > 1) {
          const half = Math.ceil(batch.ops.length / 2);
          this.queued.unshift(batch.ops.slice(0, half), batch.ops.slice(half));
          continue;
        }
        const op = batch.ops[0];
        const kind = this.element(op.id)?.kind ?? (op.op === "set" ? op.kind : undefined);
        const what = kind ? BOARD_ELEMENT_LABELS[kind] : "A change";
        const reason = r.status === 413 || r.body?.error?.code === "board_payload_too_large" ? "it is too large" : r.body?.error?.message || "it was refused";
        const message = `${what} was not saved: ${reason.replace(/\.$/, "")}.`;
        this.refused = [...this.refused.slice(-19), { id: op.id, message }];
        this.error = message;
        this.emit();
        continue;
      }
      // A definitive refusal of the whole board (gone, no access, no right
      // to edit): local edits are dropped, the view falls back to the server.
      this.inflight = null;
      this.fail(r.status, r.body);
      if (r.status === 409) this.error = "Someone else changed the same items; reload to see the latest version.";
    }
    this.state = "idle";
    this.emit();
  }

  /** Takes the server's current elements and re-bases the refused batch on them. */
  private rebase(ops: LocalOp[], conflicts: Array<{ id: string; element: BoardElement | null }>) {
    const conflicted = new Set<string>();
    for (const c of conflicts) {
      conflicted.add(c.id);
      if (c.element) this.accept(c.element);
    }
    const rebased: LocalOp[] = [];
    for (const op of ops) {
      if (!conflicted.has(op.id)) {
        rebased.push(op);
        continue;
      }
      const current = this.confirmed.get(op.id);
      if (!current || current.deleted) {
        // A delete wins; a draft edit of it is reported.
        if (op.op === "set" && op.guards?.length) this.noteConflict(op.id, op.data, true);
        continue;
      }
      if (op.op === "set" && op.guards?.length) {
        // A field someone else changed since the draft began keeps their
        // value; the draft edit of it is reported, the rest is re-based.
        const clashed = op.guards.filter((g) => g.show(current.data) !== g.shown);
        if (clashed.length) {
          const keys = clashed.flatMap((g) => g.keys);
          this.noteConflict(op.id, pickKeys(op.data, keys), false);
          const data = omitKeys(op.data, keys);
          if (Object.keys(data).length) rebased.push({ ...op, data, guards: op.guards.filter((g) => !clashed.includes(g)), baseVersion: current.version });
          continue;
        }
      }
      rebased.push({ ...op, baseVersion: current.version });
    }
    // Later local ops of the conflicted elements follow the current version
    // too, except draft edits, whose expectation is checked when they are sent.
    for (const op of [...this.queued.flat(), ...this.pending]) {
      const current = this.confirmed.get(op.id);
      if (conflicted.has(op.id) && current && !(op.op === "set" && op.guards?.length)) op.baseVersion = current.version;
    }
    this.inflight = null;
    if (rebased.length) this.queued.unshift(rebased);
    this.emit();
  }

  private noteConflict(id: string, patch: BoardPatch, deleted: boolean) {
    this.conflict = { id, patch, deleted };
    this.error = deleted ? DRAFT_DELETED_TEXT : DRAFT_CONFLICT_TEXT;
  }

  private fail(status: number, body: any) {
    const code = body?.error?.code ?? "";
    if (status === 0 || status >= 500 || status === 408 || status === 429) {
      this.state = "offline";
    } else if (status === 404 || status === 401) {
      this.state = "denied";
      this.error = "This board is not available to you.";
      this.dropLocal();
    } else if (status === 403) {
      this.permissions = { ...this.permissions, edit: false };
      this.dropLocal();
      this.error = "You can no longer edit this board.";
    } else if (status === 413 || code === "board_payload_too_large") {
      this.error = "That change is too large for the board.";
    } else if (code === "board_limit") {
      this.error = body?.error?.message || "The board is full.";
    } else {
      this.error = body?.error?.message || "The change was refused.";
    }
    this.emit();
  }

  /** Forgets local state (scope reset). */
  reset() {
    this.dropLocal();
    this.confirmed.clear();
    this.board = null;
    this.revision = 0;
    this.permissions = { edit: false, export: false };
    this.conflict = null;
    this.refused = [];
    this.listeners.clear();
  }
}

export const DRAFT_CONFLICT_TEXT = "Someone else changed this while you were editing it. Their version is shown; your change was not saved.";
export const DRAFT_DELETED_TEXT = "This item was deleted while you were editing it; your change was not saved.";

/** What a draft commits: the new text and the expectation from when editing began. */
export interface DraftCommit {
  value: string;
  focus: { value: string; version: number };
}

/**
 * The text a draft is stored and shown as, or null while it is not a value
 * (an empty or half-typed number): such a draft is not committed.
 */
export type DraftNormalise = (raw: string) => string | null;

/** A coordinate draft as stored: a whole number inside the board. */
export const normaliseCoord: DraftNormalise = (raw) => {
  const n = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(n)) return null;
  return String(Math.round(Math.max(-BOARD_LIMITS.coord, Math.min(BOARD_LIMITS.coord, n))));
};

/**
 * A text field edited locally and committed on blur or after a pause. It
 * remembers the field and the element version when editing began (focus or
 * first keystroke); a commit happens only when the draft differs from what
 * was shown then, and carries that expectation (see BoardReplica.commitDraft),
 * so focusing and leaving a field never writes its stale copy over someone
 * else's change. While the reader edits here, others' changes do not replace
 * the draft; afterwards the field shows the current value again.
 */
export class DraftField {
  draft: string;
  private value: string;
  private version: number;
  private focused = false;
  private focus: { value: string; version: number } | null = null;

  constructor(
    value: string,
    version: number,
    private normalise: DraftNormalise = (raw) => raw,
  ) {
    this.draft = value;
    this.value = value;
    this.version = version;
  }

  /** The element changed; returns the text to show. */
  sync(value: string, version: number): string {
    this.value = value;
    this.version = version;
    if (!this.focused && this.focus === null) this.draft = value;
    return this.draft;
  }

  begin() {
    this.focused = true;
    if (!this.focus) this.focus = { value: this.value, version: this.version };
  }

  edit(next: string) {
    if (!this.focus) this.focus = { value: this.value, version: this.version };
    this.draft = next;
  }

  /**
   * The commit due now (a pause in typing), or null. Editing goes on. The
   * commit and the next expectation are the normalised text, which is what
   * the field shows once stored: "1.0" saved as 1 is no change by others.
   */
  take(): DraftCommit | null {
    const f = this.focus;
    if (!f || this.draft === f.value) return null;
    const next = this.normalise(this.draft);
    if (next === null || next === f.value) return null;
    const out: DraftCommit = { value: next, focus: { ...f } };
    f.value = next;
    return out;
  }

  /** Editing ends (blur, unmount): the last commit, or null. */
  end(): DraftCommit | null {
    const out = this.take();
    this.focused = false;
    this.focus = null;
    this.draft = out ? out.value : this.value;
    return out;
  }

  /** A pause in typing: commits while focused, ends an edit made without focus. */
  pause(): DraftCommit | null {
    return this.focused ? this.take() : this.end();
  }
}

/** The DraftGuard of a commit, for a field shown by `show`. */
export function draftGuard(commit: DraftCommit, show: (data: BoardElementData) => string): DraftGuard {
  return { version: commit.focus.version, shown: commit.focus.value, show };
}

// --- Scoped registry ----------------------------------------------------------------

/**
 * Open board replicas per server, company, user, room and board. They hold
 * private room content and unsent edits, so they are a scoped store
 * ("boards"): every scope reset drops them.
 */
class BoardReplicas {
  private replicas = new Map<string, BoardReplica>();
  key(serverOrigin: string, companyId: string, userId: string, conversationId: string, boardId: string) {
    return [serverOrigin, companyId, userId, conversationId, boardId].join("\u0000");
  }
  get(key: string, conversationId: string, boardId: string): BoardReplica {
    let r = this.replicas.get(key);
    if (!r) {
      r = new BoardReplica(conversationId, boardId);
      this.replicas.set(key, r);
    }
    return r;
  }
  size() {
    return this.replicas.size;
  }
  clear() {
    for (const r of this.replicas.values()) r.reset();
    this.replicas.clear();
  }
}

export const boardReplicas = new BoardReplicas();

export function clearBoardReplicas() {
  boardReplicas.clear();
}

/** A new element ID (client generated, so offline creation works). */
export function newElementId(): string {
  return `el-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** A client key for an idempotent board create. */
export function newBoardKey(): string {
  return `board-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** The next order key after the last element (append). */
export function appendOrder(elements: readonly BoardElement[]): string {
  const last = elements.map((e) => e.data.order ?? "").filter(Boolean).sort().pop();
  return orderBetween(last, undefined);
}

/** Shown for a board or export link the reader cannot open (no access, or gone). */
export const BOARD_LINK_DENIED_TEXT = "You don't have access to this board, or it is no longer available.";

export function boardRefusalText(status: number, code?: string, message?: string): string {
  if (status === 404) return "This board is not available to you.";
  if (status === 403) return "You can't change boards in this conversation.";
  if (code === "board_limit") return message || "The limit was reached.";
  if (status === 413) return "That is too large.";
  if (status === 503) return message || "The service is temporarily unavailable. Try again in a moment.";
  return message || "The request was refused.";
}
