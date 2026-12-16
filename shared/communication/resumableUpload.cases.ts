// T047.03 shared cases for the resumable upload queue, run by web and mobile.
import {
  ResumableUploads,
  UploadCancelledError,
  uploadRetryDelays,
  sha256Hex,
  type UploadScope,
  type UploadSource,
  type UploadTransport,
} from "./resumableUpload";

const scope: UploadScope = {
  serverOrigin: "https://one.test",
  companyId: "company-a",
  userId: "user-a",
  conversationId: "room-a",
};

export const sha256 = async (bytes: Uint8Array) =>
  sha256Hex(await crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer));

export function bytesSource(name: string, size: number): UploadSource & { reads: number } {
  const data = new Uint8Array(size).map((_, i) => (i * 7) % 251);
  const source = {
    name,
    size,
    reads: 0,
    async read(start: number, end: number) {
      source.reads++;
      return data.slice(start, end);
    },
  };
  return source;
}

class HttpError extends Error {
  constructor(public status: number, message = "Request failed") {
    super(message);
  }
}

/** An in-memory server with the T047 media routes and injectable faults. */
export function fakeMediaServer(options: { multipart?: boolean; partSize?: number } = {}) {
  const partSize = options.partSize ?? 16;
  const multipart = options.multipart ?? true;
  const calls: string[] = [];
  const media = new Map<string, { size: number; sha256: string; parts: Map<number, string>; state: string; key: string }>();
  const faults: { match: RegExp; error: () => Error; times: number }[] = [];
  let blocked: { match: RegExp; release?: () => void } | null = null;
  const fail = (path: string) => {
    const fault = faults.find((f) => f.times > 0 && f.match.test(path));
    if (fault) {
      fault.times--;
      throw fault.error();
    }
  };
  const waitIfBlocked = (path: string, signal: AbortSignal) =>
    blocked && blocked.match.test(path)
      ? new Promise<void>((resolve, reject) => {
          blocked!.release = resolve;
          signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
        })
      : Promise.resolve();
  const transport: UploadTransport = {
    async json<T>(path: string, method: "GET" | "POST", body: unknown, signal: AbortSignal) {
      calls.push(`${method} ${path}`);
      await waitIfBlocked(path, signal);
      fail(path);
      const parts = path.split("/");
      if (method === "POST" && path.endsWith("/media")) {
        const input = body as { clientUploadId: string; size: number; sha256: string };
        const existing = [...media.entries()].find(([, m]) => m.key === input.clientUploadId);
        const id = existing?.[0] ?? `med-${media.size + 1}`;
        if (!existing) media.set(id, { size: input.size, sha256: input.sha256, parts: new Map(), state: "reserved", key: input.clientUploadId });
        return { id, ...(multipart ? { multipart: { partSize, partCount: Math.ceil(input.size / partSize) } } : {}) } as T;
      }
      const id = parts[4];
      const m = media.get(id);
      if (!m) throw new HttpError(404);
      if (path.endsWith("/parts") && method === "GET") {
        if (!multipart) throw new HttpError(404);
        return {
          state: m.state,
          partSize,
          partCount: Math.ceil(m.size / partSize),
          parts: [...m.parts.keys()].sort((a, b) => a - b).map((n) => ({ number: n, size: Math.min(partSize, m.size - (n - 1) * partSize), sha256: m.parts.get(n) })),
        } as T;
      }
      if (path.endsWith("/complete") || path.endsWith("/finalize")) {
        if (path.endsWith("/complete") && m.parts.size !== Math.ceil(m.size / partSize)) throw new HttpError(409);
        m.state = "clean";
        return { ok: true, id } as T;
      }
      if (path.endsWith("/abort")) {
        m.state = "purged";
        return { ok: true } as T;
      }
      throw new HttpError(404);
    },
    async putPart(path: string, bytes: Uint8Array, digest: string, signal: AbortSignal) {
      calls.push(`PUT ${path}`);
      await waitIfBlocked(path, signal);
      fail(path);
      const [, , , , id, , n] = path.split("/");
      const m = media.get(id);
      if (!m || m.state !== "reserved") throw new HttpError(409);
      if ((await sha256(bytes)) !== digest) throw new HttpError(422);
      m.parts.set(Number(n), digest);
    },
    async uploadWhole(path: string, signal: AbortSignal) {
      calls.push(`UPLOAD ${path}`);
      await waitIfBlocked(path, signal);
      fail(path);
      const m = media.get(path.split("/")[4])!;
      m.state = "uploaded";
    },
  };
  return {
    transport,
    calls,
    media,
    /** The next `times` requests matching `match` fail with `error`. */
    fault(match: RegExp, error: () => Error, times = 1) {
      faults.push({ match, error, times });
    },
    clearFaults() {
      faults.length = 0;
    },
    block(match: RegExp) {
      blocked = { match };
    },
    release() {
      const b = blocked;
      blocked = null;
      b?.release?.();
    },
    blockedNow: () => !!blocked?.release,
  };
}

const network = () => Object.assign(new TypeError("Failed to fetch"), { status: 0 });

export function registerResumableUploadCases(it: any, expect: any) {
  // Backoff waits end at once; a wait for the network (null) still needs
  // resumeAll(), as in the app.
  const immediate = (uploads: ResumableUploads) => {
    uploads.sleep = (ms, signal, wake) =>
      ms !== null
        ? Promise.resolve()
        : new Promise<void>((resolve, reject) => {
            wake(resolve);
            signal.addEventListener("abort", () => reject(new UploadCancelledError()), { once: true });
          });
    return uploads;
  };
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 1));
    expect(check()).toBe(true);
  };

  it("sends verified parts, completes and reports each phase", async () => {
    const server = fakeMediaServer();
    const uploads = immediate(new ResumableUploads());
    const phases: string[] = [];
    const source = bytesSource("notes.txt", 40);
    const id = await uploads.start(scope, source, { key: "k1", transport: server.transport, sha256, onPhase: (p) => phases.push(p) });
    expect(id).toBe("med-1");
    expect(server.media.get(id)!.state).toBe("clean");
    expect(server.calls.filter((c) => c.startsWith("PUT"))).toEqual([
      "PUT /conversations/room-a/media/med-1/parts/1",
      "PUT /conversations/room-a/media/med-1/parts/2",
      "PUT /conversations/room-a/media/med-1/parts/3",
    ]);
    expect([...new Set(phases)]).toEqual(["preparing", "uploading", "checking", "clean"]);
    expect(uploads.size()).toBe(0);
  });

  it("resumes after an interruption from the server's part list, sending nothing twice", async () => {
    const server = fakeMediaServer();
    const uploads = immediate(new ResumableUploads());
    server.fault(/parts\/2$/, network);
    const id = await uploads.start(scope, bytesSource("notes.txt", 40), { key: "k2", transport: server.transport, sha256 });
    const puts = server.calls.filter((c) => c.startsWith("PUT"));
    expect(puts.filter((c) => c.endsWith("/parts/1"))).toHaveLength(1);
    expect(puts.filter((c) => c.endsWith("/parts/2"))).toHaveLength(2);
    expect(server.calls.filter((c) => c === "POST /conversations/room-a/media")).toHaveLength(1);
    expect(server.media.get(id)!.state).toBe("clean");
  });

  it("after a round of retries waits for the network, and resumeAll revives it without a new reservation", async () => {
    const server = fakeMediaServer();
    const uploads = immediate(new ResumableUploads());
    server.fault(/parts\/3$/, network, 100);
    let settled = false;
    const running = uploads.start(scope, bytesSource("notes.txt", 40), { key: "k3", transport: server.transport, sha256 });
    running.then(
      () => (settled = true),
      () => (settled = true),
    );
    const part3 = () => server.calls.filter((c) => c.endsWith("/parts/3")).length;
    // One round: the first try plus one retry per backoff, then no timer.
    await until(() => part3() === 1 + uploadRetryDelays.length && uploads.get("k3")?.phase === "waiting");
    await new Promise((r) => setTimeout(r, 20));
    expect(part3()).toBe(1 + uploadRetryDelays.length);
    expect(settled).toBe(false);
    expect(uploads.get("k3")?.sentBytes).toBe(32);
    // Still offline: a wake runs one more capped round, then waits again.
    uploads.resumeAll();
    await until(() => part3() === 2 * (1 + uploadRetryDelays.length) && uploads.get("k3")?.phase === "waiting");
    await new Promise((r) => setTimeout(r, 20));
    expect(part3()).toBe(2 * (1 + uploadRetryDelays.length));
    // Back online.
    server.clearFaults();
    uploads.resumeAll();
    const id = await running;
    expect(server.media.get(id)!.state).toBe("clean");
    expect(server.calls.filter((c) => c === "POST /conversations/room-a/media")).toHaveLength(1);
    expect(server.calls.filter((c) => c.endsWith("/parts/1"))).toHaveLength(1);
    expect(server.calls.filter((c) => c.endsWith("/parts/2"))).toHaveLength(1);
  });

  it("a waiting upload can still be cancelled", async () => {
    const server = fakeMediaServer();
    const uploads = immediate(new ResumableUploads());
    server.fault(/parts\/2$/, network, 100);
    const running = uploads.start(scope, bytesSource("notes.txt", 40), { key: "k3c", transport: server.transport, sha256 });
    await until(() => uploads.get("k3c")?.phase === "waiting" && server.calls.filter((c) => c.endsWith("/parts/2")).length === 1 + uploadRetryDelays.length);
    await uploads.cancel("k3c");
    await expect(running).rejects.toBeInstanceOf(UploadCancelledError);
    expect(server.media.get("med-1")!.state).toBe("purged");
  });

  for (const status of [400, 403, 404, 409, 413, 422]) {
    it(`fails at once without waiting on HTTP ${status}`, async () => {
      const server = fakeMediaServer();
      const uploads = immediate(new ResumableUploads());
      server.fault(/parts\/1$/, () => new HttpError(status, `Refused ${status}`));
      await expect(uploads.start(scope, bytesSource("notes.txt", 40), { key: `kf${status}`, transport: server.transport, sha256 })).rejects.toThrow(`Refused ${status}`);
      expect(server.calls.filter((c) => c.endsWith("/parts/1"))).toHaveLength(1);
      expect(uploads.get(`kf${status}`)?.phase).toBe("failed");
      uploads.resumeAll();
      await new Promise((r) => setTimeout(r, 10));
      expect(server.calls.filter((c) => c.endsWith("/parts/1"))).toHaveLength(1);
    });
  }

  it("cancel before the reservation answers discards the reservation once its ID arrives", async () => {
    const server = fakeMediaServer();
    const uploads = immediate(new ResumableUploads());
    server.block(/\/media$/);
    const running = uploads.start(scope, bytesSource("notes.txt", 40), { key: "k9", transport: server.transport, sha256 });
    await until(server.blockedNow);
    const cancelled = uploads.cancel("k9");
    await expect(running).rejects.toBeInstanceOf(UploadCancelledError);
    server.release();
    await cancelled;
    expect(server.calls).toContain("POST /conversations/room-a/media/med-1/abort");
    expect(server.media.get("med-1")!.state).toBe("purged");
    expect(server.calls.filter((c) => c.startsWith("PUT"))).toHaveLength(0);
    expect(uploads.size()).toBe(0);
  });

  it("fails at once on a refusal that a retry cannot fix", async () => {
    const server = fakeMediaServer();
    const uploads = immediate(new ResumableUploads());
    server.fault(/parts\/1$/, () => new HttpError(422, "This part does not match"));
    await expect(uploads.start(scope, bytesSource("notes.txt", 40), { key: "k4", transport: server.transport, sha256 })).rejects.toThrow("This part does not match");
    expect(server.calls.filter((c) => c.endsWith("/parts/1"))).toHaveLength(1);
    expect(uploads.get("k4")?.phase).toBe("failed");
  });

  it("cancel stops the transfer at once and asks the server to discard the upload", async () => {
    const server = fakeMediaServer();
    const uploads = immediate(new ResumableUploads());
    server.block(/parts\/2$/);
    const running = uploads.start(scope, bytesSource("notes.txt", 40), { key: "k5", transport: server.transport, sha256 });
    await until(server.blockedNow);
    await uploads.cancel("k5");
    await expect(running).rejects.toBeInstanceOf(UploadCancelledError);
    expect(server.calls).toContain("POST /conversations/room-a/media/med-1/abort");
    expect(server.media.get("med-1")!.state).toBe("purged");
    expect(server.calls.filter((c) => c.endsWith("/parts/3"))).toHaveLength(0);
    expect(uploads.size()).toBe(0);
  });

  it("a scope reset (sign-out) aborts every transfer and forgets every entry", async () => {
    const server = fakeMediaServer();
    const uploads = immediate(new ResumableUploads());
    server.block(/parts\/1$/);
    const first = uploads.start(scope, bytesSource("a.txt", 40), { key: "k6", transport: server.transport, sha256 });
    await until(server.blockedNow);
    const before = server.calls.length;
    uploads.reset();
    await expect(first).rejects.toBeInstanceOf(UploadCancelledError);
    expect(uploads.size()).toBe(0);
    expect(uploads.snapshot()).toEqual([]);
    expect(server.calls.length).toBe(before);
  });

  it("waits between retries and resumes at once when the client is back", async () => {
    const server = fakeMediaServer();
    const uploads = new ResumableUploads();
    let waits = 0;
    uploads.sleep = (_ms, signal, wake) =>
      new Promise<void>((resolve, reject) => {
        waits++;
        wake(resolve);
        signal.addEventListener("abort", () => reject(new UploadCancelledError()), { once: true });
      });
    server.fault(/parts\/1$/, network);
    const running = uploads.start(scope, bytesSource("notes.txt", 40), { key: "k7", transport: server.transport, sha256 });
    await until(() => uploads.get("k7")?.phase === "waiting");
    uploads.resumeAll();
    await expect(running).resolves.toBe("med-1");
    expect(waits).toBe(1);
  });

  it("uses the single-request upload with a server that offers no parts", async () => {
    const server = fakeMediaServer({ multipart: false });
    const uploads = immediate(new ResumableUploads());
    const phases: string[] = [];
    const id = await uploads.start(scope, bytesSource("notes.txt", 40), { key: "k8", transport: server.transport, sha256, onPhase: (p) => phases.push(p) });
    expect(server.calls).toEqual([
      "POST /conversations/room-a/media",
      "UPLOAD /conversations/room-a/media/med-1/upload",
      "POST /conversations/room-a/media/med-1/finalize",
    ]);
    expect(server.media.get(id)!.state).toBe("clean");
    expect([...new Set(phases)]).toEqual(["preparing", "uploading", "checking", "clean"]);
  });
}
