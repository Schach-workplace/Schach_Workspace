// U-WORK-01: the rule of the server for too much work, zero and wrong weekly hours, and the words of the page.
import { describe, expect, it } from "vitest";
import type { PlanningPerson, PlanningView } from "../../../../shared/planning/types";
import { hasTooMuchWork, missingText, tooMuchText, workloadRows } from "./tooMuchWork";

const person = (name: string, left: number, weekly: number, more: Partial<PlanningPerson> = {}): PlanningPerson => ({
  id: name,
  name,
  recordedCapacity: weekly,
  capacityState: "recorded_positive",
  remainingHours: left,
  utilization: weekly ? Math.round((left / weekly) * 1000) / 10 : null,
  drill: { category: "scheduled" },
  ...more,
});
const zero = (name: string, left: number) => person(name, left, 0, { capacityState: "recorded_zero" });
const wrong = (name: string, left: number) => person(name, left, 0, { capacityState: "invalid" });

describe("too much work", () => {
  it("counts against the own weekly hours, and exactly full is not too much", () => {
    expect(hasTooMuchWork(person("Ananya", 46, 44))).toBe(true);
    expect(hasTooMuchWork(person("Ananya", 44, 44))).toBe(false);
    expect(hasTooMuchWork(person("Pooja", 21, 20))).toBe(true);
    expect(hasTooMuchWork(person("Dev", 41, 48))).toBe(false);
  });

  it("follows the server when the rounded hours look exactly full", () => {
    expect(hasTooMuchWork(person("Dev", 40, 40, { utilization: 100.1 }))).toBe(true);
  });

  it("names a person with zero hours and work, as the server does, but not one with wrong hours", () => {
    expect(hasTooMuchWork(zero("Nora", 5))).toBe(true);
    expect(hasTooMuchWork(zero("Nora", 0))).toBe(false);
    expect(hasTooMuchWork(wrong("Nora", 5))).toBe(false);
  });
});

describe("rows", () => {
  it("shows the own weekly hours of each person", () => {
    const [ananya, dev] = workloadRows([person("Dev", 38, 40), person("Ananya", 46, 44)]);
    expect(ananya).toMatchObject({ hours: "46 of 44 h", weekly: 44, red: true });
    expect(ananya.spoken).toBe("Ananya, 46 hours left, 44 hours a week, too much work");
    expect(dev).toMatchObject({ hours: "38 of 40 h", weekly: 40, red: false });
    expect(dev.spoken).toBe("Dev, 38 hours left, 40 hours a week");
  });

  it("gives no bar and a text for zero and for wrong hours, red only with work", () => {
    const [nora, imran, leena] = workloadRows([zero("Leena", 0), wrong("Imran", 1), zero("Nora", 5)]);
    expect(nora).toMatchObject({ hours: "5 h", weekly: null, red: true, tooMuch: true });
    expect(imran).toMatchObject({ hours: "1 h", weekly: null, red: true, tooMuch: false });
    expect(imran.spoken).toBe("Imran, 1 hour left, no working hours saved");
    expect(leena).toMatchObject({ hours: "0 h", weekly: null, red: false });
  });

  it("puts too much work first, then the most hours, then the name", () => {
    const rows = workloadRows([person("Zoya", 10, 40), person("Amit", 10, 40), person("Dev", 38, 40), person("Pooja", 21, 20)]);
    expect(rows.map(({ name }) => name)).toEqual(["Pooja", "Dev", "Amit", "Zoya"]);
  });
});

describe("the red text", () => {
  const text = (names: string[], when = "this week") => tooMuchText(names.map((name) => ({ name, tooMuch: true })), when);

  it("names one, two, three and more people", () => {
    expect(text([])).toBe("");
    expect(text(["Ananya Nair"])).toBe("Ananya has too much work this week.");
    expect(text(["Ananya Nair", "Vikram Desai"])).toBe("Ananya and Vikram have too much work this week.");
    expect(text(["Ananya Nair", "Vikram Desai", "Dev Kulkarni"])).toBe(
      "Ananya, Vikram and Dev have too much work this week.",
    );
    expect(text(["Ananya Nair", "Vikram Desai", "Dev Kulkarni", "Aditi Rao"], "next week")).toBe(
      "Ananya, Vikram and 2 more have too much work next week.",
    );
  });

  it("uses full names for two people with the same first name", () => {
    expect(text(["Amit Kumar", "Amit Shah", "Dev Kulkarni"])).toBe(
      "Amit Kumar, Amit Shah and Dev have too much work this week.",
    );
  });

  it("leaves out everybody else", () => {
    expect(tooMuchText([{ name: "Dev Kulkarni", tooMuch: false }], "this week")).toBe("");
  });
});

describe("missing dates and hours", () => {
  const text = (undated: number, recordedZeroEstimate: number) =>
    missingText({ undated, recordedZeroEstimate } as PlanningView["coverage"]);

  it("says what is missing, and nothing when all is there", () => {
    expect(text(3, 2)).toBe("3 tasks have no date and 2 have no hours, so the real work is more.");
    expect(text(1, 0)).toBe("1 task has no date, so the real work is more.");
    expect(text(0, 1)).toBe("1 task has no hours, so the real work is more.");
    expect(text(0, 0)).toBe("");
  });
});
