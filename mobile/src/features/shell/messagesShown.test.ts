import { expect, it } from "vitest";
import { messagesShown } from "./messagesShown";

const inCompany = { companies: [{}] };
const alone = { companies: [] };

it("shows messages after the access is checked", () => {
  expect(messagesShown({ session: inCompany, foreground: true, appActive: true })).toBe(true);
  expect(messagesShown({ session: inCompany, foreground: false, appActive: true })).toBe(false);
});

it("shows messages to a person who is in no company yet, only while the app is in front", () => {
  expect(messagesShown({ session: alone, foreground: false, appActive: true })).toBe(true);
  expect(messagesShown({ session: alone, foreground: false, appActive: false })).toBe(false);
  expect(messagesShown({ session: null, foreground: false, appActive: false })).toBe(false);
});
