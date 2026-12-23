// U-UI-02: the ready code of the skill has the sizes that the owner chose.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { size } from "./theme";

const skill = path.join(__dirname, "../../../.claude/skills/workplace-mobile-ui");
const read = (file: string) => readFileSync(path.join(skill, file), "utf8").replace(/\r\n/g, "\n");
const topBar = read("assets/code/TopBar.tsx");
const tick = read("assets/code/Tick.tsx");

// The number behind the first group of the pattern
function value(source: string, pattern: RegExp): number {
  const found = pattern.exec(source);
  if (!found) throw new Error(`Not found: ${pattern}`);
  return Number(found[1]);
}

describe("sizes of the owner in the ready code of the skill", () => {
  it("draws the back area 48 wide", () => {
    expect(value(topBar, /\n {2}back: \{ width: (\d+) \}/)).toBe(48);
    expect(topBar).toMatch(/<IconButton icon=\{ArrowLeft\}[^>]* back \/>/);
    expect(topBar).toContain("[styles.icon, back && styles.back,");
  });

  it("draws the back icon 26", () => {
    expect(value(topBar, /size=\{back \? (\d+) :/)).toBe(26);
  });

  it("makes the row 52 high", () => {
    expect(value(topBar, /\n {2}names: \{[^}]*minHeight: (\d+)/)).toBe(52);
    expect(value(topBar, /\n {2}icon: \{[^}]*height: (\d+)/)).toBe(52);
  });

  it("puts no space between the status bar and the row", () => {
    expect(topBar).toMatch(/paddingTop: inset\.top[,\s}]/);
    expect(topBar).not.toMatch(/inset\.top\s*[+-]/);
  });

  it("puts 6 above and 6 below the words of a tick row", () => {
    expect(value(tick, /\n {2}row: \{[^}]*paddingVertical: (\d+)/)).toBe(6);
  });

  it("has the same values in the theme of the app", () => {
    expect([size.topBarBack, size.topBarBackIcon, size.topBar, size.tickRowSpace]).toEqual([48, 26, 52, 6]);
  });

  it("says the same in the reference pages and in SKILL.md", () => {
    const components = read("references/components.md");
    expect(components).toContain("area 48 x 52, icon 26");
    expect(components).toContain("no extra space above it");
    expect(components).toContain("6 above and 6 below");
    const foundations = read("references/foundations.md");
    expect(foundations).toContain("row 52 high, back area 48 wide, 0 between the status bar and the row");
    expect(foundations).toContain("26 for the back arrow");
    expect(foundations).toContain("Tick row: 6 above and 6 below");
    expect(read("SKILL.md")).toContain("The screen files win over the ready code.");
  });
});
