// U-END-01: the old look does not come back. One set of parts (src/ui), one theme (src/ui/theme.ts), no second UI library.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const mobile = join(import.meta.dirname, "..", "..");
const read = (file: string) => readFileSync(join(mobile, file), "utf8");

it("has no second UI library in the packages, the bundler and the pages", () => {
  const { dependencies, devDependencies } = JSON.parse(read("package.json")) as Record<string, Record<string, string>>;
  const other = /gluestack|uniwind|nativewind|tailwind/;
  expect(Object.keys({ ...dependencies, ...devDependencies }).filter((name) => other.test(name))).toEqual([]);
  expect(read("metro.config.js")).not.toMatch(other);
  expect(existsSync(join(mobile, "global.css"))).toBe(false);
});

it("has parts only in src/ui and src/features: the files directly in src draw nothing", () => {
  const drawing = readdirSync(join(mobile, "src")).filter((name) => name.endsWith(".tsx") && !name.includes(".test."));
  // Both belong to the engine of a call and have no look of their own
  expect(drawing.sort()).toEqual(["CallMedia.tsx", "CallRuntime.tsx"]);
});
