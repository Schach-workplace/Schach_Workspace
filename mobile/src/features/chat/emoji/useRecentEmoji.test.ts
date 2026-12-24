import { expect, it, vi } from "vitest";
import { EMOJI_KEY, EmojiMemory, RECENT_LIMIT, type EmojiStorage } from "./useRecentEmoji";

vi.mock("../../../ui/icons", () => ({ icons: new Proxy({}, { get: (_target, name) => String(name) }) }));

function storage(first: string | null = null) {
  const box = { value: first };
  const phone: EmojiStorage = {
    get: async () => box.value,
    set: async (key, value) => {
      expect(key).toBe(EMOJI_KEY);
      box.value = value;
    },
  };
  return { box, phone };
}
const MEDIUM = "\u{1F3FD}";

it("keeps the last ones first, each once, and the skin colour", async () => {
  const { box, phone } = storage();
  const memory = new EmojiMemory(phone);
  for (const emoji of ["👍", "🏗️", "👍"]) await memory.remember(emoji);
  await memory.chooseSkin(MEDIUM);
  expect(memory.read()).toEqual({ ready: true, recent: ["👍", "🏗️"], skin: MEDIUM });

  const nextStart = new EmojiMemory(storage(box.value).phone);
  await nextStart.load();
  expect(nextStart.read()).toEqual({ ready: true, recent: ["👍", "🏗️"], skin: MEDIUM });
});

it("never holds more than one line", async () => {
  const memory = new EmojiMemory(storage().phone);
  for (let i = 0; i < RECENT_LIMIT + 3; i++) await memory.remember(`e${i}`);
  expect(memory.read().recent).toHaveLength(RECENT_LIMIT);
  expect(memory.read().recent[0]).toBe(`e${RECENT_LIMIT + 2}`);
});

it("puts what was used before the phone answered in front of the kept ones", async () => {
  const memory = new EmojiMemory(storage(JSON.stringify({ recent: ["🔧", "👍"], skin: MEDIUM })).phone);
  await memory.remember("👍");
  expect(memory.read()).toMatchObject({ recent: ["👍", "🔧"], skin: MEDIUM });
});

it("forgets everything for the next person", async () => {
  const { box, phone } = storage(JSON.stringify({ recent: ["🔧"], skin: MEDIUM }));
  const memory = new EmojiMemory(phone);
  await memory.forget();
  expect(memory.read()).toMatchObject({ recent: [], skin: "" });
  expect(JSON.parse(box.value!)).toEqual({ recent: [], skin: "" });
});

it("works without the storage and with damaged values", async () => {
  const broken = new EmojiMemory({
    get: () => Promise.reject(new Error("no storage")),
    set: () => Promise.reject(new Error("no storage")),
  });
  await broken.remember("👍");
  expect(broken.read()).toMatchObject({ ready: true, recent: ["👍"] });
  const damaged = new EmojiMemory(storage('{"recent":[1,"👍"],"skin":"x"}').phone);
  await damaged.load();
  expect(damaged.read()).toMatchObject({ recent: ["👍"], skin: "" });
});
