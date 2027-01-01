// U-SHELL-06: saved data is locked, limited and cleared.
import { beforeEach, describe, expect, it } from "vitest";
import { sealedVault, type OfflineCipher, type RawOfflineStore } from "../../../../shared/communication/offlineVault";
import { SAVED_CHATS, SAVED_DATA_DAYS_MS, SavedData, onlyAllowed } from "./savedData";

const scope = { serverOrigin: "https://test", companyId: "a", userId: "u" };
const DAY = 24 * 60 * 60 * 1000;

let files: Map<string, string>;
let key: string | null;
let keys: number;
let clock: number;
let wipeFails: boolean;
let store: SavedData;

const raw: RawOfflineStore = {
  get: async (name) => files.get(name) ?? null,
  set: async (name, value) => void files.set(name, value),
  delete: async (name) => void files.delete(name),
  clear: async () => files.clear(),
};
/** Stands for AES: unreadable text that opens only with the same key. */
const cipher: OfflineCipher = {
  seal: async (plain) => {
    key ??= "key" + ++keys;
    return key + ":" + Buffer.from(plain).toString("base64");
  },
  open: async (sealed) => {
    const [name, body] = sealed.split(":");
    if (!key || name !== key) throw new Error("wrong key");
    return Buffer.from(body, "base64").toString();
  },
  destroy: async () => {
    if (wipeFails) throw new Error("locked");
    key = null;
  },
};
/** The app after a restart: same phone, new process. */
const start = () => new SavedData({ vault: sealedVault(raw, cipher), now: () => clock });
const task = (id: string) => ({ id, title: "Task " + id, status: "in_progress" });

beforeEach(async () => {
  files = new Map();
  key = null;
  keys = 0;
  clock = 1_800_000_000_000;
  wipeFails = false;
  store = start();
  await store.attach(scope);
  await store.setPolicy("device");
});

describe("reading without internet", () => {
  it("gives the last data with its time after a restart", async () => {
    expect(await store.save("tasks", { rows: [task("1")] })).toBe(true);
    const savedAt = clock;
    clock += DAY;
    const next = start();
    await next.attach(scope);
    expect(await next.read("tasks")).toEqual({ data: { rows: [task("1")] }, savedAt, cut: false });
    expect(await next.read("calendar")).toBeNull();
  });

  it("writes nothing that can be read", async () => {
    await store.save("tasks", { rows: [{ ...task("1"), title: "Podium drawings" }] });
    expect(files.size).toBeGreaterThan(0);
    for (const [name, value] of files) expect(name + value).not.toMatch(/Podium|Task|tasks|https/);
  });

  it("keeps one version of a page", async () => {
    await store.save("tasks", { rows: [task("1")] });
    const count = files.size;
    clock += 1000;
    await store.save("tasks", { rows: [task("2")] });
    // Only the list of pages has its two slots.
    expect(files.size).toBeLessThanOrEqual(count + 1);
    expect((await store.read("tasks"))?.data.rows[0].id).toBe("2");
  });
});

describe("only allowed fields", () => {
  const money = /amount|budget|salary|receipt|currency|expense|file|attachment|email|90000/i;

  it("strips money, files and unknown fields", () => {
    const rows = [{
      ...task("1"), tags: ["Site"], checklist: [{ id: "c", text: "Check", done: true, amountMinor: 90000 }],
      attachments: [{ id: "f", fileName: "a.pdf" }], amountMinor: 90000, budget: { amountMinor: 90000 }, newField: "x",
    }];
    expect(onlyAllowed("tasks", { rows })?.data.rows).toEqual([
      { ...task("1"), tags: ["Site"], checklist: [{ id: "c", text: "Check", done: true }] },
    ]);
    const work = {
      company: { id: "a", name: "Schach", slug: "schach", timezone: "Asia/Kolkata", currency: "INR" },
      me: { id: "u", name: "Rohan", role: "founder", email: "r@test", salaryMinor: 90000 },
      people: [{ id: "p", name: "Dev", email: "d@test", salary: 90000 }],
      budgets: [{ id: "b", amountMinor: 90000 }], expenses: [{ id: "e", amountMinor: 90000 }],
    };
    const home = onlyAllowed("home", work);
    expect(home?.data.people).toEqual([{ id: "p", name: "Dev" }]);
    expect(JSON.stringify(home)).not.toMatch(money);
  });

  it("leaves expenses out of the inbox", () => {
    const item = (sourceKind: string) => ({ id: sourceKind, sourceKind, sourceId: "s", title: "T", summary: "INR 900" });
    const kinds = ["task", "expense", "finance_extraction", "finance_duplicate", "finance_reconciliation", "report_export", "goal", "new_kind"];
    const updates = [
      { id: "1", taskId: "t", title: "Task approved" },
      { id: "2", taskId: "t", expenseId: "e", title: "Expense approved" },
      { id: "3", taskId: "", expenseId: "e", title: "Expense paid" },
    ];
    // One broken row does not switch the rule off.
    const broken = null as unknown as ReturnType<typeof item>;
    const kept = onlyAllowed("inbox", { rows: [broken, ...kinds.map(item)], updates })?.data;
    expect(kept?.rows.map((row) => row.id)).toEqual(["task", "goal"]);
    expect(kept?.updates?.map((row) => row.id)).toEqual(["1"]);
    // The copy says that something is missing, so nobody reads "Nothing waits for you."
    expect(onlyAllowed("inbox", { rows: kinds.map(item) })?.cut).toBe(true);
    expect(onlyAllowed("inbox", { rows: [item("task")] })?.cut).toBe(false);
    expect(JSON.stringify(kept)).not.toContain("INR");
  });

  it("keeps assignment display fields in saved tasks without storing raw actor data", () => {
    const assignment = { kind: "person", byName: "Aditi Rao", at: "2026-12-24T09:30:00Z" } as const;
    const rows = [{ ...task("1"), assignment: { ...assignment, actorId: "hidden" } }, task("2")];
    expect(onlyAllowed("tasks", { rows })?.data.rows).toEqual([
      { ...task("1"), assignment },
      task("2"),
    ]);
  });

  it("says that a message had files, without keeping them or a removed text", () => {
    const message = { body: "Here", senderId: "u", createdAt: "2026-12-23" };
    const rows = [
      { ...message, id: "1", sequence: 1, mediaIds: ["f"], images: [{ id: "f" }] },
      { ...message, id: "2", sequence: 2, removed: true, mediaIds: [] },
    ];
    expect(onlyAllowed("chat", { rows })?.data.rows).toEqual([
      { ...message, id: "1", sequence: 1, filesLeftOut: true },
      { ...message, id: "2", sequence: 2, removed: true, body: "" },
    ]);
  });
});

describe("limits", () => {
  it("shows nothing older than 7 days and deletes it", async () => {
    await store.save("tasks", { rows: [task("1")] });
    clock += SAVED_DATA_DAYS_MS - 1;
    expect(await store.read("tasks")).not.toBeNull();
    clock += 1;
    expect(await store.read("tasks")).toBeNull();
    const next = start();
    await next.attach(scope);
    expect(files.size).toBe(0);
  });

  it("deletes only the old pages at the start", async () => {
    await store.save("tasks", { rows: [task("1")] });
    clock += 5 * DAY;
    await store.save("chats", { rows: [] });
    clock += 3 * DAY;
    const next = start();
    await next.attach(scope);
    expect(await next.read("tasks")).toBeNull();
    expect(await next.read("chats")).not.toBeNull();
  });

  it("does not keep data longer when the clock is set back", async () => {
    await store.save("tasks", { rows: [task("1")] });
    clock -= DAY;
    expect(await store.read("tasks")).toBeNull();
  });

  it("cuts a page that is too big and says so", () => {
    const many = onlyAllowed("tasks", { rows: Array.from({ length: 1200 }, (_, i) => task(String(i))) });
    expect([many?.data.rows.length, many?.data.rows[0].id, many?.cut]).toEqual([1000, "0", true]);
    const long = Array.from({ length: 60 }, (_, i) => ({
      id: String(i), body: "x".repeat(9000), senderId: "u", sequence: i, createdAt: "",
    }));
    const chat = onlyAllowed("chat", { rows: long });
    expect(chat?.data.rows.at(-1)?.id).toBe("59");
    expect(JSON.stringify(chat?.data).length).toBeLessThanOrEqual(100_000);
  });

  it("keeps the last opened chats", async () => {
    for (let i = 0; i <= SAVED_CHATS; i++) {
      clock += 1000;
      await store.save("chat", { rows: [] }, "c" + i);
    }
    expect(await store.read("chat", "c0")).toBeNull();
    expect(await store.read("chat", "c1")).not.toBeNull();
    expect(await store.save("chat", { rows: [] })).toBe(false);
  });
});

describe("clearing", () => {
  it("leaves nothing after sign-out, company switch or lost access", async () => {
    await store.save("tasks", { rows: [task("1")] });
    await store.reset();
    expect([files.size, key]).toEqual([0, null]);
    expect(await store.read("tasks")).toBeNull();
    expect(await store.save("tasks", { rows: [task("1")] })).toBe(false);
  });

  it("does not write the late answer of the old company", async () => {
    const late = store.save("tasks", { rows: [task("1")] });
    const reset = store.reset();
    expect(await late).toBe(false);
    await reset;
    expect(files.size).toBe(0);
  });

  it("does not show a page that was being read during sign-out", async () => {
    await store.save("tasks", { rows: [task("1")] });
    const page = store.read("tasks");
    void store.reset();
    expect(await page).toBeNull();
  });

  it("never shows the data of another person or company", async () => {
    await store.save("tasks", { rows: [task("1")] });
    const next = start();
    await next.attach({ ...scope, userId: "other" });
    expect(await next.read("tasks")).toBeNull();
    expect(files.size).toBe(0);
  });

  it("deletes one chat the person may not open any more", async () => {
    await store.save("chat", { rows: [] }, "c1");
    await store.save("chat", { rows: [] }, "c2");
    await store.remove("chat", "c1");
    expect(await store.read("chat", "c1")).toBeNull();
    expect(await store.read("chat", "c2")).not.toBeNull();
  });

  it("forgets the chats that the server does not list any more", async () => {
    const rows = [{ id: "m", body: "Words", senderId: "a", sequence: 1, createdAt: "2026-12-25T10:00:00Z" }];
    await store.save("chat", { rows }, "stays");
    await store.save("chat", { rows }, "left");
    await store.save("tasks", { rows: [task("1")] });
    await store.keepOnlyChats(["stays", "never opened"]);
    const again = start();
    await again.attach(scope);
    expect((await again.read("chat", "stays"))?.data.rows[0].body).toBe("Words");
    expect(await again.read("chat", "left")).toBeNull();
    expect((await again.read("tasks"))?.data.rows).toHaveLength(1);
  });
  it("says for whom it is open", async () => {
    expect(store.isFor(scope.companyId, scope.userId)).toBe(true);
    expect(store.isFor("another", scope.userId)).toBe(false);
    expect(store.isFor(scope.companyId, "another")).toBe(false);
    await store.reset();
    expect(store.isFor(scope.companyId, scope.userId)).toBe(false);
  });
  it("tries again when the phone could not delete", async () => {
    await store.save("tasks", { rows: [task("1")] });
    wipeFails = true;
    await store.reset();
    wipeFails = false;
    await store.attach(scope);
    expect(await store.read("tasks")).toBeNull();
    expect(key).toBeNull();
  });

  // A refused session at the start of the app, or an early sign-out
  it("deletes also when nothing has opened the store in this run of the app", async () => {
    await store.save("tasks", { rows: [task("1")] });
    const next = new SavedData({ open: async () => sealedVault(raw, cipher), now: () => clock });
    await next.reset();
    expect([files.size, key]).toEqual([0, null]);
    await next.attach(scope);
    expect(await next.read("tasks")).toBeNull();
  });

  it("remembers a delete that was not possible yet and does it before anything is read", async () => {
    await store.save("tasks", { rows: [task("1")] });
    const next = new SavedData({ now: () => clock });
    await next.reset();
    expect(files.size).toBeGreaterThan(0);
    next.configure(sealedVault(raw, cipher));
    void next.attach(scope);
    expect(await next.read("tasks")).toBeNull();
    expect([files.size, key]).toEqual([0, null]);
  });

  it("never opens what an ended session left, also for the same person", async () => {
    const first = start();
    await first.attach({ ...scope, session: "first token" });
    await first.setPolicy("device");
    await first.save("tasks", { rows: [task("1")] });
    // The app was closed before it could delete.
    const next = start();
    await next.attach({ ...scope, session: "second token" });
    expect(await next.read("tasks")).toBeNull();
    expect(files.size).toBe(0);
  });
});

describe("a start without internet", () => {
  const { serverOrigin } = scope;
  const begin = async () => {
    await store.attach({ ...scope, session: "secret-token" });
    await store.save("tasks", { rows: [task("1")] });
    return start();
  };

  it("knows who was here last, for the same server and session", async () => {
    const next = await begin();
    expect(await next.attachLast(serverOrigin, "secret-token")).toEqual(scope);
    // Asked again, for example after a short look at another app
    expect(await next.attachLast(serverOrigin, "secret-token")).toEqual(scope);
    expect((await next.read("tasks"))?.data.rows[0].id).toBe("1");
    const opened = [...files.values()].map((value) => Buffer.from(value.split(":")[1], "base64").toString()).join();
    expect(opened).toContain("Task 1");
    expect(opened).not.toContain("secret-token");
  });

  it("opens nothing for another session or server, or without a session", async () => {
    const next = await begin();
    expect(await next.attachLast(serverOrigin, "other token")).toBeNull();
    expect(await next.attachLast("https://other", "secret-token")).toBeNull();
    expect(await next.attachLast(serverOrigin, "")).toBeNull();
    expect(await next.read("tasks")).toBeNull();
  });

  it("shows nothing after 7 days, and nothing when the session ends meanwhile", async () => {
    const late = await begin();
    const opening = late.attachLast(serverOrigin, "secret-token");
    const ended = late.reset();
    expect(await opening).toBeNull();
    await ended;
    expect(files.size).toBe(0);

    const old = await begin();
    clock += SAVED_DATA_DAYS_MS;
    await old.attachLast(serverOrigin, "secret-token");
    expect(await old.read("tasks")).toBeNull();
    expect(files.size).toBe(0);
  });
});

describe("rule of the server", () => {
  it("writes nothing with memory, without an answer, or without a locked store", async () => {
    for (const policy of ["memory", undefined] as const) {
      await store.save("tasks", { rows: [task("1")] });
      await store.setPolicy(policy);
      expect(files.size).toBe(0);
      expect(await store.save("tasks", { rows: [task("1")] })).toBe(false);
      expect(await store.read("tasks")).toBeNull();
      await store.setPolicy("device");
    }
    const unknown = start();
    await unknown.attach(scope);
    expect(await unknown.save("tasks", { rows: [task("1")] })).toBe(false);
    const none = new SavedData({ now: () => clock });
    await none.attach(scope);
    await none.setPolicy("device");
    expect(await none.save("tasks", { rows: [task("1")] })).toBe(false);
  });
});

describe("broken files", () => {
  it("deletes a broken page and goes on", async () => {
    await store.save("tasks", { rows: [task("1")] });
    await store.save("chats", { rows: [] });
    // Everything except the list of pages.
    for (const name of files.keys()) if (!name.startsWith("index")) files.set(name, "broken");
    expect(await store.read("tasks")).toBeNull();
    expect(await store.save("tasks", { rows: [task("2")] })).toBe(true);
    expect((await store.read("tasks"))?.data.rows[0].id).toBe("2");
  });

  it("deletes everything when the list of pages is broken", async () => {
    await store.save("tasks", { rows: [task("1")] });
    for (const name of files.keys()) files.set(name, "broken");
    const next = start();
    await next.attach(scope);
    expect(files.size).toBe(0);
    expect(await next.read("tasks")).toBeNull();
  });

  it("never throws when the phone cannot write", async () => {
    const full = new SavedData({
      vault: sealedVault({ ...raw, set: async () => { throw new Error("disk full"); } }, cipher),
      now: () => clock,
    });
    await full.attach(scope);
    await full.setPolicy("device");
    expect(await full.save("tasks", { rows: [task("1")] })).toBe(false);
    expect(await full.read("tasks")).toBeNull();
  });
});
