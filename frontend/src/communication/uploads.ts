import { webEnv } from '@/webEnv';
// T047.03: the web side of the shared resumable upload queue. Parts are read
// with Blob.slice, hashed with Web Crypto and sent with their SHA-256; every
// request carries the session cookie and is authorized by the server on its
// own. Uploads waiting for a retry resume when the browser is back online or
// the tab is visible again. Sign-out and company switches abort them through
// the "media_uploads" scope store.
import { communicationRequest } from './api';
import {
  mediaUploads,
  sha256Hex,
  uploadProbeIntervalMs,
  uploadsWaiting,
  type UploadSource,
  type UploadTransport,
} from '../../../shared/communication/resumableUpload';

const base = () => (webEnv.VITE_API_URL ?? '').replace(/\/$/, '');

class UploadRequestError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export async function webSha256(bytes: Uint8Array) {
  return sha256Hex(await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer));
}

export function fileUploadSource(file: File): UploadSource {
  return {
    name: file.name,
    size: file.size,
    read: async (start, end) => new Uint8Array(await file.slice(start, end).arrayBuffer()),
  };
}

export function webUploadTransport(company: string, file: File): UploadTransport {
  const url = (path: string) => `${base()}/api/companies/${encodeURIComponent(company)}${path}`;
  const send = async (path: string, init: RequestInit, failure: string) => {
    let response: Response;
    try {
      response = await fetch(url(path), { credentials: 'include', ...init });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      throw new UploadRequestError('Cannot reach the server. The upload resumes when the connection is back.', 0);
    }
    if (!response.ok) throw new UploadRequestError(failure, response.status);
  };
  return {
    json: (path, method, body, signal) =>
      communicationRequest(company, path, { method, body: method === 'GET' ? undefined : body, signal }),
    putPart: (path, bytes, sha256, signal) =>
      send(
        path,
        {
          method: 'PUT',
          headers: { 'X-Part-SHA256': sha256 },
          body: bytes as unknown as BodyInit,
          signal,
        },
        'Part of the file was not accepted. Retry the upload.',
      ),
    uploadWhole: (path, signal) =>
      send(path, { method: 'POST', body: file, signal }, 'Upload failed. Keep the file and retry.'),
  };
}

let stopListening: (() => void) | null = null;

/**
 * Resumes waiting uploads when the browser is back online or the tab is
 * visible, and probes every uploadProbeIntervalMs while visible (a server
 * outage fires no "online" event). Returns a stop function (tests).
 */
export function listenForUploadResume(): () => void {
  if (stopListening) return stopListening;
  if (typeof window === 'undefined') return () => undefined;
  const resume = () => mediaUploads.resumeAll();
  const visible = () => {
    if (document.visibilityState === 'visible') mediaUploads.resumeAll();
  };
  window.addEventListener('online', resume);
  document.addEventListener('visibilitychange', visible);
  const probe = setInterval(() => {
    if (document.visibilityState !== 'hidden' && uploadsWaiting(mediaUploads)) mediaUploads.resumeAll();
  }, uploadProbeIntervalMs);
  stopListening = () => {
    window.removeEventListener('online', resume);
    document.removeEventListener('visibilitychange', visible);
    clearInterval(probe);
    stopListening = null;
  };
  return stopListening;
}
