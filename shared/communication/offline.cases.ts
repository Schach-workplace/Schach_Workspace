// Connect 2.0 T024: shared cases for durable drafts and the offline queue,
// run by the web (frontend/src/communication/offline.test.ts) and mobile
// (mobile/src/offline.test.ts) suites. Storage, cipher, server and clock are
// deterministic fakes, so a "crash" is exact: the old process stops where it
// is (its pending promises never settle) and a new one starts on the same
// device storage.
import * as drafts from "./drafts";
import {
  OFFLINE_MAX_QUEUED_PER_ROOM,
  OFFLINE_RETENTION_MS,
  OFFLINE_SEND_WINDOW_MS,
  OfflineQueueFullError,
  OfflineStore,
  classifySendError,
  noticeText,
  roomCheckFromMeta,
  startOfflineRunner,
  watchOfflinePolicy,
  type FlushDeps,
  type QueuedSend,
  type RoomCheck,
} from "./offline";
import { offlineRecordName, sealedVault, type OfflineCipher, type RawOfflineStore } from "./offlineVault";
import { RICH_TEXT_FORMAT } from "./richText";
import type { MessageCapabilities } from "./messageCapabilities";

/** Device storage that can stop mid-write (the crash point). */
export function fakeDeviceStore() {
  const map = new Map<string, string>();
  const state = { block: false, writes: 0 };
  const never = new Promise<never>(() => {});
  const store: RawOfflineStore & { map: Map<string, string>; state: typeof state } = {
    map,
    state,
    async get(name) {
      return map.get(name) ?? null;
    },
    async set(name, value) {
      if (state.block) return never;
      state.writes++;
      map.set(name, value);
    },
    async delete(name) {
      if (state.block) return never;
      map.delete(name);
    },
    async clear() {
      map.clear();
    },
  };
  return store;
}

/** A keyed, reversible stand-in for AES-GCM: another key cannot open it. */
export function fakeKeychain() {
  const chain = { key: 1, destroyed: 0 };
  const cipher: OfflineCipher & { chain: typeof chain } = {
    chain,
    async seal(plain) {
      const scrambled = [...encodeURIComponent(plain)].reverse().join("");
      return `k${chain.key}:${scrambled}`;
    },
    async open(sealed) {
      const [key, ...rest] = sealed.split(":");
      if (key !== `k${chain.key}`) throw new Error("wrong key");
      return decodeURIComponent([...rest.join(":")].reverse().join(""));
    },
    async destroy() {
      chain.key++;
      chain.destroyed++;
    },
  };
  return cipher;
}

interface Stored {
  room: string;
  key: string;
  hash: string;
  body: string;
}

/** The server's dedupe (messages.go): same sender, room and client ID. */
export function fakeServer() {
  const messages: Stored[] = [];
  const control = {
    down: false,
    hang: "" as "" | "before" | "after",
    onAck: null as null | (() => void),
    reject: new Map<string, { status: number; message: string }>(),
    rooms: new Map<string, RoomCheck | "gone">(),
    requests: 0,
    /** Bodies of every send request, in order. */
    sent: [] as string[],
    /** While set, sends wait for it before the server handles them. */
    gate: null as Promise<void> | null,
    /** Errors (with status) the room read throws while set. */
    roomError: null as null | { status?: number },
  };
  const never = new Promise<never>(() => {});
  const deps: FlushDeps = {
    async checkRoom(room) {
      if (control.down) throw Object.assign(new Error("offline"), { status: 0 });
      if (control.roomError) throw Object.assign(new Error("room read failed"), control.roomError);
      const r = control.rooms.get(room);
      if (r === "gone") throw Object.assign(new Error("not found"), { status: 404 });
      return r ?? { access: "ok", canPost: true };
    },
    async send(item: QueuedSend) {
      control.requests++;
      control.sent.push(item.payload.body);
      if (control.gate) await control.gate;
      if (control.down) throw Object.assign(new Error("offline"), { status: 0 });
      if (control.hang === "before") return never;
      const rejected = control.reject.get(item.payload.body);
      if (rejected) throw Object.assign(new Error(rejected.message), { status: rejected.status });
      const hash = JSON.stringify(item.payload);
      const old = messages.find((m) => m.room === item.conversationId && m.key === item.id);
      if (old && old.hash !== hash) throw Object.assign(new Error("conflict"), { status: 409 });
      if (!old) messages.push({ room: item.conversationId, key: item.id, hash, body: item.payload.body });
      if (control.hang === "after") return never;
      control.onAck?.();
      return { message: { id: "m-" + item.id } };
    },
  };
  return { messages, control, deps };
}

export function registerOfflineCases(it: any, expect: any) {
  const server = "https://one.test";
  const nsA = { serverOrigin: server, companyId: "company-a", userId: "user-a" };
  const nsB = { serverOrigin: server, companyId: "company-b", userId: "user-a" };
  const nsOtherUser = { serverOrigin: server, companyId: "company-a", userId: "user-b" };
  const room = (ns: typeof nsA, conversationId = "room-1", threadRootId = "") => ({
    ...ns,
    conversationId,
    ...(threadRootId ? { threadRootId } : {}),
  });
  let seq = 0;
  const payload = (body: string, extra: Partial<drafts.SendInput> = {}): drafts.SendInput => ({
    clientMessageId: `client-${++seq}`,
    body,
    replyToId: "",
    mentionIds: [],
    mentionAll: false,
    ...extra,
  });

  /** One device: storage and keychain survive restarts; the process does not. */
  function device(start = 1_000_000) {
    const raw = fakeDeviceStore();
    const keychain = fakeKeychain();
    const clock = { now: start };
    let store: OfflineStore | null = null;
    const boot = () => {
      store?.dispose();
      drafts.forgetDraftMemoryForRestart();
      store = new OfflineStore({ now: () => clock.now, setTimer: () => 0, clearTimer: () => {} });
      store.configure(sealedVault(raw, keychain));
      store.setPolicy("device");
      return store;
    };
    boot();
    return {
      raw,
      keychain,
      clock,
      get store() {
        return store!;
      },
      restart: boot,
      /** Values that open with the current key (what an attacker without the key cannot read is excluded). */
      async readable() {
        const out: string[] = [];
        for (const v of raw.map.values())
          try {
            out.push(await keychain.open(v));
          } catch {
            /* sealed under a destroyed key */
          }
        return out;
      },
    };
  }

  const typeDraft = async (d: ReturnType<typeof device>, body: string, scope = room(nsA)) => {
    drafts.markDraftDurable(scope);
    drafts.writeDraft(scope, { body });
    await d.store.persistNow();
  };

  it("restores a durable draft exactly once after a restart, and only in its own scope", async () => {
    drafts.clearAllDrafts();
    const d = device();
    await d.store.attach(nsA);
    await typeDraft(d, "Quarterly zirconledger");
    d.restart();
    // Another company and another user of the same device see nothing.
    await d.store.attach(nsB);
    expect(drafts.readDraft(room(nsB)).body).toBe("");
    await d.store.attach(nsOtherUser);
    expect(drafts.readDraft(room(nsOtherUser)).body).toBe("");
    await d.store.attach(nsA);
    expect(drafts.readDraft(room(nsA)).body).toBe("Quarterly zirconledger");
    // Restored once: attaching again does not restore over newer typing.
    drafts.writeDraft(room(nsA), { body: "Edited" });
    await d.store.attach(nsA);
    expect(drafts.readDraft(room(nsA)).body).toBe("Edited");
    await d.store.persistNow();
    d.restart();
    await d.store.attach(nsA);
    expect(drafts.readDraft(room(nsA)).body).toBe("Edited");
  });

  it("keeps only sealed text in device storage, and never form drafts", async () => {
    drafts.clearAllDrafts();
    const d = device();
    await d.store.attach(nsA);
    drafts.writeDraft({ ...nsA, conversationId: "task:new" }, { body: "Form secret" });
    await typeDraft(d, "Quarterly zirconledger");
    await d.store.enqueue(room(nsA), payload("Queued zirconledger"));
    const raw = [...d.raw.map.values()].join("\n");
    expect(raw).not.toContain("zirconledger");
    expect(raw).not.toContain("company-a");
    expect([...d.raw.map.keys()].every((k) => k.startsWith(offlineRecordName(nsA)))).toBe(true);
    const opened = (await d.readable()).join("\n");
    expect(opened).toContain("zirconledger");
    expect(opened).not.toContain("Form secret");
  });

  // The exactly-once matrix: a crash before the queued item is on the device,
  // after it is, after the request reached the server, and after the server's
  // answer but before the removal was written.
  const steps = [
    { step: "before persist", delivered: 0 },
    { step: "after persist", delivered: 1 },
    { step: "after send request", delivered: 1 },
    { step: "after server ack", delivered: 1 },
  ] as const;
  for (const { step, delivered } of steps)
    it(`delivers a queued send exactly once after a crash ${step}`, async () => {
      drafts.clearAllDrafts();
      const d = device();
      const s = fakeServer();
      await d.store.attach(nsA);
      await typeDraft(d, "Ship the zirconledger");
      const sent = payload("Ship the zirconledger");
      if (step === "before persist") {
        d.raw.state.block = true;
        void d.store.enqueue(room(nsA), sent);
        await Promise.resolve();
      } else {
        await d.store.enqueue(room(nsA), sent);
        if (step === "after send request") {
          s.control.hang = "after";
          void d.store.flush(s.deps);
          await new Promise((r) => setTimeout(r, 0));
        }
        if (step === "after server ack") {
          s.control.onAck = () => {
            d.raw.state.block = true;
          };
          void d.store.flush(s.deps);
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      // Crash: the old process stops here.
      d.raw.state.block = false;
      s.control.hang = "";
      s.control.onAck = null;
      d.restart();
      await d.store.attach(nsA);
      if (step === "before persist") {
        // Nothing left the device: the typed draft is restored once instead.
        expect(d.store.items()).toEqual([]);
        expect(drafts.readDraft(room(nsA)).body).toBe("Ship the zirconledger");
      } else {
        // Queued under the frozen ID; the composer is not refilled with it.
        expect(d.store.items().map((q) => q.id)).toEqual([sent.clientMessageId]);
        expect(drafts.readDraft(room(nsA)).body).toBe("");
      }
      await d.store.flush(s.deps);
      await d.store.flush(s.deps);
      expect(s.messages.length).toBe(delivered);
      expect(new Set(s.messages.map((m) => m.key)).size).toBe(delivered);
      expect(d.store.items()).toEqual([]);
      // And after one more restart nothing comes back.
      await d.store.idle();
      d.restart();
      await d.store.attach(nsA);
      expect(d.store.items()).toEqual([]);
    });

  it("continues an online send that was waiting for its answer under the same client ID", async () => {
    drafts.clearAllDrafts();
    const d = device();
    const s = fakeServer();
    await d.store.attach(nsA);
    const scope = room(nsA);
    const frozen = payload("Online zirconledger");
    drafts.markDraftDurable(scope);
    drafts.writeDraft(scope, { body: frozen.body, pendingPayload: frozen, busy: true });
    // The composer writes the frozen payload before its request.
    await d.store.persistNow();
    // The request reached the server; the app died before the answer.
    await s.deps.send({ ...nsA, id: frozen.clientMessageId, conversationId: "room-1", threadRootId: "", payload: frozen } as QueuedSend);
    d.restart();
    await d.store.attach(nsA);
    expect(drafts.readDraft(scope).body).toBe("");
    expect(d.store.items()[0]).toMatchObject({ id: frozen.clientMessageId, attempts: 1 });
    await d.store.flush(s.deps);
    expect(s.messages.length).toBe(1);
    expect(d.store.items()).toEqual([]);
  });

  it("sends each message once when flushes overlap", async () => {
    drafts.clearAllDrafts();
    const d = device();
    const s = fakeServer();
    await d.store.attach(nsA);
    for (const body of ["one", "two", "three"]) await d.store.enqueue(room(nsA), payload(body));
    await Promise.all([d.store.flush(s.deps), d.store.flush(s.deps), d.store.flush(s.deps)]);
    expect(s.messages.map((m) => m.body)).toEqual(["one", "two", "three"]);
    expect(s.control.requests).toBe(3);
  });

  it("flushes in order per room and holds later sends behind a failure until the user resolves it", async () => {
    drafts.clearAllDrafts();
    const d = device();
    const s = fakeServer();
    await d.store.attach(nsA);
    await d.store.enqueue(room(nsA), payload("first"));
    const second = await d.store.enqueue(room(nsA), payload("second"));
    await d.store.enqueue(room(nsA), payload("third"));
    await d.store.enqueue(room(nsA, "room-2"), payload("other room"));
    s.control.reject.set("second", { status: 422, message: "Messages can have at most 1,000 lines." });
    const result = await d.store.flush(s.deps);
    expect(s.messages.map((m) => m.body)).toEqual(["first", "other room"]);
    expect(result.failed).toEqual([second.id]);
    const rows = d.store.rows("room-1");
    expect(rows.map((r) => [r.text, r.failed])).toEqual([
      ["second", true],
      ["third", false],
    ]);
    expect(rows[0].status).toBe("Not sent. Messages can have at most 1,000 lines.");
    expect(rows[0]).toMatchObject({ canRetry: true, canEdit: true, canDiscard: true, canCancel: false });
    expect(rows[1].status).toBe("Waiting: an earlier message was not sent.");
    // Held: another flush does not reorder.
    await d.store.flush(s.deps);
    expect(s.messages.map((m) => m.body)).toEqual(["first", "other room"]);
    // The user moves the failed text back into the composer, then the rest goes.
    expect(d.store.restoreToDraft(second.id)).toBe(true);
    expect(drafts.readDraft(room(nsA)).body).toBe("second");
    await d.store.flush(s.deps);
    expect(s.messages.map((m) => m.body)).toEqual(["first", "other room", "third"]);
  });

  it("purges a room's queued sends with an explanation when access is gone (E009)", async () => {
    drafts.clearAllDrafts();
    const d = device();
    const s = fakeServer();
    await d.store.attach(nsA);
    // Offline: two messages wait, the app restarts, the connection returns.
    s.control.down = true;
    await d.store.enqueue(room(nsA), payload("one"));
    await d.store.enqueue(room(nsA), payload("two"));
    expect((await d.store.flush(s.deps)).offline).toBe(true);
    expect(d.store.offline).toBe(true);
    d.restart();
    await d.store.attach(nsA);
    s.control.down = false;
    await d.store.flush(s.deps);
    expect(s.messages.map((m) => m.body)).toEqual(["one", "two"]);
    // Offline again, two more, then Alice is removed from the room.
    await d.store.enqueue(room(nsA), payload("three"));
    await d.store.enqueue(room(nsA), payload("four"));
    await typeDraft(d, "unsent draft");
    s.control.rooms.set("room-1", "gone");
    const result = await d.store.flush(s.deps);
    expect(result.purged).toBe(2);
    expect(s.messages.map((m) => m.body)).toEqual(["one", "two"]);
    expect(d.store.items()).toEqual([]);
    expect(drafts.readDraft(room(nsA)).body).toBe("");
    const [notice] = d.store.notices();
    expect(notice).toMatchObject({ reason: "access_lost", count: 2, conversationId: "room-1" });
    expect(noticeText(notice)).toBe(
      "2 unsent messages were removed from this device because you can no longer post in that conversation.",
    );
    await d.store.idle();
    expect((await d.readable()).join("")).not.toContain("three");
    d.restart();
    await d.store.attach(nsA);
    expect(d.store.items()).toEqual([]);
  });

  it("purges when the member epoch changed (removed and re-added while offline)", async () => {
    drafts.clearAllDrafts();
    const d = device();
    const s = fakeServer();
    await d.store.attach(nsA);
    await d.store.enqueue(room(nsA), payload("old membership"), { memberEpoch: 3 });
    s.control.rooms.set("room-1", { access: "ok", canPost: true, memberEpoch: 4 });
    expect((await d.store.flush(s.deps)).purged).toBe(1);
    expect(s.control.requests).toBe(0);
  });

  it("turns the head into a failed draft when the room no longer allows posting", async () => {
    drafts.clearAllDrafts();
    const d = device();
    const s = fakeServer();
    await d.store.attach(nsA);
    const a = await d.store.enqueue(room(nsA), payload("**announcement**", { format: RICH_TEXT_FORMAT }));
    await d.store.enqueue(room(nsA), payload("later"));
    s.control.rooms.set("room-1", { access: "ok", canPost: false });
    await d.store.flush(s.deps);
    expect(s.control.requests).toBe(0);
    const rows = d.store.rows("room-1");
    expect(rows[0]).toMatchObject({ failed: true, text: "announcement", canRetry: true });
    expect(rows[0].status).toBe("Not sent. You can no longer post in this conversation.");
    expect(rows[1].status).toBe("Waiting: an earlier message was not sent.");
    // Never silently dropped: it stays until the user discards it.
    d.restart();
    await d.store.attach(nsA);
    expect(d.store.rows("room-1")[0]).toMatchObject({ id: a.id, failed: true });
    expect(d.store.discard(a.id)).toBe(true);
    s.control.rooms.set("room-1", { access: "ok", canPost: true });
    await d.store.flush(s.deps);
    expect(s.messages.map((m) => m.body)).toEqual(["later"]);
  });

  it("fails only the message when a 404 concerns its reply source (the room read still succeeds)", async () => {
    drafts.clearAllDrafts();
    const d = device();
    const s = fakeServer();
    await d.store.attach(nsA);
    await d.store.enqueue(room(nsA), payload("reply", { replyToId: "deleted" }));
    s.control.reject.set("reply", { status: 404, message: "not found" });
    await d.store.flush(s.deps);
    expect(d.store.rows("room-1")[0].status).toBe("Not sent. The message you replied to is no longer available.");
    expect(d.store.notices()).toEqual([]);
  });

  it("keeps the queue and the same client ID through transient failures", async () => {
    drafts.clearAllDrafts();
    const d = device();
    const s = fakeServer();
    await d.store.attach(nsA);
    const item = await d.store.enqueue(room(nsA), payload("retry me"));
    expect(d.store.rows("room-1")[0]).toMatchObject({ canCancel: true, status: "Queued." });
    s.control.reject.set("retry me", { status: 503, message: "busy" });
    expect((await d.store.flush(s.deps)).offline).toBe(true);
    // A 5xx is an answer, not a lost connection (T024 M1).
    expect(d.store.rows("room-1")[0]).toMatchObject({ canCancel: false, status: "Waiting to retry." });
    expect(d.store.offline).toBe(false);
    s.control.reject.clear();
    d.clock.now += 120_000;
    await d.store.flush(s.deps);
    expect(s.messages.map((m) => m.key)).toEqual([item.id]);
    expect(classifySendError({ status: 0 })).toBe("transient");
    expect(classifySendError(new Error("no status"))).toBe("transient");
    expect(classifySendError({ status: 401 })).toBe("session");
    expect(classifySendError({ status: 403 })).toBe("access");
    expect(classifySendError({ status: 409 })).toBe("conflict");
    expect(classifySendError({ status: 422 })).toBe("invalid");
  });

  it("cancels only a send that never left the device", async () => {
    drafts.clearAllDrafts();
    const d = device();
    const s = fakeServer();
    await d.store.attach(nsA);
    const a = await d.store.enqueue(room(nsA), payload("cancel me"));
    expect(d.store.cancel(a.id)).toBe(true);
    const b = await d.store.enqueue(room(nsA), payload("in flight"));
    s.control.reject.set("in flight", { status: 502, message: "bad gateway" });
    await d.store.flush(s.deps);
    // It may have reached the server: it can no longer be cancelled.
    expect(d.store.cancel(b.id)).toBe(false);
    expect(d.store.discard(b.id)).toBe(false);
    s.control.reject.clear();
    d.clock.now += 120_000;
    await d.store.flush(s.deps);
    expect(s.messages.map((m) => m.body)).toEqual(["in flight"]);
  });

  for (const reason of ["logout", "company_switch", "denied"] as const)
    it(`wipes memory and every device record on ${reason}`, async () => {
      drafts.clearAllDrafts();
      const d = device();
      await d.store.attach(nsA);
      await typeDraft(d, "Quarterly zirconledger");
      await d.store.enqueue(room(nsA), payload("queued zirconledger"));
      expect(d.raw.map.size).toBeGreaterThan(0);
      d.store.reset(reason);
      drafts.clearAllDrafts();
      // Unreadable at once (key destroyed first), and gone once the lane drains.
      expect(await d.readable()).toEqual([]);
      expect(d.store.items()).toEqual([]);
      await d.store.idle();
      expect(d.raw.map.size).toBe(0);
      expect(d.store.notices().map((n) => n.reason)).toEqual(reason === "logout" ? [] : ["scope_reset"]);
      d.restart();
      await d.store.attach(nsA);
      expect(drafts.readDraft(room(nsA)).body).toBe("");
      expect(d.store.items()).toEqual([]);
    });

  it("purges a room's queue with its drafts at a room boundary (T016)", async () => {
    drafts.clearAllDrafts();
    const d = device();
    await d.store.attach(nsA);
    await d.store.enqueue(room(nsA), payload("room one"));
    await d.store.enqueue(room(nsA, "room-2"), payload("room two"));
    drafts.clearConversationDrafts("company-a", "user-a", "room-1");
    expect(d.store.items().map((q) => q.payload.body)).toEqual(["room two"]);
    expect(d.store.notices()[0]).toMatchObject({ reason: "access_lost", count: 1 });
    await d.store.idle();
    d.restart();
    await d.store.attach(nsA);
    expect(d.store.items().map((q) => q.payload.body)).toEqual(["room two"]);
  });

  it("expires queued sends after 24 hours and prunes everything after 7 days on start", async () => {
    drafts.clearAllDrafts();
    const d = device();
    const s = fakeServer();
    await d.store.attach(nsA);
    const old = await d.store.enqueue(room(nsA), payload("stale"));
    d.clock.now += OFFLINE_SEND_WINDOW_MS + 1;
    await d.store.flush(s.deps);
    expect(s.control.requests).toBe(0);
    expect(d.store.rows("room-1")[0].status).toBe("Not sent. Not sent within 24 hours.");
    // The user can still choose to send it (same client ID).
    expect(d.store.retry(old.id)).toBe(true);
    await d.store.flush(s.deps);
    expect(s.messages.map((m) => m.key)).toEqual([old.id]);
    await d.store.enqueue(room(nsA), payload("forgotten"));
    s.control.down = true;
    await d.store.flush(s.deps);
    await typeDraft(d, "old draft", room(nsA, "room-3"));
    d.clock.now += OFFLINE_RETENTION_MS + 1;
    d.restart();
    await d.store.attach(nsA);
    expect(d.store.items()).toEqual([]);
    expect(drafts.readDraft(room(nsA, "room-3")).body).toBe("");
    expect(d.store.notices()).toEqual([expect.objectContaining({ reason: "expired", count: 2 })]);
  });

  it("bounds the queue per room", async () => {
    drafts.clearAllDrafts();
    const d = device();
    await d.store.attach(nsA);
    for (let i = 0; i < OFFLINE_MAX_QUEUED_PER_ROOM; i++) await d.store.enqueue(room(nsA), payload("m" + i));
    drafts.writeDraft(room(nsA), { body: "one too many" });
    await expect(d.store.enqueue(room(nsA), payload("one too many"))).rejects.toBeInstanceOf(OfflineQueueFullError);
    expect(drafts.readDraft(room(nsA)).body).toBe("one too many");
  });

  it("falls back to plain text when a restored format is no longer supported", async () => {
    drafts.clearAllDrafts();
    const d = device();
    const s = fakeServer();
    await d.store.attach(nsA);
    d.store.setFormats([RICH_TEXT_FORMAT]);
    await typeDraft(d, "**bold** plan", room(nsA, "room-1"));
    const queued = await d.store.enqueue(room(nsA, "room-2"), payload("_queued_ plan", { format: RICH_TEXT_FORMAT }));
    d.restart();
    await d.store.attach(nsA);
    // Offline after the restart the composer keeps the last negotiated formats.
    expect(d.store.restoredFormats).toEqual([RICH_TEXT_FORMAT]);
    expect(drafts.readDraft(room(nsA)).body).toBe("**bold** plan");
    // The server answers without the rich format.
    d.store.setFormats([]);
    expect(drafts.readDraft(room(nsA)).body).toBe("bold plan");
    // A frozen send is never rewritten: it fails, keeping its plain text.
    await d.store.flush({ ...s.deps, formats: () => [] });
    expect(s.control.requests).toBe(0);
    expect(d.store.rows("room-2")[0]).toMatchObject({ failed: true, text: "queued plan", canRetry: false });
    expect(d.store.restoreToDraft(queued.id)).toBe(true);
    expect(drafts.readDraft(room(nsA, "room-2")).body).toBe("queued plan");
  });

  it("keeps everything in memory under the memory policy and wipes what the device held", async () => {
    drafts.clearAllDrafts();
    const d = device();
    await d.store.attach(nsA);
    await typeDraft(d, "device draft");
    expect(d.raw.map.size).toBeGreaterThan(0);
    d.store.setPolicy("memory");
    await d.store.idle();
    expect(d.raw.map.size).toBe(0);
    await d.store.enqueue(room(nsA), payload("memory only"));
    await typeDraft(d, "memory draft", room(nsA, "room-2"));
    expect(d.raw.map.size).toBe(0);
    expect(d.store.items().length).toBe(1);
    // An older server (no offlineStorage) is the memory policy too.
    d.store.setPolicy(undefined);
    expect(d.store.durable).toBe(false);
  });

  it("survives a torn write with the previous record", async () => {
    const raw = fakeDeviceStore();
    const keychain = fakeKeychain();
    const vault = sealedVault(raw, keychain);
    await vault.write("scope-x", "first");
    await vault.write("scope-x", "second");
    // A crash mid-write corrupts the slot being replaced.
    raw.map.set("scope-x.a", "k1:garbage%");
    expect(await sealedVault(raw, keychain).read("scope-x")).toBe("second");
    raw.map.set("scope-x.b", "torn");
    expect(await sealedVault(raw, keychain).read("scope-x")).toBe(null);
    await vault.wipe();
    expect(raw.map.size).toBe(0);
    expect(keychain.chain.destroyed).toBe(1);
  });

  it("never reads a record whose sealed scope differs from the name", async () => {
    drafts.clearAllDrafts();
    const d = device();
    await d.store.attach(nsB);
    await typeDraft(d, "company b text", room(nsB));
    // Simulate a name collision: B's record stored under A's name.
    const [bName] = [...d.raw.map.keys()];
    const value = d.raw.map.get(bName)!;
    d.raw.map.set(offlineRecordName(nsA) + bName.slice(bName.lastIndexOf(".")), value);
    d.restart();
    await d.store.attach(nsA);
    expect(drafts.readDraft(room(nsA)).body).toBe("");
    expect(drafts.readDraft(room(nsB)).body).toBe("");
  });

  it("reads the room permissions, role, archive and member epoch the server returned", () => {
    const meta = {
      conversation: { archived: false, postingBlocked: false },
      members: [{ userId: "user-a", role: "member", epoch: 2, active: true }],
      permissions: { post: true },
    };
    expect(roomCheckFromMeta(meta, "user-a")).toEqual({ access: "ok", canPost: true, memberEpoch: 2 });
    expect(roomCheckFromMeta({ ...meta, permissions: { post: false } }, "user-a").canPost).toBe(false);
    expect(roomCheckFromMeta({ ...meta, conversation: { archived: true } }, "user-a").canPost).toBe(false);
    expect(roomCheckFromMeta(meta, "user-a", true).canPost).toBe(false);
    expect(
      roomCheckFromMeta({ ...meta, members: [{ userId: "user-a", role: "viewer", epoch: 2 }] }, "user-a").canPost,
    ).toBe(false);
    expect(roomCheckFromMeta({ conversation: {}, members: [] }, "user-a")).toEqual({ access: "ok", canPost: true });
  });

  it("runs a flush at start, for a new item and on the interval while anything waits", async () => {
    drafts.clearAllDrafts();
    const d = device();
    const s = fakeServer();
    await d.store.attach(nsA);
    const ticks: (() => void)[] = [];
    const runner = startOfflineRunner(d.store, s.deps, {
      setInterval: ((fn: () => void) => {
        ticks.push(fn);
        return 0;
      }) as unknown as typeof setInterval,
      clearInterval: (() => {}) as typeof clearInterval,
    });
    await d.store.enqueue(room(nsA), payload("auto"));
    await d.store.idle();
    await new Promise((r) => setTimeout(r, 0));
    expect(s.messages.map((m) => m.body)).toEqual(["auto"]);
    s.control.down = true;
    await d.store.enqueue(room(nsA), payload("later"));
    await new Promise((r) => setTimeout(r, 0));
    s.control.down = false;
    ticks[0]();
    await new Promise((r) => setTimeout(r, 0));
    await d.store.idle();
    await runner.kick();
    expect(s.messages.map((m) => m.body)).toEqual(["auto", "later"]);
    runner.stop();
  });

  const settle = async (until: () => boolean = () => false) => {
    for (let i = 0; i < 50 && !until(); i++) await new Promise((r) => setTimeout(r, 0));
  };

  it("never sends the next company's queue through a flush that started before a company switch", async () => {
    drafts.clearAllDrafts();
    const d = device();
    const a = fakeServer();
    const b = fakeServer();
    await d.store.attach(nsA);
    await d.store.enqueue(room(nsA), payload("for company A"));
    let releaseA!: () => void;
    a.control.gate = new Promise((r) => (releaseA = r));
    const flushA = d.store.flush(a.deps);
    await settle(() => a.control.sent.length > 0);
    expect(a.control.sent).toEqual(["for company A"]);
    // The user switches company while A's request hangs.
    d.store.reset("company_switch");
    await d.store.attach(nsB);
    await d.store.enqueue(room(nsB), payload("for company B"));
    let releaseB!: () => void;
    b.control.gate = new Promise((r) => (releaseB = r));
    // Two kicks in B (runner start and restore): the second asks for another round.
    const kicks = [d.store.flush(b.deps), d.store.flush(b.deps)];
    await settle(() => b.control.sent.length > 0);
    releaseA();
    await flushA;
    await settle();
    // Nothing of B ever went to A's paths.
    expect(a.control.sent).toEqual(["for company A"]);
    releaseB();
    await Promise.all(kicks);
    expect(b.messages.map((m) => m.body)).toEqual(["for company B"]);
    expect(d.store.notices().filter((n) => n.reason === "access_lost")).toEqual([]);
    // A late kick of the old runner, whose requests are bound to A, sends nothing in B.
    a.deps.scope = nsA;
    b.control.gate = null;
    await d.store.enqueue(room(nsB), payload("B again"));
    const late = await d.store.flush(a.deps);
    expect(late.delivered).toEqual([]);
    expect(a.control.sent).toEqual(["for company A"]);
    expect(d.store.items().map((q) => q.payload.body)).toEqual(["B again"]);
    b.deps.scope = nsB;
    await d.store.flush(b.deps);
    expect(b.messages.map((m) => m.body)).toEqual(["for company B", "B again"]);
  });

  const capabilityErrors = [
    { name: "404 (an older server)", error: { status: 404 }, memory: true },
    { name: "503", error: { status: 503 }, memory: false },
    { name: "429", error: { status: 429 }, memory: false },
    { name: "network error", error: { status: 0 }, memory: false },
  ];
  for (const { name, error, memory } of capabilityErrors)
    it(`${memory ? "turns device storage off" : "keeps restored drafts and sends"} after a capabilities ${name}`, async () => {
      drafts.clearAllDrafts();
      const d = device();
      await d.store.attach(nsA);
      await typeDraft(d, "Restored draft", room(nsA, "room-2"));
      await d.store.enqueue(room(nsA), payload("Restored send"));
      await d.store.idle();
      d.restart();
      await d.store.attach(nsA);
      expect(d.store.items().map((q) => q.payload.body)).toEqual(["Restored send"]);
      const timers: (() => void)[] = [];
      let calls = 0;
      let known: MessageCapabilities | null = null;
      const stop = watchOfflinePolicy(d.store, {
        recall: () => known,
        remember: (c) => {
          known = c;
        },
        load: async () => {
          calls++;
          if (calls === 1) throw Object.assign(new Error("capabilities failed"), error);
          return { messageFormats: [RICH_TEXT_FORMAT], offlineStorage: "device" };
        },
        setTimer: (fn) => timers.push(fn),
        clearTimer: () => {},
      });
      await settle(() => calls > 0);
      await settle();
      await d.store.idle();
      if (memory) {
        expect(d.store.policy).toBe("memory");
        expect(await d.readable()).toEqual([]);
        expect(timers).toHaveLength(0);
      } else {
        // The policy restored with the record stays; the read is tried again.
        expect(d.store.policy).toBe("device");
        const opened = (await d.readable()).join("\n");
        expect(opened).toContain("Restored send");
        expect(opened).toContain("Restored draft");
        expect(timers).toHaveLength(1);
        timers[0]();
        await settle(() => known !== null);
        await d.store.idle();
        expect(calls).toBe(2);
        expect(d.store.policy).toBe("device");
        expect(d.store.items().map((q) => q.payload.body)).toEqual(["Restored send"]);
        expect(drafts.readDraft(room(nsA, "room-2")).body).toBe("Restored draft");
      }
      stop();
    });

  it("treats only a request without an answer as offline, and forgets it when nothing waits", async () => {
    drafts.clearAllDrafts();
    const d = device();
    const s = fakeServer();
    await d.store.attach(nsA);
    // A 5xx is an answer: the item waits for a retry, the composer stays online.
    await d.store.enqueue(room(nsA), payload("server busy"));
    s.control.reject.set("server busy", { status: 503, message: "busy" });
    await d.store.flush(s.deps);
    expect(d.store.items()[0]).toMatchObject({ state: "queued", attempts: 1 });
    expect(d.store.offline).toBe(false);
    s.control.roomError = { status: 502 };
    d.clock.now += 120_000;
    await d.store.flush(s.deps);
    expect(d.store.offline).toBe(false);
    // No answer at all: offline.
    s.control.roomError = { status: 0 };
    await d.store.flush(s.deps);
    expect(d.store.offline).toBe(true);
    // The next answered request clears it (and delivers the item).
    s.control.roomError = null;
    s.control.reject.clear();
    await d.store.flush(s.deps);
    expect(d.store.offline).toBe(false);
    expect(s.messages.map((m) => m.body)).toEqual(["server busy"]);
    // Offline again with one waiting item; cancelling it leaves nothing waiting.
    s.control.down = true;
    const waiting = await d.store.enqueue(room(nsA), payload("cancel me"));
    await d.store.flush(s.deps);
    expect(d.store.offline).toBe(true);
    expect(d.store.cancel(waiting.id)).toBe(true);
    expect(d.store.offline).toBe(false);
    // What the platform reports (browser offline event) is not overridden.
    d.store.setOffline(true);
    expect(d.store.offline).toBe(true);
    d.store.setOffline(false);
    expect(d.store.offline).toBe(false);
  });

  it("warns that an earlier attempt may have been delivered whenever an attempt got no answer", async () => {
    drafts.clearAllDrafts();
    const d = device();
    const s = fakeServer();
    await d.store.attach(nsA);
    const warning = "An earlier attempt may have been delivered.";
    // Refused at its only attempt: the server answered, nothing was stored.
    await d.store.enqueue(room(nsA), payload("refused"));
    s.control.reject.set("refused", { status: 422, message: "Too long." });
    await d.store.flush(s.deps);
    expect(d.store.rows("room-1")[0].status).toBe("Not sent. Too long.");
    // An unanswered attempt, then a refusal: the first may have been stored,
    // and Edit would send the text again under a new client ID.
    await d.store.enqueue(room(nsA, "room-2"), payload("lost then refused"), { attempts: 1 });
    s.control.reject.set("lost then refused", { status: 422, message: "Too long." });
    await d.store.flush(s.deps);
    expect(d.store.rows("room-2")[0].status).toBe(`Not sent. Too long. ${warning}`);
    // Expired after an unanswered attempt.
    await d.store.enqueue(room(nsA, "room-3"), payload("expired"), { attempts: 1 });
    d.clock.now += OFFLINE_SEND_WINDOW_MS + 1;
    await d.store.flush(s.deps);
    expect(d.store.rows("room-3")[0]).toMatchObject({ failed: true });
    expect(d.store.rows("room-3")[0].status).toContain(warning);
    // The distinction survives a restart.
    await d.store.idle();
    d.restart();
    await d.store.attach(nsA);
    expect(d.store.rows("room-1")[0].status).not.toContain(warning);
    expect(d.store.rows("room-2")[0].status).toContain(warning);
  });
}
