// M7-T09: a file of a chat on the phone. "Open" hands a copy to the viewer of the phone, "Save" writes the
// original into a folder that the person chooses. No other copy stays on the phone.
import { randomUUID } from "expo-crypto";
import { Directory, File, FileMode, Paths } from "expo-file-system";
import { AppState } from "react-native";
import { client } from "../../../client";

/** path: the address on the server, behind /api. name: with its ending, "drawing.pdf". text: makes the words of a file that the server does not have as a file. */
export type PhoneFile = { path: string; name: string; text?: () => Promise<string> };

/** The server does not have the file any more. */
export class FileGone extends Error {}

const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  csv: "text/csv",
  txt: "text/plain",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp4: "video/mp4",
  webm: "video/webm",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  wav: "audio/wav",
};

const endingOf = (name: string) => /\.([a-z0-9]{2,5})$/i.exec(name)?.[1].toLowerCase() ?? "";
export const mimeOf = (name: string): string | undefined => TYPES[endingOf(name)];

/** A name that every phone accepts for a file. */
export const safeName = (name: string) =>
  name.replace(/[\\/:*?"<>|\n\r\t]/g, "-").replace(/^\.+/, "").trim().slice(-120) || "file";

async function download({ path, text }: PhoneFile, target: File) {
  const generation = client.generation;
  try {
    if (text) {
      const words = await text();
      target.create();
      target.write(words);
    } else {
      await File.downloadFileAsync(client.endpoint + "/api" + path, target, {
        headers: { Authorization: "Bearer " + client.token },
        idempotent: true,
      });
    }
  } catch (error) {
    if (/\b(status:?|HTTP) (404|410)\b/.test((error as Error).message)) throw new FileGone();
    throw error;
  }
  if (generation !== client.generation) throw new Error("Company access changed.");
}

const openFolder = () => new Directory(Paths.cache, "chat-open");

function forgetOpened() {
  const folder = openFolder();
  if (folder.exists) folder.delete();
}

/**
 * Deletes the copy that was opened last. The pages also close when the app goes to the background, and then the
 * viewer of the phone still reads the copy: it goes away when the person comes back.
 */
export function closeOpened() {
  if (AppState.currentState === "active") {
    forgetOpened();
    return;
  }
  const listener = AppState.addEventListener("change", (state) => {
    if (state !== "active") return;
    listener.remove();
    forgetOpened();
  });
}

/**
 * Opens the file in the viewer of the phone. The viewer still reads the copy after this answers: call closeOpened
 * when the page closes.
 * @param wanted says after the download whether the page is still open.
 * @returns false when no app of the phone can show this kind of file.
 */
export async function openOnPhone(file: PhoneFile, wanted: () => boolean): Promise<boolean> {
  forgetOpened();
  const folder = openFolder();
  folder.create();
  const name = safeName(file.name);
  const target = new File(folder, name);
  const mimeType = mimeOf(name);
  let shown = false;
  try {
    await download(file, target);
    if (!wanted()) return true;
    if (!(await target.canPreview({ mimeType }))) return false;
    await target.preview({ title: file.name, mimeType });
    shown = true;
    return true;
  } finally {
    if (!shown) forgetOpened();
  }
}

/** iOS refuses a name that is taken. Android finds a free one itself. */
function freeName(folder: Directory, name: string) {
  const taken = new Set(folder.list().map((one) => one.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  const ending = endingOf(name);
  const start = ending ? name.slice(0, -ending.length - 1) : name;
  let number = 1;
  const next = () => `${start} (${number})${ending ? `.${ending}` : ""}`;
  while (taken.has(next().toLowerCase())) number += 1;
  return next();
}

const PART = 8 << 20;

/** A recording of an hour does not fit into the memory of the phone. */
async function copyInParts(from: File, to: File) {
  const source = from.open(FileMode.ReadOnly);
  try {
    const target = to.open(FileMode.WriteOnly);
    try {
      for (let left = from.size; left > 0; ) {
        const part = await source.readBytes(Math.min(PART, left));
        if (!part.length) throw new Error("The file ended too early.");
        await target.writeBytes(part);
        left -= part.length;
      }
    } finally {
      target.close();
    }
  } finally {
    source.close();
  }
}

/**
 * Saves the original into a folder of the phone. It is read before the person chooses the folder: on Android that
 * question puts the app in the background, where it may not read from the server.
 * @returns false when the person chose no folder.
 */
export async function saveToPhone(file: PhoneFile): Promise<boolean> {
  const copy = new File(Paths.cache, `chat-save-${randomUUID()}`);
  const { token } = client;
  try {
    await download(file, copy);
    let folder: Directory;
    try {
      folder = await Directory.pickDirectoryAsync();
    } catch (error) {
      if (/cancel/i.test((error as Error).message)) return false;
      throw error;
    }
    if (token !== client.token) return false; // signed out meanwhile
    const name = freeName(folder, safeName(file.name));
    const saved = folder.createFile(name, mimeOf(name) ?? null);
    try {
      if (copy.size > PART) await copyInParts(copy, saved);
      else await saved.write(await copy.bytes());
    } catch (error) {
      if (saved.exists) saved.delete(); // no half file
      throw error;
    }
    return true;
  } finally {
    if (copy.exists) copy.delete();
  }
}
