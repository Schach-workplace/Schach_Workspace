// U-CHAT-13: the emoji of the drawer and their simple English names.
import { expect, it, vi } from "vitest";
import { isReactionEmoji } from "../../../../../shared/communication/reactions";
import { EMOJI_GROUPS, SKIN_TONES, emojiName, findEmoji, hasSkin, withSkin } from "./emojiData";

vi.mock("../../../ui/icons", () => ({ icons: new Proxy({}, { get: (_target, name) => String(name) }) }));

const all = EMOJI_GROUPS.flatMap((group) => group.emoji);
const found = (query: string) => findEmoji(query).map(({ emoji }) => emoji);

it("gives every emoji a name and a group", () => {
  expect(EMOJI_GROUPS.map(({ title }) => title)).toEqual([
    "Site work", "Smileys", "Hands and people", "Nature", "Food", "Travel and activities", "Objects", "Symbols",
  ]);
  expect(all.length).toBeGreaterThan(350);
  for (const { emoji, name } of all) {
    expect(emoji, name).not.toMatch(/[a-z ]/i);
    expect(name, emoji).toMatch(/^[a-z]/i);
    // What the drawer shows can also be a reaction
    expect(isReactionEmoji(emoji), `${emoji} ${name}`).toBe(true);
  }
  for (const group of EMOJI_GROUPS) {
    const signs = group.emoji.map(({ emoji }) => emoji);
    expect(new Set(signs).size, group.title).toBe(signs.length);
  }
});

it("finds by simple words", () => {
  expect(found("crane")).toEqual(["🏗️"]);
  expect(found(" Safety ")).toEqual(["🦺", "⛑️"]);
  expect(found("site work")).toEqual(["👷"]);
  expect(found("xyz")).toEqual([]);
  expect(found("  ")).toEqual([]);
  // Two groups have it, the result shows it once
  expect(found("water").filter((emoji) => emoji === "💧")).toHaveLength(1);
});

it("adds a skin colour only where phones draw one, and still has a name for it", () => {
  const medium = SKIN_TONES[3].tone;
  expect(withSkin("👍", medium)).toBe("👍🏽");
  expect(withSkin("✌️", medium)).toBe("✌🏽");
  expect(withSkin("🏗️", medium)).toBe("🏗️");
  expect(withSkin("👍", "")).toBe("👍");
  expect(emojiName("👍")).toBe("thumbs up");
  expect(emojiName("👍🏽")).toBe("thumbs up, medium");
  expect(emojiName("✌🏽")).toBe("victory, medium");
  for (const { emoji } of all.filter((one) => hasSkin(one.emoji)))
    for (const { tone } of SKIN_TONES) expect(isReactionEmoji(withSkin(emoji, tone)), emoji).toBe(true);
});
