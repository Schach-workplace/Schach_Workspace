// Connect 2.0 T049: work integration helpers shared by web and mobile.
//
// Room tabs pin an existing project or task (by its existing ID) to a room.
// Message link previews show the work published from one message (task,
// expense draft, intake, structured record). The server checks the room and
// the destination at every read; anything the reader cannot read now is one
// uniform "unavailable" entry, which clients render without any detail.

export type LinkState = "available" | "unavailable";

export interface TaskPreview {
  id: string;
  code?: string;
  title: string;
  status: string;
  dueDate?: string;
}

export interface ProjectPreview {
  id: string;
  name: string;
  status: string;
  dueDate?: string;
  color?: string;
}

export interface RoomTab {
  id: string;
  position: number;
  implicit: boolean;
  canRemove: boolean;
  state: LinkState;
  kind?: "project" | "task";
  targetId?: string;
  task?: TaskPreview;
  project?: ProjectPreview;
}

export type LinkKind = "task" | "expense" | "intake" | "record";

export interface AvailableLink {
  state: "available";
  kind: LinkKind;
  id: string;
  title: string;
  status: string;
  code?: string;
  dueDate?: string;
  amountMinor?: number;
  currency?: string;
  recordKind?: string;
  sourceRevision?: number;
  currentRevision?: number;
  outOfDate?: boolean;
}

export type MessageLink = AvailableLink | { state: "unavailable" };

export interface ConversationSource {
  state: LinkState;
  conversationId?: string;
  conversationKind?: string;
  conversationTitle?: string;
  messageId?: string;
  revision?: number;
  currentRevision?: number;
  outOfDate?: boolean;
}

/** The one label for every link or tab the reader cannot open now. */
export const UNAVAILABLE_LABEL = "Unavailable: you cannot open this item now.";

export const MAX_ROOM_TABS = 20;

const enc = encodeURIComponent;

// Company-relative paths (callers prefix /companies/{cid} as they do today).
export const roomTabsPath = (conversationId: string) => `/conversations/${enc(conversationId)}/tabs`;
export const roomTabPath = (conversationId: string, tabId: string) =>
  `${roomTabsPath(conversationId)}/${enc(tabId)}`;
export const messageLinksPath = (conversationId: string, messageId: string) =>
  `/conversations/${enc(conversationId)}/messages/${enc(messageId)}/links`;
export const taskSourcesPath = (taskId: string) => `/tasks/${enc(taskId)}/conversation-sources`;
export const callWorkLinksPath = (callId: string) => `/calls/${enc(callId)}/work-links`;

export function pinTabBody(kind: "project" | "task", targetId: string) {
  return { kind, targetId };
}

const record = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const text = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function taskPreview(v: unknown): TaskPreview | undefined {
  const r = record(v);
  if (!r || !text(r.id)) return undefined;
  return { id: text(r.id), code: text(r.code) || undefined, title: text(r.title), status: text(r.status), dueDate: text(r.dueDate) || undefined };
}

function projectPreview(v: unknown): ProjectPreview | undefined {
  const r = record(v);
  if (!r || !text(r.id)) return undefined;
  return { id: text(r.id), name: text(r.name), status: text(r.status), dueDate: text(r.dueDate) || undefined, color: text(r.color) || undefined };
}

/**
 * Normalizes the tab list. An unavailable tab keeps only what is needed to
 * place and remove it; any other field is dropped even if a server sent it.
 * An available tab without its preview is shown as unavailable.
 */
export function parseRoomTabs(value: unknown): RoomTab[] {
  const list = Array.isArray(record(value)?.tabs) ? (record(value)!.tabs as unknown[]) : [];
  const out: RoomTab[] = [];
  for (const raw of list) {
    const r = record(raw);
    if (!r || !text(r.id)) continue;
    const base = { id: text(r.id), position: num(r.position) ?? 0, implicit: r.implicit === true, canRemove: r.canRemove === true && r.implicit !== true };
    const kind = r.kind === "project" || r.kind === "task" ? r.kind : undefined;
    const task = kind === "task" ? taskPreview(r.task) : undefined;
    const project = kind === "project" ? projectPreview(r.project) : undefined;
    if (r.state === "available" && kind && (task || project)) {
      out.push({ ...base, state: "available", kind, targetId: text(r.targetId) || task?.id || project?.id, task, project });
    } else {
      out.push({ ...base, state: "unavailable" });
    }
  }
  return out.sort((a, b) => a.position - b.position);
}

/** Normalizes message link previews; every unavailable entry is the same. */
export function parseMessageLinks(value: unknown): MessageLink[] {
  const list = Array.isArray(record(value)?.links) ? (record(value)!.links as unknown[]) : [];
  const available: MessageLink[] = [];
  let unavailable = 0;
  for (const raw of list) {
    const r = record(raw);
    if (!r) continue;
    const kind = r.kind;
    if (r.state !== "available" || !text(r.id) || (kind !== "task" && kind !== "expense" && kind !== "intake" && kind !== "record")) {
      unavailable++;
      continue;
    }
    available.push({
      state: "available",
      kind,
      id: text(r.id),
      title: text(r.title),
      status: text(r.status),
      code: text(r.code) || undefined,
      dueDate: text(r.dueDate) || undefined,
      amountMinor: num(r.amountMinor),
      currency: text(r.currency) || undefined,
      recordKind: text(r.recordKind) || undefined,
      sourceRevision: num(r.sourceRevision),
      currentRevision: num(r.currentRevision),
      outOfDate: typeof r.outOfDate === "boolean" ? r.outOfDate : undefined,
    });
  }
  return [...available, ...Array.from({ length: unavailable }, () => ({ state: "unavailable" as const }))];
}

/** Normalizes a task's conversation sources (task side of the same link). */
export function parseConversationSources(value: unknown): ConversationSource[] {
  const list = Array.isArray(record(value)?.sources) ? (record(value)!.sources as unknown[]) : [];
  return list.map((raw) => {
    const r = record(raw);
    if (!r || r.state !== "available" || !text(r.messageId) || !text(r.conversationId)) return { state: "unavailable" as const };
    return {
      state: "available" as const,
      conversationId: text(r.conversationId),
      conversationKind: text(r.conversationKind) || undefined,
      conversationTitle: text(r.conversationTitle) || undefined,
      messageId: text(r.messageId),
      revision: num(r.revision),
      currentRevision: num(r.currentRevision),
      outOfDate: r.outOfDate === true,
    };
  });
}

const KIND_LABEL: Record<LinkKind, string> = {
  task: "Task",
  expense: "Expense draft",
  intake: "Intake request",
  record: "Structured item",
};

export function tabLabel(tab: RoomTab): string {
  if (tab.state !== "available") return UNAVAILABLE_LABEL;
  if (tab.kind === "project" && tab.project) return `Project: ${tab.project.name} · ${tab.project.status || "no status"}`;
  if (tab.kind === "task" && tab.task) {
    const code = tab.task.code ? tab.task.code + " · " : "";
    return `Task: ${code}${tab.task.title} · ${tab.task.status} · ${tab.task.dueDate || "No deadline"}`;
  }
  return UNAVAILABLE_LABEL;
}

export function linkLabel(link: MessageLink): string {
  if (link.state !== "available") return UNAVAILABLE_LABEL;
  return `${KIND_LABEL[link.kind]}: ${link.title} · ${link.status}`;
}

/** The exact-revision note for a link published from an older revision. */
export function revisionNote(link: { outOfDate?: boolean; sourceRevision?: number; currentRevision?: number }): string {
  if (link.sourceRevision === undefined) return "";
  return link.outOfDate
    ? `Source changed: published from revision ${link.sourceRevision}, now ${link.currentRevision ?? "?"}. The published record keeps its reviewed revision.`
    : `Published from the current revision ${link.sourceRevision}.`;
}

/** Tasks a room can still pin: readable linked work not already pinned. */
export function pinnableTasks<T extends { id: string }>(tasks: readonly T[], tabs: readonly RoomTab[]): T[] {
  const pinned = new Set(tabs.filter((t) => t.state === "available" && t.kind === "task").map((t) => t.targetId));
  return tasks.filter((t) => !pinned.has(t.id));
}

export function canPinMore(tabs: readonly RoomTab[]): boolean {
  return tabs.filter((t) => !t.implicit).length < MAX_ROOM_TABS;
}
