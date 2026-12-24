// U-CHAT-12: one to three emoji alone are big.
import { describe, expect, it } from "vitest";
import { isBigEmoji } from "./bigEmoji";

describe("isBigEmoji", () => {
  it.each([
    ["one", "👍"],
    ["two", "🏗️🎉"],
    ["three", "🎉🎉🎉"],
    ["spaces and lines between", " 👍 🎉\n🙏 "],
    ["three with skin colours", "👏🏽👍🏿🙏🏻"],
    ["families and jobs count as one", "👨‍👩‍👧‍👦👩🏽‍🚀🤷🏽‍♂️"],
    ["flags", "🇮🇳🇮🇳🇮🇳"],
    ["a flag of a land", "🏴󠁧󠁢󠁥󠁮󠁧󠁿"],
    ["a key", "1️⃣2️⃣"],
    ["old signs with the picture mark", "❤️✌️⚠️"],
    ["a victory hand with a skin colour", "✌🏽"],
    ["signs that are always a picture", "✅❌⭐"],
  ])("is true for %s", (_name, body) => {
    expect(isBigEmoji(body)).toBe(true);
  });

  it.each([
    ["nothing", ""],
    ["only spaces", "   "],
    ["four", "👍👍👍👍"],
    ["four with skin colours", "👏🏽👏🏽👏🏽👏🏽"],
    ["words beside it", "Great work 🙏"],
    ["a number", "123"],
    ["arrows and signs of a text", "→ ©"],
    ["one half of a flag", "🇮"],
    ["very many", "👍".repeat(5000)],
  ])("is false for %s", (_name, body) => {
    expect(isBigEmoji(body)).toBe(false);
  });
});
