import { expect, it } from "vitest";
import { areOwnChatSteps, watchChatStep } from "./ownChatSteps";

const CHAT = "/companies/c/conversations/chat:me";

it("knows the steps of this person, also when the news comes before the answer", async () => {
  let answer = () => {};
  void watchChatStep(CHAT, 4, new Promise<void>((done) => (answer = done)));
  const own = areOwnChatSteps(CHAT, 4, 5);
  answer();
  expect(await own).toBe(true);
  // Used up
  expect(await areOwnChatSteps(CHAT, 4, 5)).toBe(false);
  await watchChatStep(CHAT, 5, Promise.resolve());
  await watchChatStep(CHAT, 6, Promise.resolve());
  expect(await areOwnChatSteps(CHAT, 5, 7)).toBe(true);
});

it("explains no change of somebody else", async () => {
  await watchChatStep(CHAT, 8, Promise.resolve());
  expect(await areOwnChatSteps(CHAT, 8, 10)).toBe(false);
  expect(await areOwnChatSteps(CHAT, 7, 8)).toBe(false);
  expect(await areOwnChatSteps("other", 8, 9)).toBe(false);
  await expect(watchChatStep(CHAT, 9, Promise.reject(Error("no")))).rejects.toThrow("no");
  expect(await areOwnChatSteps(CHAT, 9, 10)).toBe(false);
  expect(await areOwnChatSteps(CHAT, 8, 8)).toBe(false);
});
