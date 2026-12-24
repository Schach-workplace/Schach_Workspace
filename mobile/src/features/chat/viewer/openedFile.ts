// M7-T09: what the app knows about one file of a message, and nothing more.
import { attachmentUnavailable } from "../../../../../shared/communication/media";
import type { Message } from "../../shell/workspaceTypes";
import { clockWords, dayWords } from "../logic/chatTime";

/** M7-T03: the server sends name and size of a document. An older server does not. */
type WithDocuments = Message & { documents?: { id: string; fileName: string; size?: number }[] };

export type OpenedFile = { id: string; name: string; bytes?: number; kind: "photo" | "video" | "file"; gone: boolean };

export function openedFile(message: Message, id: string): OpenedFile {
  const gone = message.removed || attachmentUnavailable(message, id);
  const image = message.images?.find((one) => one.id === id);
  if (image) return { id, name: image.fileName, kind: "photo", gone };
  const recording = message.recordings?.find((one) => one.id === id);
  if (recording)
    return { id, name: recording.fileName, bytes: recording.size, kind: recording.kind === "video" ? "video" : "file", gone };
  const document = (message as WithDocuments).documents?.find((one) => one.id === id);
  if (document) return { id, name: document.fileName, bytes: document.size, kind: "file", gone };
  // Before that, a document alone has its name as the words of the message
  const alone = message.mediaIds?.length === 1 && /^[^\n]+\.[a-z0-9]{2,5}$/i.test(message.body);
  return { id, name: alone ? message.body : "File", kind: "file", gone };
}

/** The photos and videos of a message, in their order. */
export const viewsOf = (message: Message): OpenedFile[] =>
  (message.mediaIds ?? []).map((id) => openedFile(message, id)).filter(({ kind }) => kind !== "file");

/** "11:21 am", and the day in front when it was not today. */
export function sentAt(message: Message): string {
  const day = dayWords(message.createdAt, new Date());
  return [day === "Today" ? "" : day, clockWords(message.createdAt)].filter(Boolean).join(", ");
}
