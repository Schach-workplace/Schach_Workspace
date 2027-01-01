// U-SHELL-10: the times of the animation are those of the table in opening.md.
import { describe, expect, it } from "vitest";
import {
  CURVES,
  DESIGN,
  FULL_TIMES,
  LAYERS,
  LETTERS,
  MARK,
  SAFETY_LINE,
  SHORT_TIMES,
  SHORT_TO_HOME,
  SWING,
  TO_HOME,
  ease,
  layerAt,
  markAt,
  openingLayout,
  shortMarkAt,
  type LayerId,
} from "./timeline";

const layer = (id: LayerId) => LAYERS.find((l) => l.id === id)!;
const design = openingLayout(DESIGN);

describe("the table", () => {
  it("has the same start, length, curve and distance", () => {
    const table: [LayerId, string, number, number, string, number, boolean][] = [
      ["ground", "02-ground", 250, 420, "A", 90, true],
      ["city", "01-city", 300, 520, "A", 90, true],
      ["crane", "03-crane", 420, 620, "A", 90, true],
      ["floor-1", "04-floor-1", 380, 400, "A", 78, false],
      ["floor-2", "04-floor-2", 530, 400, "A", 78, false],
      ["floor-3", "04-floor-3", 680, 400, "A", 78, false],
      ["floor-4", "04-floor-4", 830, 400, "A", 78, false],
      ["frame", "05-frame", 980, 380, "A", 100, false],
      ["panel-01", "06-panel-01", 1120, 260, "A", -22, true],
      ["panel-02", "06-panel-02", 1162, 260, "A", -22, true],
      ["panel-10", "06-panel-10", 1498, 260, "A", -22, true],
      ["platform", "08-platform", 1180, 240, "show", 0, true],
      ["orange-panel", "10-panel-on-crane", 1200, 850, "A", -62, true],
      ["people", "09-people", 1560, 300, "A", -22, true],
      ["pins", "07-pins", 1650, 220, "show", 0, true],
    ];
    for (const [id, file, start, length, curve, fromY, fades] of table)
      expect(layer(id)).toMatchObject({ file, start, length, curve, fromY, fades });
    expect(LAYERS).toHaveLength(22);
    expect(CURVES.A).toEqual([0.2, 0.8, 0.2, 1]);
    expect(CURVES.B).toEqual([0.6, 0, 0.2, 1]);
    expect(MARK).toEqual({ start: 250, length: 430, curve: "B" });
    expect(LETTERS).toEqual({ start: 520, length: 380, curve: "A", fromX: -26 });
    expect(SAFETY_LINE).toMatchObject({ start: 760, length: 360 });
  });

  it("draws from back to front", () => {
    expect(LAYERS.map((l) => l.id).filter((id) => !id.startsWith("panel-"))).toEqual([
      "city", "ground", "crane", "floor-4", "floor-3", "floor-2", "floor-1", "frame",
      "pins", "platform", "orange-panel", "people",
    ]);
    expect(LAYERS.findIndex((l) => l.id === "panel-01")).toBe(8);
  });

  it("is ready at 2100 and Home appears at 2950", () => {
    for (const l of LAYERS) expect(l.start + l.length).toBeLessThanOrEqual(FULL_TIMES.ready);
    expect(FULL_TIMES.leave + TO_HOME.home.start).toBe(FULL_TIMES.homeAppears);
    expect(FULL_TIMES.homeAppears + TO_HOME.home.length).toBe(FULL_TIMES.end);
    for (const move of [TO_HOME.building, TO_HOME.mark, TO_HOME.sheet])
      expect(move).toEqual({ start: 0, length: 500, curve: "B" });
    expect(TO_HOME.words.length).toBe(150);
    expect(SWING).toMatchObject({ start: 2100, length: 2200, degrees: 1.3 });
  });

  it("the short one is over in less than a second", () => {
    expect(SHORT_TIMES.leave + SHORT_TO_HOME.home.start).toBe(SHORT_TIMES.homeAppears);
    expect(SHORT_TIMES.homeAppears + SHORT_TO_HOME.home.length).toBe(SHORT_TIMES.end);
    expect(SHORT_TIMES.end).toBeLessThan(1000);
  });
});

describe("places", () => {
  it("are those of the design screen", () => {
    expect(design.building).toEqual({ x: -353, y: 283.5, width: 950, height: 700 });
    expect(design.buildingHome).toEqual({ x: -180, y: 92, width: 760, height: 560 });
    expect(design.logo).toEqual({ x: 60, y: 104, width: 270 });
    expect(design.safetyLine.y).toBe(198);
    expect(design.foot).toBe(806);
    expect([design.sheetFrom, design.sheetTo]).toEqual([844, 408]);
  });

  it("the mark goes from the middle into the logo and ends in the top bar", () => {
    expect(markAt(design, 0)).toEqual({ x: 151, y: 357, width: 88, height: 130 });
    expect(markAt(design, 680)).toEqual({ x: 60, y: 104, width: 52, height: 78 });
    const end = { x: 16, y: 47, width: 31, height: 46 };
    expect(markAt(design, 2950, 2450)).toEqual(end);
    expect(shortMarkAt(design, 250)).toEqual(design.markFirst);
    expect(shortMarkAt(design, 680, 250)).toEqual(end);
  });

  it("fit other phones: middle, top and bottom", () => {
    const small = openingLayout({ width: 360, height: 740, top: 24 });
    expect(small.logo).toEqual({ x: 45, y: 84, width: 270 });
    expect(small.building.x + small.building.width / 2 - 180).toBe(design.building.x + design.building.width / 2 - 195);
    expect(740 - small.foot).toBe(844 - design.foot);
    expect(small.markHome).toMatchObject({ x: 16, y: 27 });
  });

  it("with large text the building stands lower, so that the line has room; the logo stays", () => {
    const large = openingLayout({ width: 360, height: 800, top: 24, fontScale: 2 });
    const normal = openingLayout({ width: 360, height: 800, top: 24 });
    expect(large.building.y - normal.building.y).toBe(80);
    expect(large.foot - normal.foot).toBe(80);
    expect([large.logo, large.safetyLine, large.buildingHome]).toEqual([normal.logo, normal.safetyLine, normal.buildingHome]);
    // Smaller text changes nothing, and more than 200% moves it no further
    expect(openingLayout({ width: 360, height: 800, top: 24, fontScale: 0.85 })).toEqual(normal);
    expect(openingLayout({ width: 360, height: 800, top: 24, fontScale: 3 })).toEqual(large);
  });
});

describe("movement", () => {
  it("follows the curves", () => {
    for (const curve of ["A", "B", "show", "hide", "swing"] as const) {
      expect([ease(curve, -1), ease(curve, 0), ease(curve, 1), ease(curve, 2)]).toEqual([0, 0, 1, 1]);
      let last = 0;
      for (let part = 0.1; part < 1; part += 0.1) {
        expect(ease(curve, part)).toBeGreaterThan(last);
        last = ease(curve, part);
      }
    }
    expect(ease("swing", 0.5)).toBeCloseTo(0.5, 6);
    expect(ease("A", 0.3)).toBeGreaterThan(0.7);
    expect(ease("B", 0.3)).toBeLessThan(0.3);
  });

  it("starts away from its place and ends on it", () => {
    for (const l of LAYERS) {
      expect(layerAt(l, 0)).toEqual({ y: l.fromY, opacity: l.fades ? 0 : 1 });
      expect(layerAt(l, FULL_TIMES.ready)).toEqual({ y: 0, opacity: 1 });
    }
  });

  it("the orange panel is visible before it hangs in its place", () => {
    const at = layerAt(layer("orange-panel"), 1200 + 850 * 0.35);
    expect(at.opacity).toBeCloseTo(1, 6);
    expect(at.y).toBeLessThan(0);
  });
});
