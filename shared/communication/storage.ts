// My storage: what one person stored in the company, the same words and rules for the website and the app.
// Counts: files in chats, recordings that the person started, and the meeting notes (transcript, recap) that
// the person made. Files of a task belong to the task. Server: backend/platform/personal_storage.go
import { readTranscriptPage, type TranscriptLine } from "./callCaptions";
import { channelFileDownloadPath, formatFileSize } from "./channelFiles";
import { recapPath, type Recap } from "./meetingRecap";

export const STORAGE_KINDS = ["image", "video", "audio", "document", "recording", "notes"] as const;
export type StorageKind = (typeof STORAGE_KINDS)[number];
export type StorageType = "file" | "recording" | "transcript" | "recap";
export type StorageSort = "new" | "large";

export type StorageItem = {
  type: StorageType;
  id: string;
  kind: StorageKind;
  /** The name of the file, or the title of the meeting. */
  name: string;
  size: number;
  createdAt: string;
  /** Only what the company deletes by itself. */
  expiresAt?: string;
  conversationId: string;
  messageId?: string;
  callId?: string;
  roomKind?: string;
  /** Empty after the person left the chat. */
  roomTitle?: string;
  /** The person is in the chat, so the thing can be opened and saved. */
  canOpen: boolean;
};

export type StoragePage = {
  limitBytes: number;
  usedBytes: number;
  kinds: { kind: StorageKind; count: number; bytes: number }[];
  items: StorageItem[];
  nextOffset?: number;
};

export const STORAGE_KIND_LABELS: Record<StorageKind, string> = {
  image: "Photos",
  video: "Videos",
  audio: "Voice and audio",
  document: "Documents",
  recording: "Recordings",
  notes: "Meeting notes",
};

/** Under the company: both clients put "/companies/{id}" in front. */
export const storagePath = ({ kind, sort, offset }: { kind?: StorageKind | ""; sort?: StorageSort; offset?: number } = {}) => {
  const query = new URLSearchParams();
  if (kind) query.set("kind", kind);
  if (sort) query.set("sort", sort);
  if (offset) query.set("offset", String(offset));
  const words = query.toString();
  return "/storage" + (words ? `?${words}` : "");
};
export const storageItemPath = ({ type, id }: Pick<StorageItem, "type" | "id">) =>
  `/storage/${type}/${encodeURIComponent(id)}`;
export const storageItemKey = ({ type, id }: Pick<StorageItem, "type" | "id">) => `${type}:${id}`;

/** "1.2 GB of 5 GB used" */
export const storageUsedText = ({ usedBytes, limitBytes }: Pick<StoragePage, "usedBytes" | "limitBytes">) =>
  `${formatFileSize(usedBytes)} of ${formatFileSize(limitBytes)} used`;
export const storageFreeText = ({ usedBytes, limitBytes }: Pick<StoragePage, "usedBytes" | "limitBytes">) =>
  usedBytes >= limitBytes ? "Your storage is full" : `${formatFileSize(limitBytes - usedBytes)} free`;
/** From here on the bar is red and the page says what to do. */
export const storageAlmostFull = ({ usedBytes, limitBytes }: Pick<StoragePage, "usedBytes" | "limitBytes">) =>
  usedBytes >= limitBytes * 0.9;

const day = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};

/** What the row is called. A meeting without a title has the name of its chat. */
export function storageItemTitle(item: StorageItem): string {
  if (item.type === "file") return item.name || "File";
  const what = item.type === "recording" ? "Recording" : item.type === "transcript" ? "Transcript" : "Recap";
  return item.name ? `${what} of ${item.name}` : what;
}

/** "12 MB, 1 Jan 2027, Site team" */
export function storageItemFacts(item: StorageItem): string {
  const expires = item.expiresAt ? day(item.expiresAt) : "";
  return [
    formatFileSize(item.size),
    day(item.createdAt),
    item.roomTitle || "A chat that you left",
    expires && `deleted by itself on ${expires}`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** The name of the saved copy. */
export function storageSaveName(item: StorageItem): string {
  if (item.type === "file") return item.name || "file";
  return `${storageItemTitle(item)}, ${day(item.createdAt)}.${item.type === "recording" ? "mp4" : "txt"}`;
}

/** The address of the bytes, under the company. null for meeting notes: storageNotesText makes their file. */
export function storageDownloadPath(item: StorageItem): string | null {
  if (item.type === "file") return channelFileDownloadPath(item.conversationId, item.id);
  return item.type === "recording" ? `/recordings/${encodeURIComponent(item.id)}/play?download=1` : null;
}

/** The caution before deleting (owner, 1 January 2027: shown in the app and on the website). */
export function storageDeleteCaution(items: readonly StorageItem[]) {
  const bytes = items.reduce((sum, { size }) => sum + size, 0);
  const files = items.some(({ type }) => type === "file");
  const meetings = items.some(({ type }) => type !== "file");
  const many = items.length > 1;
  return {
    title: many ? `Delete ${items.length} things for everybody?` : `Delete this ${words(items[0])} for everybody?`,
    lines: [
      `${many ? "They are" : "It is"} deleted for everybody, not only for you.`,
      files ? "Messages stay in the chat and say that the file was deleted." : "",
      meetings ? "Nobody can play the recording or read the notes any more." : "",
      `You get back ${formatFileSize(bytes)}. Save a copy first if you still need it.`,
    ].filter(Boolean),
    confirm: many ? `Delete ${items.length}` : "Delete",
  };
}
function words(item?: StorageItem) {
  return !item || item.type === "file" ? "file" : item.type;
}

const clock = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const two = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  return `${hours ? `${hours}:` : ""}${two(Math.floor((seconds % 3600) / 60))}:${two(seconds % 60)}`;
};

export const transcriptText = (title: string, lines: readonly Pick<TranscriptLine, "startMs" | "speakerName" | "text" | "consentState">[]) =>
  [
    title,
    "",
    ...lines.map(({ startMs, speakerName, text, consentState }) =>
      `[${clock(startMs)}] ${speakerName || "Unknown person"}: ${consentState === "withdrawn" ? "(not shown: this person did not agree)" : text}`),
    "",
  ].join("\n");

export const recapText = (title: string, recap: Pick<Recap, "summary" | "items">) =>
  [
    title,
    "",
    ...recap.summary.map(({ text }) => `- ${text}`),
    ...(recap.items.length
      ? ["", "Next steps", ...recap.items.map(({ title: step, description, dueDate }) =>
          `- ${step}${dueDate ? ` (until ${dueDate})` : ""}${description ? `\n  ${description}` : ""}`)]
      : []),
    "",
  ].join("\n");

/** Reads the notes of a meeting and makes the text of their file. `get` reads under the company. */
export async function storageNotesText(item: StorageItem, get: (path: string) => Promise<unknown>): Promise<string> {
  const title = storageSaveName(item).replace(/\.txt$/, "");
  if (item.type === "recap") {
    const { recap } = (await get(recapPath(item.callId ?? "", item.id))) as { recap: Recap };
    return recapText(title, recap);
  }
  const lines: TranscriptLine[] = [];
  for (let after = 0; ; ) {
    const page = readTranscriptPage(await get(`/transcripts/${encodeURIComponent(item.id)}${after ? `?after=${after}` : ""}`));
    lines.push(...page.segments);
    if (page.next <= after) return transcriptText(title, lines);
    after = page.next;
  }
}
