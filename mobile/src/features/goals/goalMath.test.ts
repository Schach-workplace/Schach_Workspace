// U-KPI-02: the percent of the way follows the rule of the server, and the words fit the numbers.
import { describe, expect, it } from "vitest";
import { gapText, hasResult, lowerIsBetter, numberText, percentOfWay, percentText, valueText, waySentence } from "./goalMath";

const rework = { baseline: 8, target: 3, current: 4.8, unit: "%" };
const drawings = { baseline: 70, target: 95, current: 84, unit: "%" };
const partners = { baseline: 0, target: 12, current: 7, unit: "partners" };

describe("percentOfWay", () => {
  it.each([
    [rework, 64],
    [drawings, 56],
    [partners, 58.333],
    [{ baseline: 8, target: 3, current: 8 }, 0],
    [{ baseline: 8, target: 3, current: 9 }, 0],
    [{ baseline: 8, target: 3, current: 1 }, 100],
    [{ baseline: 70, target: 95, current: 60 }, 0],
    [{ baseline: 70, target: 95, current: 99 }, 100],
    [{ baseline: -10, target: 10, current: 0 }, 50],
  ])("%o is %d", (goal, percent) => {
    expect(percentOfWay(goal)).toBeCloseTo(percent, 2);
  });

  it("gives nothing when it cannot be calculated", () => {
    expect(percentOfWay({ baseline: 5, target: 5, current: 5 })).toBeNull();
    expect(percentOfWay({ baseline: NaN, target: 5, current: 5 })).toBeNull();
    expect(percentOfWay({ baseline: 1, target: Infinity, current: 5 })).toBeNull();
  });

  it("does not say 100% before the target is reached", () => {
    expect(percentText(99.7)).toBe("99%");
    expect(percentText(100)).toBe("100%");
    expect(percentText(63.99999)).toBe("64%");
  });
});

describe("the words", () => {
  it("lower is better", () => {
    expect(lowerIsBetter(rework)).toBe(true);
    expect(gapText(rework)).toBe("1.8 points above target");
    expect(waySentence(rework)).toBe("It fell 3.2 points. It must fall 1.8 more.");
    expect(waySentence({ ...rework, current: 9 })).toBe("It rose 1 point. It must fall 6 more.");
    expect(waySentence({ ...rework, current: 8 })).toBe("It has not changed yet. It must fall 5 more.");
    expect(waySentence({ ...rework, current: 2.5 })).toBe("It fell 5.5 points. The target is reached.");
  });

  it("higher is better", () => {
    expect(lowerIsBetter(drawings)).toBe(false);
    expect(gapText(drawings)).toBe("11 points below target");
    expect(gapText(partners)).toBe("5 partners below target");
    expect(waySentence(partners)).toBe("It rose 7 partners. It must rise 5 more.");
    expect(gapText({ ...partners, current: 13 })).toBe("Target reached");
  });

  it("writes numbers without the errors of decimals", () => {
    expect(numberText(0.1 + 0.2)).toBe("0.3");
    expect(numberText(8 - 4.8)).toBe("3.2");
    expect(valueText(4.8, "%")).toBe("4.8%");
    expect(valueText(7, "partners")).toBe("7 partners");
    expect(valueText(7, "")).toBe("7");
  });
});

describe("hasResult", () => {
  const fresh = { currentMeasurementId: "", legacyObservedCurrent: null, measurementCoverageFrom: "2026-12-01T00:00:00Z" };
  it("knows a new goal from one with a result", () => {
    expect(hasResult(fresh)).toBe(false);
    expect(hasResult({ ...fresh, currentMeasurementId: "m1" })).toBe(true);
    // Zero is a value too
    expect(hasResult({ ...fresh, legacyObservedCurrent: 0 })).toBe(true);
    expect(hasResult({ ...fresh, measurementCoverageFrom: null })).toBe(true);
  });
});
