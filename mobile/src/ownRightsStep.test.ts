import { afterEach, beforeEach, expect, it, vi } from "vitest";

let own: typeof import("./ownRightsStep");
beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(1_000);
  own = await import("./ownRightsStep");
});
afterEach(() => vi.useRealTimers());
const ME = "c1:me";
const saved = (path = "/knowledge", from: number | undefined = 5) => own.watchOwnStep(ME, path, from, Promise.resolve("ok"));

it("knows the step of a saved, changed or checked guide, once", async () => {
  for (const path of ["/knowledge", "/knowledge/k1", "/knowledge/k1/review"]) {
    expect(await saved(path)).toBe("ok");
    expect(await own.isOwnStep(ME, 5, 6, 2_000)).toBe(true);
    expect(await own.isOwnStep(ME, 5, 6, 2_000)).toBe(false);
    expect(await own.isOwnStep(ME, 6, 7, 2_000)).toBe(false);
  }
});

it("waits for the answer when the news comes first", async () => {
  let answer = (_: string) => {};
  void own.watchOwnStep(ME, "/knowledge", 5, new Promise<string>((done) => (answer = done)));
  const mine = own.isOwnStep(ME, 5, 6, 1_000);
  answer("ok");
  expect(await mine).toBe(true);
});

it("explains nothing else: two steps, another person, another start, a refused save", async () => {
  await saved();
  expect(await own.isOwnStep(ME, 5, 7, 2_000)).toBe(false);
  await saved();
  expect(await own.isOwnStep("c1:other", 5, 6, 2_000)).toBe(false);
  await saved();
  expect(await own.isOwnStep(ME, 4, 5, 2_000)).toBe(false);
  await expect(own.watchOwnStep(ME, "/knowledge", 5, Promise.reject(Error("no")))).rejects.toThrow("no");
  expect(await own.isOwnStep(ME, 5, 6, 2_000)).toBe(false);
});

it("does not count what may leave the number as it is", async () => {
  for (const path of ["/projects", "/projects/p1", "/knowledge/answers", "/tasks"]) {
    await saved(path);
    expect(await own.isOwnStep(ME, 5, 6, 2_000)).toBe(false);
  }
  await own.watchOwnStep(ME, "/knowledge", undefined, Promise.resolve());
  expect(await own.isOwnStep(ME, undefined, 6, 2_000)).toBe(false);
});

it("forgets a save that the server had counted before, but not one that was read too early", async () => {
  await saved();
  expect(await own.isOwnStep(ME, 5, 5, 900)).toBe(false);
  expect(await own.isOwnStep(ME, 5, 6, 2_000)).toBe(true);
  await saved();
  expect(await own.isOwnStep(ME, 5, 5, 2_000)).toBe(false);
  expect(await own.isOwnStep(ME, 5, 6, 3_000)).toBe(false);
});
