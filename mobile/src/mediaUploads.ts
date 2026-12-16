// T047.03: the native side of the shared resumable upload queue. Parts are
// read from the file with a FileHandle (one range at a time), hashed with
// expo-crypto and sent with their SHA-256 through the client, so a sign-out or
// company switch cancels them like every other request. Uploads waiting for a
// retry resume when the app returns to the foreground. This is best effort:
// transfers run while the app runs; an OS background transfer session is a
// lab item (docs/connect-2.0/evidence/T047_OBJECT_STORAGE.md).
import { AppState } from "react-native";
import * as Crypto from "expo-crypto";
import type { File } from "expo-file-system";
import { client } from "./client";
import {
  mediaUploads,
  sha256Hex,
  uploadProbeIntervalMs,
  uploadsWaiting,
  type UploadSource,
  type UploadTransport,
} from "../../shared/communication/resumableUpload";

export async function nativeSha256(bytes: Uint8Array) {
  return sha256Hex(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes as never));
}

export function nativeFileSource(file: File, name: string): UploadSource {
  const size = file.size ?? 0;
  return {
    name,
    size,
    async read(start, end) {
      if (start === 0 && end >= size) return new Uint8Array(await file.bytes());
      const handle = file.open();
      try {
        handle.offset = start;
        return new Uint8Array(await handle.readBytes(end - start));
      } finally {
        handle.close();
      }
    },
  };
}

export function nativeUploadTransport(company: string, conversation: string, file: File): UploadTransport {
  const root = `/companies/${encodeURIComponent(company)}`;
  return {
    json: (path, method, body, signal) =>
      client.request(root + path, method, method === "GET" ? undefined : body, signal),
    putPart: (path, bytes, sha256, signal) => client.putMediaPart(company, path, bytes, sha256, signal),
    uploadWhole: (path, signal) => {
      const id = /\/media\/([^/]+)\/upload$/.exec(path)?.[1];
      if (!id) throw Error("Choose a media upload.");
      return client.upload(company, conversation, decodeURIComponent(id), file as unknown as Blob, signal);
    },
  };
}

let stopListening: (() => void) | null = null;

/**
 * Resumes waiting uploads when the app comes back to the foreground, and
 * probes every uploadProbeIntervalMs while it is active (React Native fires
 * no network event without a NetInfo module). Returns a stop function.
 */
export function listenForUploadResume(): () => void {
  if (stopListening) return stopListening;
  let subscription: { remove(): void } | undefined;
  try {
    subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") mediaUploads.resumeAll();
    });
  } catch {
    // No app state source (a test renderer): the probe below still runs.
  }
  const probe = setInterval(() => {
    let state: string | null | undefined;
    try {
      state = AppState.currentState;
    } catch {
      state = undefined;
    }
    if ((state ?? "active") === "active" && uploadsWaiting(mediaUploads)) mediaUploads.resumeAll();
  }, uploadProbeIntervalMs);
  stopListening = () => {
    subscription?.remove();
    clearInterval(probe);
    stopListening = null;
  };
  return stopListening;
}
