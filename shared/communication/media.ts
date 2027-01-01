export type MessageImage = { id: string; fileName: string };
export type MessageRecording = MessageImage & { kind: "audio" | "video"; size?: number };
/** Every other file. An older server does not send this list. */
export type MessageDocument = MessageImage & { size?: number };

export function chatMediaBody(
  body: string,
  media: { images?: readonly MessageImage[]; recordings?: readonly MessageRecording[]; mediaIds?: readonly string[] },
) {
  if (media.mediaIds?.includes(body)) return "";
  const isFileReference = (attachment: MessageImage) => body === attachment.fileName || body === attachment.id;
  return media.images?.some(isFileReference) || media.recordings?.some(isFileReference) ? "" : body;
}

/**
 * Largest chat media file in bytes (25 MiB). Mirrors the PostgreSQL CHECK on
 * communication_media.size; the server may be configured lower, never higher.
 * Contract-tested by backend TestMediaLimitMatchesSQLCeilingAcrossLayers.
 */
export const chatMediaMaxBytes = 26214400;
export const chatMediaSizeMessage = "Choose media up to 25 MiB.";

/** Returns the user-facing error for an unsendable size, or null when the size is allowed. */
export function chatMediaSizeError(size: number): string | null {
  return size >= 1 && size <= chatMediaMaxBytes ? null : chatMediaSizeMessage;
}

export const unavailableAttachmentText = "File unavailable";
export const unavailableAttachmentLabel = "Attachment unavailable on the server";

/** True when the server reports that this attachment's stored bytes are missing. */
export function attachmentUnavailable(message: { unavailableMediaIds?: readonly string[] }, id: string) {
  return message.unavailableMediaIds?.includes(id) ?? false;
}

/** The person who sent it deleted it from their storage: it is gone for everybody. */
export const deletedAttachmentText = "This file was deleted";
export function attachmentDeleted(message: { deletedMediaIds?: readonly string[] }, id: string) {
  return message.deletedMediaIds?.includes(id) ?? false;
}

export type AttachmentTransfer = {
  fileName: string;
  kind: "audio" | "video" | "image" | "file";
  stage: "preparing" | "uploading" | "checking" | "sending";
};

export function attachmentKind(fileName: string, mimeType = ""): AttachmentTransfer["kind"] {
  if (/\.(m4a|mp3|wav|ogg)$/i.test(fileName) || mimeType.startsWith("audio/")) return "audio";
  if (/\.(mp4|webm)$/i.test(fileName) || mimeType.startsWith("video/")) return "video";
  if (/\.(png|jpe?g|webp)$/i.test(fileName) || mimeType.startsWith("image/")) return "image";
  return "file";
}

export function attachmentTransferLabel(transfer: AttachmentTransfer) {
  const action = {
    preparing: "Preparing",
    uploading: "Uploading",
    checking: "Checking",
    sending: "Sending",
  }[transfer.stage];
  return action + " " + transfer.kind + "…";
}

export function chatMediaPath(
  company: string,
  conversation: string,
  id: string,
  action: "download" | "preview",
) {
  return `/companies/${encodeURIComponent(company)}/conversations/${encodeURIComponent(conversation)}/media/${encodeURIComponent(id)}/${action}`;
}
