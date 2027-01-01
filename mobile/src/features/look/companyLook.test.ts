import { afterEach, describe, expect, it, vi } from "vitest";
import { keepLook, LOOK_KEY, lookOf, ownLook, readLook } from "./companyLook";
import { openingLayout } from "../shell/opening/timeline";

const setSplashLook = vi.hoisted(() => vi.fn());
vi.mock("./splashLook", () => ({ setSplashLook }));
afterEach(() => setSplashLook.mockClear());

describe("which look a company has", () => {
  it.each([
    [{ name: "KaroTrip" }, "karotrip"],
    [{ name: "Karo Trip Pvt. Ltd." }, "karotrip"],
    [{ name: "Travel desk", slug: "karotrip" }, "karotrip"],
    [{ name: "Schach Engineers", slug: "workspace" }, "schach"],
    [{ name: "SCHACH Training Demo" }, "schach"],
    [{ name: "North Works", slug: "north" }, null],
    [{ name: "Friends of KaroTrip" }, null],
    [{}, null],
  ])("%o: %s", (company, look) => {
    expect(ownLook(company)).toBe(look);
    expect(lookOf(company)).toBe(look ?? "schach");
  });
});

describe("the look for the next start", () => {
  const phone = () => {
    const kept = new Map<string, string>();
    return { kept, get: async (key: string) => kept.get(key) ?? null, set: async (key: string, value: string) => void kept.set(key, value) };
  };

  it("keeps the company and forgets it at sign-out, in the app and on the phone", async () => {
    const values = phone();
    await keepLook("karotrip", values);
    expect(await readLook(values)).toBe("karotrip");
    await keepLook(null, values);
    expect(await readLook(values)).toBeNull();
    expect(setSplashLook.mock.calls).toEqual([["karotrip"], [null]]);
  });

  it("does not believe an unknown word, and never fails", async () => {
    const values = phone();
    values.kept.set(LOOK_KEY, "other");
    expect(await readLook(values)).toBeNull();
    const broken = { get: () => Promise.reject(new Error("locked")), set: () => Promise.reject(new Error("locked")) };
    expect(await readLook(broken)).toBeNull();
    await expect(keepLook("schach", broken)).resolves.toBeUndefined();
  });
});

describe("the places of the opening of KaroTrip", () => {
  it.each([[360, 640], [390, 844], [430, 932]])("fit on a phone of %i x %i", (width, height) => {
    const at = openingLayout({ width, height, top: 44 }, "karotrip");
    expect(at.markFirst.x * 2 + at.markFirst.width).toBeCloseTo(width);
    expect(at.mark.x).toBeGreaterThanOrEqual(0);
    expect(at.mark.x + at.mark.width).toBeLessThanOrEqual(width);
    // The picture ends exactly where Home has it, and the mark stands in the middle of the bar
    expect(at.building.y + at.building.height).toBe(height);
    expect(at.buildingHome.y + at.buildingHome.height).toBe(at.sheetTo);
    expect(at.markHome.y + at.markHome.height / 2).toBeCloseTo(44 + 26);
  });
});
