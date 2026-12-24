// M7-T08.2: choose photos, videos and files for a chat with the pages of the phone, and check them before the upload.
// Nothing of a refused file goes to the server.
import * as Crypto from "expo-crypto";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { Platform } from "react-native";
import { attachmentKind, chatMediaMaxBytes, type AttachmentTransfer } from "../../../../../shared/communication/media";

export const MAX_FILES = 10; // in one message, as the server allows
/** D-CHAT-06 is open: a server that takes Excel does not tell the app so. Until then the person hears it here. */
const EXCEL_WORKS: boolean = false;

export type Refusal = { title: string; detail?: string };
export type Picked = { uri: string; name: string; mime?: string; size?: number };
export type Attachment = {
  id: string; // also the key of its upload
  uri: string; // the copy in the private folder of the app
  name: string;
  mime: string;
  size: number;
  kind: AttachmentTransfer["kind"];
  mediaId?: string; // it is on the server
};

const MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/csv",
  webm: "video/webm",
  mp4: "video/mp4",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
  mp3: "audio/mpeg",
};
const EXCEL = /^(xlsx?|xlsm|xlsb|ods)$/;

export const TOO_BIG: Refusal = { title: "Choose a file up to 25 MB" };
export const EMPTY: Refusal = { title: "This file is empty", detail: "Choose another one." };
export const NO_EXCEL: Refusal = { title: "Excel files cannot be sent yet", detail: "Send a PDF or CSV." };
export const WRONG_KIND: Refusal = {
  title: "This kind of file cannot be sent",
  detail: "Choose a photo, a video, a sound, a PDF, a text or a CSV file.",
};
export const TOO_MANY: Refusal = {
  title: `Only ${MAX_FILES} files can go together`,
  detail: "Send the others after these.",
};

const endingOf = (name: string) => /\.([a-z0-9]{1,6})$/i.exec(name.trim())?.[1].toLowerCase() ?? "";
/** The server decides by the end of the name, so a name without one gets it from its kind. */
function withEnding({ name, mime }: Picked): string {
  if (endingOf(name)) return name;
  const ending = Object.keys(MIME).find((one) => MIME[one] === mime);
  return ending ? `${name}.${ending}` : name;
}

/** null: this file can be sent. */
export function refusalOf(file: { name: string; mime?: string; size?: number }): Refusal | null {
  const ending = endingOf(withEnding({ uri: "", ...file }));
  if (!EXCEL_WORKS && (EXCEL.test(ending) || /ms-excel|spreadsheet/.test(ending ? "" : (file.mime ?? "")))) return NO_EXCEL;
  if (!Object.hasOwn(MIME, ending)) return WRONG_KIND;
  if (file.size === undefined) return null;
  if (file.size < 1) return EMPTY;
  return file.size > chatMediaMaxBytes ? TOO_BIG : null;
}

/** Takes what can be sent. The first reason is told, also when other files are fine. */
export function checkFiles(picked: readonly Picked[], room: number): { good: Picked[]; refusal: Refusal | null } {
  let refusal: Refusal | null = null;
  const fine = picked.filter((file) => {
    const no = refusalOf(file);
    refusal ??= no;
    return !no;
  });
  if (fine.length > room) refusal ??= TOO_MANY;
  return { good: fine.slice(0, room), refusal };
}

export async function pickPhotos(room: number): Promise<Picked[]> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images", "videos"],
    quality: 0.9,
    allowsMultipleSelection: true,
    orderedSelection: true,
    selectionLimit: Math.max(1, room),
  });
  if (result.canceled) return [];
  return result.assets.map((asset) => ({
    uri: asset.uri,
    name:
      asset.fileName ??
      (asset.type === "video" ? "Video.mp4" : asset.uri.toLowerCase().endsWith(".png") ? "Photo.png" : "Photo.jpg"),
    mime: asset.mimeType,
    size: asset.fileSize,
  }));
}

export async function pickFiles(): Promise<Picked[]> {
  const result = await DocumentPicker.getDocumentAsync({
    // Android lets the app copy the chosen file itself (see chooseCapture in capture.ts)
    copyToCacheDirectory: Platform.OS !== "android",
    multiple: true,
    type: "*/*", // a kind that does not work gets a sentence. A grey file in the page of the phone says nothing
  });
  if (result.canceled) return [];
  return result.assets.map(({ uri, name, mimeType, size }) => ({ uri, name, mime: mimeType, size }));
}

export function removeCopy({ uri }: Pick<Attachment, "uri">) {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // The phone cleans its cache by itself
  }
}

/** Copies a chosen file into the private folder of the app, where it waits until it is sent or thrown away. */
export async function keepCopy(picked: Picked): Promise<Attachment | Refusal> {
  const name = withEnding(picked);
  const ending = endingOf(name);
  const id = Crypto.randomUUID();
  const copy = new File(Paths.cache, `schach-capture-${id}.${ending || "bin"}`);
  try {
    await new File(picked.uri).copy(copy);
    // The phone does not always tell the size before
    const size = copy.size ?? 0;
    const refusal = refusalOf({ name, size });
    if (refusal) {
      removeCopy(copy);
      return refusal;
    }
    const mime = MIME[ending];
    return { id, uri: copy.uri, name, mime, size, kind: attachmentKind(name, mime) };
  } catch (error) {
    removeCopy(copy);
    throw error;
  }
}

/** One sentence for each reason of the server (G-CHAT-A03, G-CHAT-A04). */
const SAID: Record<string, Refusal> = {
  media_size: TOO_BIG,
  media_upload_incomplete: { title: "The upload was interrupted", detail: "Try again." },
  media_parts_missing: { title: "The upload was interrupted", detail: "Try again." },
  media_part_checksum: { title: "The upload was interrupted", detail: "Try again." },
  media_upload_missing: { title: "The file did not reach the server", detail: "Try again." },
  media_unavailable: { title: "File is no longer available", detail: "Try again to send it once more." },
  media_changed: { title: "The file changed on its way", detail: "Try again." },
  media_store_unavailable: { title: "The server cannot save files right now", detail: "Try again in a few minutes." },
  media_scanner_unavailable: { title: "The file cannot be checked right now", detail: "Try again in a few minutes." },
  media_unconfigured: { title: "This server cannot take files yet", detail: "Ask your admin." },
  scanner_unconfigured: { title: "This server cannot check files yet", detail: "Ask your admin." },
};
export const NO_SCANNER = SAID.scanner_unconfigured;

export function sendRefusal(error: unknown): Refusal {
  const { code, status, message } = (error ?? {}) as { code?: unknown; status?: unknown; message?: unknown };
  if (typeof code === "string" && Object.hasOwn(SAID, code)) return SAID[code];
  if (typeof message === "string" && /scanning rejected/i.test(message))
    return { title: "This file was refused", detail: "It did not pass the check for harmful files." };
  if (!status) return { title: "Not sent", detail: "Check your connection." };
  return { title: "Not sent", detail: typeof message === "string" && message ? message : "Try again." };
}
