// T047.03: background best-effort resumable uploads with cancellation, shared
// by web and mobile. A file is hashed once, reserved (idempotently, keyed by
// its client upload ID), sent in verified parts and completed; the server then
// re-hashes the whole object, enforces quotas and scans it. An interrupted
// upload resumes from the server's own list of stored parts, so nothing is
// sent twice and nothing is trusted from local state alone. A server that
// offers no multipart layout gets the older single-request upload/finalize.
//
// The queue is a scoped store (scopeStores.ts, "media_uploads"): signing out,
// switching company or a hard denial aborts every transfer in flight and
// forgets every entry, so no part of company A's file is sent under company
// B's scope. Abandoned server-side uploads expire and are reconciled by the
// server (T047.04).
//
// Retryable failures (network, timeouts, throttling, 5xx) never end an
// upload: after a short backoff (uploadRetryDelays) the entry waits, without
// a timer, until resumeAll() (back online, tab visible, app active) starts a
// new round. Refusals a retry cannot fix (checksum, quota, 403, 404, 409)
// fail at once. The queue lives in memory only: a page reload or an app
// restart loses it, and the server expires the abandoned reservation.

/** Which room a file is uploaded to, and as whom. */
export type UploadScope = {
  serverOrigin: string;
  companyId: string;
  userId: string;
  conversationId: string;
};

/** A local file the runner can read in ranges. */
export interface UploadSource {
  name: string;
  size: number;
  /** Bytes [start, end). */
  read(start: number, end: number): Promise<Uint8Array>;
}

/**
 * Client transport. Paths are relative to /api/companies/{company}, for
 * example `/conversations/{id}/media/{mid}/parts/1`. Failures throw an error
 * carrying the HTTP `status` (0 or absent for a network failure).
 */
export interface UploadTransport {
  json<T>(path: string, method: "GET" | "POST", body: unknown, signal: AbortSignal): Promise<T>;
  putPart(path: string, bytes: Uint8Array, sha256: string, signal: AbortSignal): Promise<void>;
  /** The older single-request upload of the whole file. */
  uploadWhole(path: string, signal: AbortSignal): Promise<void>;
}

export type UploadPhase =
  | "preparing"
  | "uploading"
  | "waiting"
  | "checking"
  | "clean"
  | "failed"
  | "cancelled";

export type UploadSnapshot = {
  key: string;
  scope: UploadScope;
  fileName: string;
  size: number;
  mediaId?: string;
  phase: UploadPhase;
  sentBytes: number;
  error?: string;
};

export type UploadOptions = {
  /** The client upload ID: retries of one file reuse it (and its reservation). */
  key: string;
  transport: UploadTransport;
  sha256(bytes: Uint8Array): Promise<string>;
  /** Called on every phase change of this upload. */
  onPhase?: (phase: UploadPhase) => void;
};

type Reservation = { id: string; multipart?: { partSize: number; partCount: number } };
type PartList = { parts: { number: number; size: number; sha256: string }[]; partSize: number; partCount: number; state: string };

/** Thrown when an upload is cancelled or its scope was reset. */
export class UploadCancelledError extends Error {
  constructor() {
    super("Upload cancelled.");
    this.name = "UploadCancelledError";
  }
}

/**
 * Waits before automatic retries in one round (1, 2, 5 and 10 seconds).
 * After the round the upload waits for resumeAll() with no timer.
 */
export const uploadRetryDelays = [1000, 2000, 5000, 10000];

function statusOf(error: unknown): number {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : 0;
}

/** Network failures, server errors, timeouts and throttling are retried. */
export function retryableUploadError(error: unknown): boolean {
  if (error instanceof UploadCancelledError || (error as Error)?.name === "AbortError") return false;
  const status = statusOf(error);
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

function hex(bytes: ArrayBuffer | Uint8Array) {
  return Array.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
export { hex as sha256Hex };

type Entry = UploadSnapshot & {
  sha256?: string;
  /** The server's part layout; null for the single-request flow. */
  multipart?: { partSize: number; partCount: number } | null;
  uploadedWhole?: boolean;
  controller?: AbortController;
  wake?: () => void;
  /** The reservation request in flight; cancel waits for its ID. */
  reserving?: Promise<Reservation>;
  options?: UploadOptions;
  running?: Promise<string>;
};

export class ResumableUploads {
  private entries = new Map<string, Entry>();
  private listeners = new Set<() => void>();
  private snapshotCache: UploadSnapshot[] = [];
  /**
   * Waits `ms`, or with `ms` null until woken (resumeAll); rejects when the
   * upload is cancelled. Injected for tests.
   */
  sleep = (ms: number | null, signal: AbortSignal, wake: (resolve: () => void) => void) =>
    new Promise<void>((resolve, reject) => {
      const timer = ms === null ? undefined : setTimeout(resolve, ms);
      wake(() => {
        clearTimeout(timer);
        resolve();
      });
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          reject(new UploadCancelledError());
        },
        { once: true },
      );
    });

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  snapshot = () => this.snapshotCache;

  get(key: string): UploadSnapshot | undefined {
    return this.snapshotCache.find((entry) => entry.key === key);
  }

  private publish() {
    this.snapshotCache = [...this.entries.values()].map(
      ({ key, scope, fileName, size, mediaId, phase, sentBytes, error }) => ({
        key,
        scope,
        fileName,
        size,
        mediaId,
        phase,
        sentBytes,
        error,
      }),
    );
    for (const listener of [...this.listeners]) listener();
  }

  private set(entry: Entry, changes: Partial<Entry>) {
    const phase = changes.phase;
    Object.assign(entry, changes);
    if (phase && phase !== "waiting") entry.options?.onPhase?.(phase);
    this.publish();
  }

  /**
   * Uploads (or resumes) a file until the server reports it clean, and
   * returns its media ID. Starting a key that is already running joins it.
   */
  start(scope: UploadScope, source: UploadSource, options: UploadOptions): Promise<string> {
    const existing = this.entries.get(options.key);
    if (existing?.running) return existing.running;
    const entry: Entry =
      existing && sameScope(existing.scope, scope)
        ? existing
        : { key: options.key, scope, fileName: source.name, size: source.size, phase: "preparing", sentBytes: 0 };
    entry.options = options;
    entry.controller = new AbortController();
    entry.error = undefined;
    this.entries.set(options.key, entry);
    const running = this.run(entry, source, options, entry.controller.signal).finally(() => {
      if (this.entries.get(entry.key) === entry) entry.running = undefined;
    });
    entry.running = running;
    this.publish();
    return running;
  }

  private async run(entry: Entry, source: UploadSource, options: UploadOptions, signal: AbortSignal): Promise<string> {
    let attempt = 0;
    for (;;) {
      try {
        const id = await this.attempt(entry, source, options, signal);
        this.entries.delete(entry.key);
        this.set(entry, { phase: "clean", mediaId: id });
        return id;
      } catch (error) {
        if (signal.aborted || error instanceof UploadCancelledError) {
          throw error instanceof UploadCancelledError ? error : new UploadCancelledError();
        }
        if (!retryableUploadError(error)) {
          this.set(entry, { phase: "failed", error: (error as Error).message });
          throw error;
        }
        // Best effort: back off within a round, then wait with no timer
        // until the client is back online or in the foreground (resumeAll),
        // which starts a new round. Either wait ends early on resumeAll.
        const delay = attempt < uploadRetryDelays.length ? uploadRetryDelays[attempt] : null;
        this.set(entry, { phase: "waiting", error: (error as Error).message });
        let woken = false;
        await this.sleep(delay, signal, (wake) => {
          entry.wake = () => {
            woken = true;
            wake();
          };
        });
        entry.wake = undefined;
        attempt = woken ? 0 : attempt + 1;
      }
    }
  }

  private async attempt(entry: Entry, source: UploadSource, options: UploadOptions, signal: AbortSignal) {
    const { transport } = options;
    const root = `/conversations/${encodeURIComponent(entry.scope.conversationId)}/media`;
    if (!entry.mediaId) {
      this.set(entry, { phase: "preparing" });
      if (!entry.sha256) entry.sha256 = await options.sha256(await source.read(0, source.size));
      if (signal.aborted) throw new UploadCancelledError();
      // The reservation is not aborted with the upload: a cancel that lands
      // while it is in flight waits for its ID and discards it (cancel).
      const reserving = transport.json<Reservation>(
        root,
        "POST",
        { clientUploadId: entry.key, fileName: source.name, size: source.size, sha256: entry.sha256 },
        new AbortController().signal,
      );
      entry.reserving = reserving;
      reserving.catch(() => undefined);
      const reserved = await abortable(reserving, signal);
      entry.reserving = undefined;
      entry.mediaId = reserved.id;
      entry.multipart = reserved.multipart ?? null;
    }
    const media = `${root}/${encodeURIComponent(entry.mediaId)}`;
    if (entry.multipart === undefined) {
      // A reservation recovered without its layout: ask the server.
      entry.multipart = await transport
        .json<PartList>(`${media}/parts`, "GET", undefined, signal)
        .then((p) => ({ partSize: p.partSize, partCount: p.partCount }))
        .catch((e) => {
          if (statusOf(e) === 404 || statusOf(e) === 405) return null;
          throw e;
        });
    }
    if (!entry.multipart) {
      if (!entry.uploadedWhole) {
        this.set(entry, { phase: "uploading" });
        await transport.uploadWhole(`${media}/upload`, signal);
        entry.uploadedWhole = true;
        this.set(entry, { sentBytes: source.size });
      }
      this.set(entry, { phase: "checking" });
      await transport.json(`${media}/finalize`, "POST", {}, signal);
      return entry.mediaId;
    }
    this.set(entry, { phase: "uploading" });
    const status = await transport.json<PartList>(`${media}/parts`, "GET", undefined, signal);
    if (status.state === "clean" || status.state === "uploaded") {
      this.set(entry, { phase: "checking" });
      await transport.json(`${media}/complete`, "POST", {}, signal);
      return entry.mediaId;
    }
    const { partSize, partCount } = status;
    const stored = new Set(status.parts.map((p) => p.number));
    let sent = status.parts.reduce((sum, p) => sum + p.size, 0);
    this.set(entry, { sentBytes: sent });
    for (let number = 1; number <= partCount; number++) {
      if (stored.has(number)) continue;
      if (signal.aborted) throw new UploadCancelledError();
      const start = (number - 1) * partSize;
      const bytes = await source.read(start, Math.min(start + partSize, source.size));
      const digest = await options.sha256(bytes);
      if (signal.aborted) throw new UploadCancelledError();
      await transport.putPart(`${media}/parts/${number}`, bytes, digest, signal);
      sent += bytes.length;
      this.set(entry, { sentBytes: sent });
    }
    this.set(entry, { phase: "checking" });
    await transport.json(`${media}/complete`, "POST", {}, signal);
    return entry.mediaId;
  }

  /**
   * Cancels an upload: the transfer stops at once and the server discards
   * the reservation, its parts and its quota (best effort; an unreachable
   * server expires it instead).
   */
  async cancel(key: string): Promise<void> {
    const entry = this.entries.get(key);
    if (!entry) return;
    entry.controller?.abort();
    this.entries.delete(key);
    this.set(entry, { phase: "cancelled" });
    let mediaId = entry.mediaId;
    if (!mediaId && entry.reserving) {
      // Cancelled before the reservation answered: discard it once it does.
      mediaId = await entry.reserving.then((r) => r.id).catch(() => undefined);
    }
    if (mediaId && entry.options) {
      const root = `/conversations/${encodeURIComponent(entry.scope.conversationId)}/media/${encodeURIComponent(mediaId)}`;
      await entry.options.transport.json(`${root}/abort`, "POST", {}, new AbortController().signal).catch(() => undefined);
    }
  }

  /**
   * Resumes every upload waiting for a retry (back online, foreground); one
   * waiting for the network starts a new round of retries.
   */
  resumeAll() {
    for (const entry of this.entries.values()) entry.wake?.();
  }

  /** Scope reset: abort every transfer and forget every entry. */
  reset() {
    for (const entry of this.entries.values()) entry.controller?.abort();
    this.entries.clear();
    this.publish();
  }

  /** Entries held (in flight, waiting or failed). */
  size() {
    return this.entries.size;
  }
}

/** Rejects with UploadCancelledError when `signal` aborts first. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new UploadCancelledError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new UploadCancelledError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function sameScope(a: UploadScope, b: UploadScope) {
  return (
    a.serverOrigin === b.serverOrigin &&
    a.companyId === b.companyId &&
    a.userId === b.userId &&
    a.conversationId === b.conversationId
  );
}

/**
 * How often the clients probe the server for uploads waiting for the network
 * while in the foreground: a server outage or a captive network fires no
 * "online" event, so this is the slow end of the backoff.
 */
export const uploadProbeIntervalMs = 30000;

/** True when some upload waits for the network. */
export function uploadsWaiting(uploads: ResumableUploads) {
  return uploads.snapshot().some((entry) => entry.phase === "waiting");
}

/** The one queue both clients use. */
export const mediaUploads = new ResumableUploads();
