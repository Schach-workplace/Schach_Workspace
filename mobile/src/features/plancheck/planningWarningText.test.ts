// U-PROJ-05: every kind of warning has a simple sentence, and a period is at most 84 days.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { PlanningWarning } from "../../../../shared/planning/types";
import { allowedPeriod, MOST_DAYS, planningQuery, startPeriod } from "./planningPeriod";
import { onceEach, planningWarningText, WARNING_KINDS } from "./planningWarningText";

const warning = (kind: string, more: Partial<PlanningWarning> = {}): PlanningWarning => ({
  kind, taskId: "t1", title: "Build panels", description: "Words of the server.",
  drill: { category: "scheduled", personId: "p1" }, ...more,
});
const nameOf = (id: string) => (id === "p1" ? "Ananya" : undefined);

it("knows every kind that the server makes", () => {
  const server = readFileSync(
    join(import.meta.dirname, "../../../../backend/platform/planning_suggestions.go"),
    "utf8",
  );
  const kinds = [...server.matchAll(/(?:add\(|kind = |Kind: )"([a-z_]+)"/g)].map((match) => match[1]);
  expect([...new Set(kinds)].sort()).toEqual([...WARNING_KINDS].sort());
});

it("has its own sentence for every kind, without the words of the server", () => {
  const sentences = WARNING_KINDS.map((kind) => planningWarningText(warning(kind, { week: "2026-12-28" }), nameOf));
  expect(new Set(sentences).size).toBe(WARNING_KINDS.length);
  for (const sentence of sentences) {
    expect(sentence).toMatch(/Build panels|Ananya/);
    expect(sentence).not.toContain("Words of the server");
  }
  expect(planningWarningText(warning("declared_weekly_overcapacity", { week: "2026-12-28" }), nameOf)).toBe(
    "Ananya has too much work in the week of 28 December",
  );
});

it("shows the words of the server for a kind of a newer server", () => {
  expect(planningWarningText(warning("something_new"), nameOf)).toBe("Build panels: Words of the server.");
});

it("shows the same sentence once", () => {
  expect(onceEach([warning("dependency_order"), warning("dependency_order"), warning("undated_work")])).toHaveLength(2);
});

it("never asks for more than 84 days", () => {
  expect(allowedPeriod("2026-12-21", "2027-03-14")).toEqual({ from: "2026-12-21", to: "2027-03-14" }); // 84 days
  expect(allowedPeriod("2026-12-21", "2027-03-15")).toEqual({ from: "2026-12-21", to: "2027-03-14" }); // 85 days
  expect(allowedPeriod("2026-12-21", "2026-12-01")).toEqual({ from: "2026-12-21", to: "2026-12-21" });
  const { from, to } = startPeriod("2026-12-21");
  expect((Date.parse(to) - Date.parse(from)) / 86_400_000 + 1).toBeLessThanOrEqual(MOST_DAYS);
  expect(planningQuery({ from, to })).toBe("from=2026-12-21&to=2027-02-14&ownerId=&departmentId=&projectId=");
});
