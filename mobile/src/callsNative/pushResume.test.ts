import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
let granted = true;
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async (k: string) => store.get(k) ?? null),
  setItemAsync: vi.fn(async (k: string, v: string) => void store.set(k, v)),
}));
vi.mock("expo-notifications", () => ({
  getPermissionsAsync: vi.fn(async () => ({ granted })),
  requestPermissionsAsync: vi.fn(async () => {
    throw new Error("must not prompt");
  }),
}));

import { rememberPushEnabled, shouldResumePush } from "./pushResume";

describe("push resume after sign-in (T030 sign-out clears the server token)", () => {
  beforeEach(() => {
    store.clear();
    granted = true;
  });

  it("stays opt-in: nothing is resumed for a person who never enabled pushes", async () => {
    expect(await shouldResumePush("u1", false)).toBe(false);
  });

  it("resumes for the person who enabled pushes on this phone, without prompting", async () => {
    await rememberPushEnabled("u1");
    expect(await shouldResumePush("u1", false)).toBe(true);
    expect(await shouldResumePush("u2", false)).toBe(false);
  });

  it("does not resume when the OS permission was withdrawn, in Expo Go, or without a user", async () => {
    await rememberPushEnabled("u1");
    granted = false;
    expect(await shouldResumePush("u1", false)).toBe(false);
    granted = true;
    expect(await shouldResumePush("u1", true)).toBe(false);
    expect(await shouldResumePush("", false)).toBe(false);
  });
});
