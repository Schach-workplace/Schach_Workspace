// U-AI-02: the last ten records, only kind and ID, gone after sign-out, company switch and lost access.
import { describe, expect, it, vi } from "vitest";
import {
  OPENED_KEY,
  OPENED_LIMIT,
  OpenedRecently,
  openedFromAddress,
  type OpenedRecord,
  type OpenedStorage,
} from "./openedRecently";

const SCOPE = JSON.stringify(["https://one.test", "c_1", "u_1"]);
const OTHER = JSON.stringify(["https://one.test", "c_2", "u_1"]);
const task = (id: string): OpenedRecord => ({ kind: "task", id });

function phone() {
  const values = new Map<string, string>();
  const storage: OpenedStorage = {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => void values.set(key, value),
    remove: async (key) => void values.delete(key),
  };
  return { values, storage };
}
const ids = (list: OpenedRecently) => list.read().records.map(({ id }) => id);

describe("the list", () => {
  it("keeps the last ten, the newest first, each one once", async () => {
    const list = new OpenedRecently(phone().storage);
    for (let i = 1; i <= 12; i++) await list.remember(SCOPE, task("t_" + i));
    await list.remember(SCOPE, task("t_5"));
    expect(ids(list)).toEqual(["t_5", "t_12", "t_11", "t_10", "t_9", "t_8", "t_7", "t_6", "t_4", "t_3"]);
    expect(ids(list)).toHaveLength(OPENED_LIMIT);
  });

  it("does not mix a task and a chat with the same ID", async () => {
    const list = new OpenedRecently(phone().storage);
    await list.remember(SCOPE, task("x"));
    await list.remember(SCOPE, { kind: "chat", id: "x" });
    expect(list.read().records).toEqual([{ kind: "chat", id: "x" }, { kind: "task", id: "x" }]);
  });

  it("writes only the kind and the ID", async () => {
    const { values, storage } = phone();
    const row = { ...task("t_1"), title: "Zirconledger review" };
    await new OpenedRecently(storage).remember(SCOPE, row);
    expect(JSON.parse(values.get(OPENED_KEY)!)).toEqual({ scope: SCOPE, records: [task("t_1")] });
  });

  it("is there again after the app was closed, together with what was opened meanwhile", async () => {
    const { storage } = phone();
    const before = new OpenedRecently(storage);
    await before.remember(SCOPE, task("t_1"));
    await before.remember(SCOPE, { kind: "meeting", id: "m_1" });
    const after = new OpenedRecently(storage);
    await after.remember(SCOPE, task("t_2"));
    expect(ids(after)).toEqual(["t_2", "m_1", "t_1"]);
  });

  it("leaves out a record that is gone", async () => {
    const { storage } = phone();
    const list = new OpenedRecently(storage);
    await list.remember(SCOPE, task("t_1"));
    await list.remember(SCOPE, task("t_2"));
    await list.drop(SCOPE, task("t_1"));
    expect(ids(list)).toEqual(["t_2"]);
    const again = new OpenedRecently(storage);
    await again.attach(SCOPE);
    expect(ids(again)).toEqual(["t_2"]);
  });

  it("tells the page about every change", async () => {
    const list = new OpenedRecently(phone().storage);
    const listener = vi.fn();
    const stop = list.subscribe(listener);
    await list.remember(SCOPE, task("t_1"));
    expect(listener).toHaveBeenCalled();
    listener.mockClear();
    stop();
    await list.remember(SCOPE, task("t_2"));
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("another person or company", () => {
  it("is empty after the clearing, at once and after a new start", async () => {
    const { values, storage } = phone();
    const list = new OpenedRecently(storage);
    await list.remember(SCOPE, task("t_1"));
    const cleared = list.clear();
    expect(ids(list)).toEqual([]);
    await cleared;
    expect(values.size).toBe(0);
    await list.attach(SCOPE);
    expect(ids(list)).toEqual([]);
  });

  it("never shows the list of another company", async () => {
    const { storage } = phone();
    await new OpenedRecently(storage).remember(SCOPE, task("t_1"));
    const list = new OpenedRecently(storage);
    await list.attach(OTHER);
    expect(list.read()).toEqual({ scope: OTHER, records: [] });
  });

  it("drops a late answer of the phone after the clearing", async () => {
    const { storage } = phone();
    await new OpenedRecently(storage).remember(SCOPE, task("t_1"));
    let answer!: () => void;
    const list = new OpenedRecently({
      ...storage,
      get: (key) => new Promise((resolve) => { answer = () => void storage.get(key).then(resolve); }),
    });
    const loading = list.attach(SCOPE);
    await vi.waitFor(() => expect(answer).toBeTypeOf("function"));
    const cleared = list.clear();
    answer();
    await Promise.all([loading, cleared]);
    expect(ids(list)).toEqual([]);
  });

  it("does not bring back what the phone could not delete", async () => {
    const { storage } = phone();
    let broken = true;
    const list = new OpenedRecently({
      ...storage,
      remove: async (key) => {
        if (broken) throw new Error("locked");
        await storage.remove(key);
      },
    });
    await list.remember(SCOPE, task("t_1"));
    await list.clear();
    broken = false;
    await list.attach(SCOPE);
    expect(ids(list)).toEqual([]);
  });
});

describe("a broken phone storage", () => {
  it.each(["{", "[]", "null", '{"scope":' + JSON.stringify(SCOPE) + ',"records":[{"kind":"secret","id":"x"},7,null]}'])(
    "ignores %s", async (raw) => {
      const { values, storage } = phone();
      values.set(OPENED_KEY, raw);
      const list = new OpenedRecently(storage);
      await list.attach(SCOPE);
      expect(ids(list)).toEqual([]);
    });

  it("still has the list until the app closes", async () => {
    const fail = async () => { throw new Error("no storage"); };
    const list = new OpenedRecently({ get: fail, set: fail, remove: fail });
    await list.remember(SCOPE, task("t_1"));
    expect(ids(list)).toEqual(["t_1"]);
    await list.clear();
    expect(ids(list)).toEqual([]);
  });
});

describe("addresses", () => {
  it.each([
    ["/task/t_1", "task", "t_1"],
    ["/project/p_1", "project", "p_1"],
    ["/people/u_1", "person", "u_1"],
    ["/chat/r_1", "chat", "r_1"],
    ["/meeting/m_1", "meeting", "m_1"],
    ["/task/a%20b", "task", "a b"],
  ])("knows the record of %s", (address, kind, id) => {
    expect(openedFromAddress(address)).toEqual({ kind, id });
  });

  it.each(["/", "/work", "/task/new", "/people/departments", "/meeting/recap", "/expense/e_1", "/chat/%E0%A4%A"])(
    "takes nothing from %s", (address) => {
      expect(openedFromAddress(address)).toBeNull();
    });
});
