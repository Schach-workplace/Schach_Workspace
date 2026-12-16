// Connect 2.0 T048: shared cases for boards, notes, file links and the files
// tab. The web and mobile suites run them against the same modules. The fake
// server applies the rules of backend/platform/connect_boards.go (gapless
// revisions, per-element versions compared before the batch, atomic
// batches, a delete wins, no-ops never conflict, idempotent keys); the Go
// tests check the real server against the same rules.
type Boards = typeof import("./boards");
type Files = typeof import("./channelFiles");
import type { BoardElement, BoardOp, BoardTransport } from "./boards";

interface StoredElement extends BoardElement {}

export function fakeBoardServer(kind: "board" | "notes" = "board", options: { edit?: boolean; export?: boolean } = {}) {
  const elements = new Map<string, StoredElement>();
  const ledger = new Map<string, { hash: string; revision: number; ids: string[] }>();
  let revision = 0;
  let down = false;
  let dropAnswer = false;
  const calls: string[] = [];
  const board = () => ({ id: "brd_1", conversationId: "room-a", kind, title: "Plan", revision, elementCount: [...elements.values()].filter((e) => !e.deleted).length, createdBy: "u1", updatedBy: "u1", createdAt: "", updatedAt: "" });
  const permissions = () => ({ edit: options.edit !== false, export: options.export !== false });
  const clone = (e: StoredElement): BoardElement => JSON.parse(JSON.stringify(e));
  const canonical = (d: object) => JSON.stringify(Object.keys(d).sort().reduce((o, k) => ({ ...o, [k]: (d as any)[k] }), {}));

  function applyOps(user: string, key: string, ops: BoardOp[]) {
    const hash = JSON.stringify(ops);
    const previous = ledger.get(user + ":" + key);
    if (previous) {
      if (previous.hash !== hash) return { status: 409, body: { error: { code: "version_conflict" } } };
      return { status: 200, body: { board: board(), revision: previous.revision, elements: previous.ids.map((id) => clone(elements.get(id)!)), replayed: true } };
    }
    const work = new Map<string, { kind: string; data: any; deleted: boolean; changed: boolean; stored?: StoredElement }>();
    for (const op of ops) {
      const s = elements.get(op.id);
      if (s && !work.has(op.id)) work.set(op.id, { kind: s.kind, data: { ...s.data }, deleted: s.deleted, changed: false, stored: s });
    }
    const conflicts = new Set<string>();
    for (const op of ops) {
      let el = work.get(op.id);
      const version = el?.stored?.version ?? 0;
      if (op.op === "delete") {
        if (!el || el.deleted) continue;
        if (!el.stored) {
          work.delete(op.id);
          continue;
        }
        if (op.baseVersion !== version) {
          conflicts.add(op.id);
          continue;
        }
        Object.assign(el, { deleted: true, data: {}, changed: true });
        continue;
      }
      if (!el) {
        if (op.baseVersion !== 0) {
          conflicts.add(op.id);
          continue;
        }
        if (!op.kind) return { status: 422, body: { error: { code: "validation" } } };
        el = { kind: op.kind, data: {}, deleted: false, changed: false };
        work.set(op.id, el);
      }
      if (el.deleted) {
        conflicts.add(op.id);
        continue;
      }
      if (op.kind && op.kind !== el.kind) return { status: 422, body: { error: { code: "validation" } } };
      const next: any = { ...el.data };
      for (const [k, v] of Object.entries(op.data ?? {})) {
        if (v === null) delete next[k];
        else next[k] = v;
      }
      if (canonical(next) === canonical(el.data) && el.stored && !el.changed) continue;
      if (el.stored && op.baseVersion !== version) {
        conflicts.add(op.id);
        continue;
      }
      el.data = next;
      el.changed = true;
    }
    if (conflicts.size) {
      return {
        status: 409,
        body: {
          error: { code: "board_conflict" },
          revision,
          conflicts: [...conflicts].map((id) => ({ id, element: elements.has(id) ? clone(elements.get(id)!) : null })),
        },
      };
    }
    const changed = [...work.entries()].filter(([, w]) => w.changed);
    if (!changed.length) {
      return { status: 200, body: { board: board(), revision, elements: ops.filter((o) => elements.has(o.id)).map((o) => clone(elements.get(o.id)!)), noop: true } };
    }
    revision++;
    const out: BoardElement[] = [];
    for (const [id, w] of changed) {
      const e: StoredElement = { id, kind: w.kind as any, version: (w.stored?.version ?? 0) + 1, deleted: w.deleted, data: w.deleted ? {} : w.data, updatedBy: user, updatedRevision: revision, updatedAt: "" };
      elements.set(id, e);
      out.push(clone(e));
    }
    ledger.set(user + ":" + key, { hash, revision, ids: changed.map(([id]) => id) });
    return { status: 200, body: { board: board(), revision, elements: out } };
  }

  function transport(user: string): BoardTransport {
    return async (method, path, body) => {
      calls.push(`${user} ${method} ${path}`);
      if (down) return { status: 0, body: null };
      if (method === "GET" && /\/changes\?since=\d+$/.test(path)) {
        const since = Number(path.split("since=")[1]);
        if (since > revision) return { status: 200, body: { board: board(), revision, elements: [], permissions: permissions(), reset: true } };
        const list = [...elements.values()].filter((e) => e.updatedRevision > since).map(clone);
        return { status: 200, body: { board: board(), revision, elements: list, permissions: permissions() } };
      }
      if (method === "GET") {
        return { status: 200, body: { board: board(), revision, elements: [...elements.values()].filter((e) => !e.deleted).map(clone), permissions: permissions() } };
      }
      if (options.edit === false) return { status: 403, body: { error: { code: "forbidden" } } };
      const { clientOpId, ops } = body as { clientOpId: string; ops: BoardOp[] };
      const answer = applyOps(user, clientOpId, JSON.parse(JSON.stringify(ops)));
      if (dropAnswer) {
        dropAnswer = false;
        return { status: 0, body: null };
      }
      return answer;
    };
  }

  return {
    transport,
    calls,
    get revision() {
      return revision;
    },
    state() {
      return [...elements.values()].filter((e) => !e.deleted).map((e) => ({ id: e.id, data: e.data })).sort((a, b) => (a.id < b.id ? -1 : 1));
    },
    setDown(v: boolean) {
      down = v;
    },
    /** The next op batch is applied, but its answer is lost. */
    loseNextAnswer() {
      dropAnswer = true;
    },
    /** Applies a batch directly, as another client would. */
    apply: (user: string, key: string, ops: BoardOp[]) => applyOps(user, key, ops),
  };
}

const viewOf = (r: { view(): BoardElement[] }) =>
  r.view().map((e) => ({ id: e.id, data: e.data })).sort((a, b) => (a.id < b.id ? -1 : 1));

/** A small deterministic PRNG, so a failing interleaving can be replayed. */
function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

export function registerBoardCases(it: any, expect: any, b: Boards, f: Files) {
  it("merges edits of different elements and rebases a conflicting edit", async () => {
    const server = fakeBoardServer();
    const alice = new b.BoardReplica("room-a", "brd_1");
    const bob = new b.BoardReplica("room-a", "brd_1");
    await alice.open(server.transport("alice"));
    await bob.open(server.transport("bob"));
    alice.set("s1", { text: "Alice", x: 1 }, "sticky");
    await alice.flush(server.transport("alice"));
    await bob.poll(server.transport("bob"));
    // Both edit s1 from version 1; Bob also adds s2 in the same batch.
    alice.set("s1", { text: "Alice v2" });
    bob.set("s1", { color: "blue" });
    bob.set("s2", { text: "Bob" }, "sticky");
    await alice.flush(server.transport("alice"));
    await bob.flush(server.transport("bob"));
    expect(bob.hasUnsaved).toBe(false);
    await alice.poll(server.transport("alice"));
    await bob.poll(server.transport("bob"));
    expect(viewOf(alice)).toEqual(server.state());
    expect(viewOf(bob)).toEqual(server.state());
    expect(server.state().find((e) => e.id === "s1")!.data).toEqual({ text: "Alice v2", x: 1, color: "blue" });
  });

  it("lets a delete win over a concurrent edit", async () => {
    const server = fakeBoardServer();
    const alice = new b.BoardReplica("room-a", "brd_1");
    const bob = new b.BoardReplica("room-a", "brd_1");
    await alice.open(server.transport("alice"));
    alice.set("s1", { text: "x" }, "sticky");
    await alice.flush(server.transport("alice"));
    await bob.open(server.transport("bob"));
    alice.remove("s1");
    expect(() => alice.set("s1", { text: "again" })).toThrow(/deleted/);
    bob.set("s1", { text: "edited" });
    await alice.flush(server.transport("alice"));
    await bob.flush(server.transport("bob"));
    await bob.poll(server.transport("bob"));
    expect(server.state()).toEqual([]);
    expect(bob.view()).toEqual([]);
    expect(bob.hasUnsaved).toBe(false);
  });

  it("never misses another client's batch between its own revisions", async () => {
    const server = fakeBoardServer();
    const alice = new b.BoardReplica("room-a", "brd_1");
    await alice.open(server.transport("alice"));
    // Someone else's batch lands at revision 1, Alice's at revision 2.
    server.apply("carol", "c1", [{ op: "set", id: "c", kind: "rect", baseVersion: 0, data: { x: 5 } }]);
    alice.set("a", { x: 1 }, "rect");
    await alice.flush(server.transport("alice"));
    expect(alice.revision).toBe(0);
    await alice.poll(server.transport("alice"));
    expect(alice.revision).toBe(2);
    expect(viewOf(alice)).toEqual(server.state());
  });

  it("retries a batch whose answer was lost with the same key, applied once", async () => {
    const server = fakeBoardServer();
    const alice = new b.BoardReplica("room-a", "brd_1");
    await alice.open(server.transport("alice"));
    alice.set("a", { x: 1 }, "rect");
    server.loseNextAnswer();
    await alice.flush(server.transport("alice"));
    expect(alice.state).toBe("offline");
    expect(alice.hasUnsaved).toBe(true);
    expect(server.revision).toBe(1);
    // Local edits made meanwhile wait behind the batch on the wire.
    alice.set("a", { x: 2 });
    await alice.flush(server.transport("alice"));
    expect(server.revision).toBe(2);
    await alice.poll(server.transport("alice"));
    expect(viewOf(alice)).toEqual([{ id: "a", data: { x: 2 } }]);
    expect(alice.hasUnsaved).toBe(false);
  });

  it("keeps local edits while offline and sends them when the server is back", async () => {
    const server = fakeBoardServer("notes");
    const alice = new b.BoardReplica("room-a", "brd_1");
    await alice.open(server.transport("alice"));
    server.setDown(true);
    const order = b.orderBetween();
    alice.set("b1", { text: "Draft", order, style: "p" }, "block");
    await alice.flush(server.transport("alice"));
    expect(alice.view().map((e) => e.data.text)).toEqual(["Draft"]);
    expect(alice.state).toBe("offline");
    server.setDown(false);
    await alice.flush(server.transport("alice"));
    expect(server.state()).toEqual([{ id: "b1", data: { text: "Draft", order, style: "p" } }]);
  });

  it("shows a read-only board and refuses local edits", async () => {
    const server = fakeBoardServer("board", { edit: false });
    const viewer = new b.BoardReplica("room-a", "brd_1");
    await viewer.open(server.transport("viewer"));
    expect(viewer.permissions.edit).toBe(false);
    expect(() => viewer.set("x", { x: 1 }, "rect")).toThrow(b.ReadOnlyBoardError);
    expect(() => viewer.remove("x")).toThrow(b.ReadOnlyBoardError);
  });

  it("drops a refused batch and falls back to the server's state", async () => {
    const server = fakeBoardServer();
    const alice = new b.BoardReplica("room-a", "brd_1");
    await alice.open(server.transport("alice"));
    const refuse: BoardTransport = async (method, path, body) =>
      method === "POST" ? { status: 413, body: { error: { code: "board_payload_too_large" } } } : server.transport("alice")(method, path, body);
    alice.set("a", { text: "big" }, "sticky");
    await alice.flush(refuse);
    expect(alice.view()).toEqual([]);
    expect(alice.error).toMatch(/too large/);
    expect(() => alice.set("a", { text: "x".repeat(b.BOARD_LIMITS.textRunes + 1) }, "sticky")).toThrow(/4000/);
    expect(() => alice.set("a", { script: "x" } as any, "sticky")).toThrow();
  });

  it("converges for random interleavings of three clients", async () => {
    for (const seed of [1, 7, 42, 99, 1234, 2026]) {
      const rand = prng(seed);
      const server = fakeBoardServer();
      const users = ["a", "b", "c"];
      const replicas = users.map(() => new b.BoardReplica("room-a", "brd_1"));
      for (let i = 0; i < 3; i++) await replicas[i].open(server.transport(users[i]));
      for (let step = 0; step < 150; step++) {
        const i = Math.floor(rand() * 3);
        const r = replicas[i];
        const t = server.transport(users[i]);
        const action = rand();
        const visible = r.view();
        const pick = visible[Math.floor(rand() * visible.length)];
        if (action < 0.15 || (action < 0.45 && !pick)) {
          r.set(`n${step}${users[i]}`, { x: Math.floor(rand() * 100) }, "rect");
        } else if (action < 0.45) {
          r.set(pick.id, { x: Math.floor(rand() * 100), ...(rand() < 0.5 ? { text: `${users[i]}${step}` } : {}) });
        } else if (action < 0.55 && pick) {
          r.remove(pick.id);
        } else if (action < 0.8) {
          await r.flush(t);
        } else {
          await r.poll(t);
        }
      }
      for (let round = 0; round < 5; round++) {
        for (let i = 0; i < 3; i++) await replicas[i].flush(server.transport(users[i]));
      }
      for (let i = 0; i < 3; i++) {
        await replicas[i].poll(server.transport(users[i]));
        expect([seed, i, replicas[i].hasUnsaved]).toEqual([seed, i, false]);
        expect([seed, i, viewOf(replicas[i])]).toEqual([seed, i, server.state()]);
      }
    }
  });

  it("orders notes blocks with keys every client and the server sort alike", () => {
    const keys: string[] = [b.orderBetween()];
    for (let i = 0; i < 60; i++) keys.push(b.orderBetween(keys[keys.length - 1]));
    for (let i = 0; i < 60; i++) keys.splice(1, 0, b.orderBetween(keys[0], keys[1]));
    const sorted = [...keys].sort();
    expect(sorted).toEqual(keys.slice().sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)));
    for (let i = 1; i < keys.length; i++) expect(keys[i - 1] < keys[i]).toBe(true);
    for (const k of keys) expect(k).toMatch(/^[0-9a-z]{1,64}$/);
    expect(() => b.orderBetween("b", "a")).toThrow();
    // Equal keys (concurrent inserts) still give a key after them.
    expect(b.orderBetween("m", "m") > "m").toBe(true);
    // Concurrent inserts at the same key tie-break by ID.
    const els = b.sortElements([
      { id: "z", data: { order: "m" } },
      { id: "a", data: { order: "m" } },
      { id: "q", data: { order: "c" } },
    ]);
    expect(els.map((e) => e.id)).toEqual(["q", "a", "z"]);
  });

  it("builds and parses independently scoped knowledge links", () => {
    const server = "https://connect.example.com/";
    const file = f.knowledgeLink(server, "co_1", { kind: "file", conversationId: "room_b", mediaId: "med_1" });
    expect(file).toBe("https://connect.example.com/#connect?company=co_1&conversation=room_b&file=med_1");
    expect(f.parseKnowledgeLink(file, server)).toEqual({ kind: "file", companyId: "co_1", conversationId: "room_b", mediaId: "med_1" });
    const exp = f.knowledgeLink(server, "co_1", { kind: "export", conversationId: "room_b", boardId: "brd_1", exportId: "bex_1" });
    expect(f.parseKnowledgeLink(exp, server)).toEqual({ kind: "export", companyId: "co_1", conversationId: "room_b", boardId: "brd_1", exportId: "bex_1" });
    expect(f.parseKnowledgeLink(f.knowledgeLink(server, "co_1", { kind: "board", conversationId: "r", boardId: "b" }), server)?.kind).toBe("board");
    // Other servers, message links, unknown keys and bad IDs are not links.
    expect(f.parseKnowledgeLink(file, "https://evil.example.com")).toBeNull();
    expect(f.parseKnowledgeLink("https://connect.example.com/#connect?conversation=r&message=m", server)).toBeNull();
    expect(f.parseKnowledgeLink(file + "&token=x", server)).toBeNull();
    expect(f.parseKnowledgeLink("https://connect.example.com/#connect?conversation=r&file=../x", server)).toBeNull();
    expect(f.knowledgeLink(server, "co 1", { kind: "file", conversationId: "r", mediaId: "m" })).toBe("");
    const body = `See ${file} and ${file}, also https://connect.example.com/#connect?company=co_2&conversation=r&file=m`;
    expect(f.findKnowledgeLinks(body, server, "co_1")).toEqual([{ kind: "file", companyId: "co_1", conversationId: "room_b", mediaId: "med_1" }]);
  });

  it("resolves a file link only with the reader's own access", async () => {
    const file = { id: "med_1", fileName: "plan.txt" };
    const ok = await f.resolveFileLink(async () => ({ file }) as any, { conversationId: "r", mediaId: "med_1" });
    expect(ok).toEqual({ state: "ok", file });
    for (const status of [404, 403, 410]) {
      const denied = await f.resolveFileLink(async () => {
        throw Object.assign(new Error("Not found"), { status });
      }, { conversationId: "r", mediaId: "med_1" });
      expect(denied).toEqual({ state: "denied" });
    }
    const failed = await f.resolveFileLink(async () => {
      throw Object.assign(new Error("Cannot reach the server"), { status: 0 });
    }, { conversationId: "r", mediaId: "med_1" });
    expect(failed.state).toBe("error");
    expect(f.channelFilePath("r 1", "m")).toBe("/conversations/r%201/files/m");
  });

  it("filters, pages and caches the files tab", () => {
    const mk = (id: string, kind: any, fileName: string) => ({ id, kind, fileName }) as any;
    const files = [mk("1", "image", "Photo.png"), mk("2", "document", "Plan.pdf"), mk("3", "document", "notes.txt")];
    expect(f.filterChannelFiles(files, "document").map((x) => x.id)).toEqual(["2", "3"]);
    expect(f.filterChannelFiles(files, "all", "PLAN").map((x) => x.id)).toEqual(["2"]);
    expect(f.channelFilesPath("room", "12:med_1", 20)).toBe("/conversations/room/files?limit=20&before=12%3Amed_1");
    const key = f.channelFilesStore.key("https://one.test", "co", "u", "room");
    f.channelFilesStore.set(key, { files: files.slice(0, 2), nextCursor: "c" });
    f.channelFilesStore.append(key, { files: files.slice(1) });
    expect(f.channelFilesStore.get(key)!.files.map((x) => x.id)).toEqual(["1", "2", "3"]);
    expect(f.channelFilesStore.get(key)!.nextCursor).toBeUndefined();
    f.clearChannelFiles();
    expect(f.channelFilesStore.size()).toBe(0);
    expect(f.formatFileSize(512)).toBe("512 B");
    expect(f.formatFileSize(2048)).toBe("2.0 KB");
  });
}
