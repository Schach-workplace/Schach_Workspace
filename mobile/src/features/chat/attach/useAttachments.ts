// M7-T08.5: the chosen files of one chat and their way to the server.
//
// Photos, videos and sounds go together as one message with the caption. A document keeps its name as the text, so
// each one is a message of its own (until BE-CHAT-04). The camera and the pages of the phone send the app to the
// background and the page can be made anew behind it, so everything here lives outside of the page, only in memory,
// and ends with the access (registerScopeReset). A file stays until it is sent or the person throws it away.
import * as Crypto from "expo-crypto";
import { File } from "expo-file-system";
import { useEffect, useSyncExternalStore } from "react";
import { mediaUploads, UploadCancelledError, type UploadSnapshot } from "../../../../../shared/communication/resumableUpload";
import { registerScopeReset } from "../../../../../shared/communication/scopeReset";
import { authorizeCapture, chatCaptureScope, companyFileIntent } from "../../../capture";
import { client } from "../../../client";
import { useCommunicationReadiness } from "../../../communicationReadiness";
import { listenForUploadResume, nativeFileSource, nativeSha256, nativeUploadTransport } from "../../../mediaUploads";
import { useMessage } from "../../../ui/Message";
import {
  MAX_FILES, NO_SCANNER, checkFiles, keepCopy, pickFiles, pickPhotos, removeCopy, sendRefusal, type Attachment,
  type Picked, type Refusal,
} from "./chooseFiles";

/** One message on its way. */
export type Parcel = {
  id: string; // clientMessageId: a second try never makes a second message
  files: readonly Attachment[];
  caption: string;
  at: number;
  state: "sending" | "stopped" | "failed";
  refusal?: Refusal;
};
export type AttachPage = "camera" | "preview" | null;
type Room = {
  page: AttachPage;
  chosen: readonly Attachment[]; // not sent yet
  caption: string;
  parcels: readonly Parcel[];
};

const NOTHING: Room = { page: null, chosen: [], caption: "", parcels: [] };
const rooms = new Map<string, Room>();
const listeners = new Set<() => void>();
const pages = new Map<string, () => Promise<void>>(); // reads the messages of the open chat again

// One page of the phone at a time
let choosing = false;
function startChoosing(): boolean {
  if (choosing) return false;
  choosing = true;
  return true;
}
function stopChoosing() {
  choosing = false;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const tell = () => [...listeners].forEach((listener) => listener());
const read = (key: string) => rooms.get(key) ?? NOTHING;
function change(key: string, values: Partial<Room>) {
  rooms.set(key, { ...read(key), ...values });
  tell();
}
const parcelOf = (key: string, id: string) => read(key).parcels.find((one) => one.id === id);
function changeParcel(key: string, id: string, values: Partial<Parcel>) {
  change(key, { parcels: read(key).parcels.map((one) => (one.id === id ? { ...one, ...values } : one)) });
}

/** The access ended: the files go away. */
export function clearAttachments() {
  const all = [...rooms.values()];
  rooms.clear();
  for (const { chosen, parcels } of all) [...chosen, ...parcels.flatMap(({ files }) => files)].forEach(removeCopy);
  tell();
}
registerScopeReset("chat_attachments", clearAttachments);

function parcelsFrom(files: readonly Attachment[], caption: string): Parcel[] {
  const made = { at: Date.now(), state: "sending" as const };
  const media = files.filter(({ kind }) => kind !== "file");
  return [
    ...(media.length ? [{ ...made, id: Crypto.randomUUID(), files: media, caption: caption.trim() }] : []),
    ...files
      .filter(({ kind }) => kind === "file")
      .map((file) => ({ ...made, id: Crypto.randomUUID(), files: [file], caption: "" })),
  ];
}

async function send(key: string, company: string, conversation: string, id: string) {
  const scope = { serverOrigin: client.endpoint, companyId: company, userId: client.userId ?? "", conversationId: conversation };
  let uploading: Attachment | null = null;
  const put = (old: Attachment, values: Partial<Attachment>) =>
    changeParcel(key, id, {
      files: parcelOf(key, id)?.files.map((one) => (one.id === old.id ? { ...one, ...values } : one)),
    });
  try {
    for (const file of parcelOf(key, id)?.files ?? []) {
      if (file.mediaId) continue;
      uploading = file;
      const copy = new File(file.uri);
      const mediaId = await mediaUploads.start(scope, nativeFileSource(copy, file.name), {
        key: file.id,
        transport: nativeUploadTransport(company, conversation, copy),
        sha256: nativeSha256,
      });
      uploading = null;
      // Stopped or thrown away in the last moment, or the access ended
      if (parcelOf(key, id)?.state !== "sending") return;
      put(file, { mediaId });
    }
    const ready = parcelOf(key, id);
    if (!ready) return;
    await client.request(`/companies/${company}/conversations/${conversation}/messages`, "POST", {
      body: ready.caption || ready.files[0].name,
      clientMessageId: ready.id,
      mediaIds: ready.files.map(({ mediaId }) => mediaId),
    });
    if (!parcelOf(key, id)) return;
    ready.files.forEach(removeCopy);
    // The message first, then its place above the box goes away: nothing jumps
    await pages.get(key)?.().catch(() => undefined);
    change(key, { parcels: read(key).parcels.filter((one) => one.id !== id) });
  } catch (error) {
    if (!parcelOf(key, id)) return;
    // The server gave up this upload: the next try starts it anew
    if (uploading) {
      void mediaUploads.cancel(uploading.id);
      put(uploading, { id: Crypto.randomUUID() });
    } else if (/^media_/.test(String((error as { code?: unknown } | null)?.code ?? ""))) {
      const files = parcelOf(key, id)?.files.map((one) => ({ ...one, id: Crypto.randomUUID(), mediaId: undefined }));
      changeParcel(key, id, { files });
    }
    if (error instanceof UploadCancelledError) changeParcel(key, id, { state: "stopped", refusal: undefined });
    else changeParcel(key, id, { state: "failed", refusal: sendRefusal(error) });
  }
}

export type ParcelProgress = { words: string; percent?: number; canStop: boolean };
/** What stands in the bubble while it is on its way. */
export function progressOf({ files }: Parcel, uploads: readonly UploadSnapshot[]): ParcelProgress {
  const now = files.map((file) => ({ file, upload: uploads.find(({ key }) => key === file.id) }));
  const active = now.find(({ file, upload }) => !file.mediaId && upload)?.upload;
  if (files.every(({ mediaId }) => mediaId)) return { words: "Sending", canStop: false };
  const total = files.reduce((sum, { size }) => sum + size, 0);
  const sent = now.reduce((sum, { file, upload }) => sum + (file.mediaId ? file.size : (upload?.sentBytes ?? 0)), 0);
  const percent = Math.min(100, Math.round((sent / total) * 100));
  if (active?.phase === "waiting") {
    // The queue keeps trying on its own, also when the server itself has a problem. It only hands on the words
    const server = /scanner|scanning|storage|could not be read/i.test(active.error ?? "");
    const why = server ? "The server cannot take the file right now." : "Waiting for internet.";
    return { words: `${why} It goes on by itself.`, percent, canStop: true };
  }
  if (active?.phase === "checking") return { words: "Checking the file", percent, canStop: true };
  return { words: "Uploading", percent, canStop: true };
}

export function useAttachments(company: string, conversation: string) {
  const say = useMessage();
  const key = JSON.stringify([client.endpoint, company, client.userId, conversation]);
  const room = useSyncExternalStore(subscribe, () => read(key));
  const { admit } = useCommunicationReadiness(company);

  /** Copies the good ones and opens the preview. */
  async function add(picked: readonly Picked[], still: () => boolean) {
    const { good, refusal } = checkFiles(picked, MAX_FILES - read(key).chosen.length);
    let first = refusal;
    const kept: Attachment[] = [];
    for (const one of good) {
      const copy = await keepCopy(one).catch((): Refusal => ({ title: "The file could not be opened", detail: "Choose it again." }));
      if ("id" in copy) kept.push(copy);
      else first ??= copy;
    }
    // Another company, person or right by now: these files belong to nobody here
    if (!still()) return kept.forEach(removeCopy);
    if (kept.length) change(key, { chosen: [...read(key).chosen, ...kept], page: "preview" });
    if (first) say({ kind: "missing", ...first });
  }
  function access() {
    return JSON.stringify([client.endpoint, companyFileIntent(client.endpoint, company, client.userId ?? "")]);
  }

  async function choose(from: "photos" | "files") {
    if (read(key).chosen.length >= MAX_FILES) {
      change(key, { page: "preview" });
      return;
    }
    if (!startChoosing()) return;
    const before = access();
    const still = () => access() === before;
    try {
      if (!(await admit("mediaScanning"))) return say({ kind: "missing", ...NO_SCANNER });
      await authorizeCapture(chatCaptureScope(company, conversation));
      await add(await (from === "photos" ? pickPhotos(MAX_FILES - read(key).chosen.length) : pickFiles()), still);
    } catch (error) {
      if (!still()) return;
      const noAnswer = (error as { status?: unknown } | null)?.status === 0;
      say({
        kind: "failed",
        title: from === "photos" ? "Your photos did not open" : "Your files did not open",
        detail: noAnswer ? "Check your connection." : "Try again.",
      });
    } finally {
      stopChoosing();
    }
  }

  return {
    ...room,
    choosePhotos: () => choose("photos"),
    chooseFiles: () => choose("files"),
    /** The photo of the camera page. */
    addPhoto: async (uri: string) => {
      const before = access();
      await add([{ uri, name: "Photo.jpg", mime: "image/jpeg" }], () => access() === before);
      removeCopy({ uri }); // the camera has its own copy
    },
    openPage: (page: AttachPage) => change(key, { page }),
    setCaption: (caption: string) => change(key, { caption }),
    /** Puts a file one place earlier. */
    moveEarlier: (id: string) => {
      const chosen = [...read(key).chosen];
      const at = chosen.findIndex((one) => one.id === id);
      if (at < 1) return;
      chosen.splice(at - 1, 2, chosen[at], chosen[at - 1]);
      change(key, { chosen });
    },
    remove: (id: string) => {
      const { chosen, page } = read(key);
      chosen.filter((one) => one.id === id).forEach(removeCopy);
      const left = chosen.filter((one) => one.id !== id);
      change(key, { chosen: left, ...(left.length ? {} : { caption: "", page: page === "preview" ? null : page }) });
    },
    removeAll: () => {
      read(key).chosen.forEach(removeCopy);
      change(key, { chosen: [], caption: "", page: null });
    },
    sendChosen: async () => {
      const { chosen, caption, parcels } = read(key);
      if (!chosen.length) return;
      const made = parcelsFrom(chosen, caption);
      change(key, { page: null, chosen: [], caption: "", parcels: [...parcels, ...made] });
      // One after the other, so that they stand in the chat in this order
      for (const { id } of made) if (parcelOf(key, id)?.state === "sending") await send(key, company, conversation, id);
    },
    stop: (id: string) => {
      const parcel = parcelOf(key, id);
      const active = parcel?.files.find((file) => !file.mediaId && mediaUploads.get(file.id));
      if (active) void mediaUploads.cancel(active.id);
      // It waits behind another one
      else if (parcel?.files.some(({ mediaId }) => !mediaId)) changeParcel(key, id, { state: "stopped" });
    },
    tryAgain: async (id: string) => {
      const parcel = parcelOf(key, id);
      if (!parcel || parcel.state === "sending") return;
      changeParcel(key, id, { state: "sending", refusal: undefined });
      await send(key, company, conversation, id);
    },
    throwAway: (id: string) => {
      const parcel = parcelOf(key, id);
      if (!parcel || parcel.state === "sending") return;
      parcel.files.forEach(removeCopy);
      change(key, { parcels: read(key).parcels.filter((one) => one !== parcel) });
    },
  };
}

/** Only once in a chat: sent files show up in the list of messages, and a broken upload goes on by itself. */
export function useSentAttachments(company: string, conversation: string, onSent: () => Promise<void>) {
  const key = JSON.stringify([client.endpoint, company, client.userId, conversation]);
  useEffect(() => {
    listenForUploadResume();
  }, []);
  useEffect(() => {
    pages.set(key, onSent);
    return () => {
      if (pages.get(key) === onSent) pages.delete(key);
    };
  }, [key, onSent]);
}

export const useUploads = () => useSyncExternalStore(mediaUploads.subscribe, mediaUploads.snapshot);
