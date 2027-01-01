// Connect 2.0 T048.01: the files tab of a room and independently scoped
// links to files, boards and board exports, shared by web and mobile.
//
// A link carries IDs only (company, source room, and the file, board or
// export). Opening it always goes through the source room's own scoped
// read: the server answers 404 to anyone who cannot read the source room
// right now, whatever room the link was posted in. A link never grants
// access, and access loss ends it at the next request (QA-048-02).

export type ChannelFileKind = "image" | "audio" | "video" | "document";

export interface ChannelFile {
  id: string;
  conversationId: string;
  messageId: string;
  userId: string;
  fileName: string;
  size: number;
  mimeType: string;
  sha256: string;
  kind: ChannelFileKind;
  /** "unavailable": the server lost the stored bytes (restore pending). */
  state: "clean" | "unavailable";
  sequence: number;
  createdAt: string;
}

export interface ChannelFilesPage {
  files: ChannelFile[];
  nextCursor?: string;
}

export const CHANNEL_FILES_PAGE = 50;

// --- Paths (relative to /companies/{cid}) ---------------------------------

const enc = encodeURIComponent;
export const channelFilesPath = (conversationId: string, before?: string, limit = CHANNEL_FILES_PAGE) =>
  `/conversations/${enc(conversationId)}/files?limit=${limit}` + (before ? `&before=${enc(before)}` : "");
export const channelFilePath = (conversationId: string, mediaId: string) =>
  `/conversations/${enc(conversationId)}/files/${enc(mediaId)}`;
export const channelFileDownloadPath = (conversationId: string, mediaId: string) =>
  `/conversations/${enc(conversationId)}/media/${enc(mediaId)}/download`;

// --- Links -------------------------------------------------------------------

export type KnowledgeLinkTarget =
  | { kind: "file"; companyId?: string; conversationId: string; mediaId: string }
  | { kind: "board"; companyId?: string; conversationId: string; boardId: string }
  | { kind: "export"; companyId?: string; conversationId: string; boardId: string; exportId: string };

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const ORIGIN = /^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?$/i;

function origin(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  return ORIGIN.test(trimmed) ? trimmed.toLowerCase() : "";
}

/** The link to a file, board or export, or "" when an ID or the origin is not valid. */
export function knowledgeLink(server: string, companyId: string, target: KnowledgeLinkTarget): string {
  const base = origin(server);
  const values: Array<[string, string]> = [
    ["company", companyId],
    ["conversation", target.conversationId],
  ];
  if (target.kind === "file") values.push(["file", target.mediaId]);
  else values.push(["board", target.boardId]);
  if (target.kind === "export") values.push(["export", target.exportId]);
  if (!base || !values.every(([, v]) => ID.test(v))) return "";
  return `${base}/#connect?` + values.map(([k, v]) => `${k}=${v}`).join("&");
}

/**
 * The target of a knowledge link for this server, or null. Only the exact
 * shapes built above are accepted; a message link is not a knowledge link.
 */
export function parseKnowledgeLink(link: string, server: string): KnowledgeLinkTarget | null {
  const base = origin(server);
  const prefix = `${base}/#connect?`;
  if (!base || link.slice(0, prefix.length).toLowerCase() !== prefix) return null;
  const values: Record<string, string> = {};
  for (const pair of link.slice(prefix.length).split("&")) {
    const [key, value, extra] = pair.split("=");
    if (extra !== undefined || !["company", "conversation", "file", "board", "export"].includes(key) || key in values) return null;
    if (!ID.test(value ?? "")) return null;
    values[key] = value;
  }
  const common = { ...(values.company ? { companyId: values.company } : {}), conversationId: values.conversation };
  if (!values.conversation) return null;
  if (values.file && !values.board && !values.export) return { kind: "file", ...common, mediaId: values.file };
  if (values.board && !values.file && values.export) return { kind: "export", ...common, boardId: values.board, exportId: values.export };
  if (values.board && !values.file && !values.export) return { kind: "board", ...common, boardId: values.board };
  return null;
}

/** Knowledge links in a message body (at most `limit`, in order, without repeats). */
export function findKnowledgeLinks(body: string, server: string, companyId: string, limit = 3): KnowledgeLinkTarget[] {
  const out: KnowledgeLinkTarget[] = [];
  const seen = new Set<string>();
  for (const match of body.matchAll(/https?:\/\/[^\s<>"')\]]+/g)) {
    const target = parseKnowledgeLink(match[0], server);
    // A link made in another workspace is ignored, never resolved here.
    if (!target || (target.companyId && target.companyId !== companyId)) continue;
    const key = JSON.stringify(target);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(target);
    if (out.length >= limit) break;
  }
  return out;
}

// --- Resolution ---------------------------------------------------------------

/** Read-only JSON transport; failures throw an error carrying `status`. */
export type JsonGet = <T>(path: string) => Promise<T>;

export type LinkedFile =
  | { state: "ok"; file: ChannelFile }
  | { state: "denied" }
  | { state: "error"; message: string };

export const LINK_DENIED_TEXT = "You don't have access to this file, or it is no longer available.";

function statusOf(e: unknown): number {
  const s = (e as { status?: unknown })?.status;
  return typeof s === "number" ? s : 0;
}

/** Opens a file link with the reader's own access to the source room. */
export async function resolveFileLink(get: JsonGet, target: { conversationId: string; mediaId: string }): Promise<LinkedFile> {
  try {
    const { file } = await get<{ file: ChannelFile }>(channelFilePath(target.conversationId, target.mediaId));
    return { state: "ok", file };
  } catch (e) {
    const status = statusOf(e);
    if (status === 404 || status === 403 || status === 410) return { state: "denied" };
    return { state: "error", message: (e as Error)?.message || "The file could not be opened. Try again." };
  }
}

// --- Display -------------------------------------------------------------------

export const CHANNEL_FILE_KIND_LABELS: Record<ChannelFileKind, string> = {
  image: "Image",
  audio: "Audio",
  video: "Video",
  document: "Document",
};

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1).replace(/\.0$/, "")} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function filterChannelFiles(files: readonly ChannelFile[], kind: ChannelFileKind | "all", query = ""): ChannelFile[] {
  const q = query.trim().toLowerCase();
  return files.filter((f) => (kind === "all" || f.kind === kind) && (!q || f.fileName.toLowerCase().includes(q)));
}

// --- Scoped cache --------------------------------------------------------------

/**
 * The last files pages each client showed, per server, company, user and
 * room. It holds file names of private rooms, so it is a scoped store
 * ("channel_files"): every scope reset clears it.
 */
class ChannelFilesStore {
  private pages = new Map<string, ChannelFilesPage>();
  key(serverOrigin: string, companyId: string, userId: string, conversationId: string) {
    return [serverOrigin, companyId, userId, conversationId].join("\u0000");
  }
  get(key: string) {
    return this.pages.get(key);
  }
  set(key: string, page: ChannelFilesPage) {
    this.pages.set(key, page);
  }
  /** Appends a later page (deduplicated by ID). */
  append(key: string, page: ChannelFilesPage) {
    const old = this.pages.get(key);
    const ids = new Set(old?.files.map((f) => f.id));
    this.pages.set(key, { files: [...(old?.files ?? []), ...page.files.filter((f) => !ids.has(f.id))], nextCursor: page.nextCursor });
  }
  size() {
    return this.pages.size;
  }
  clear() {
    this.pages.clear();
  }
}

export const channelFilesStore = new ChannelFilesStore();

export function clearChannelFiles() {
  channelFilesStore.clear();
}
