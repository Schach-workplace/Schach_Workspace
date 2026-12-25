// C-TASK-18: the rules of a template are the ones of the server.
import { describe, expect, it } from "vitest";
import type { TaskTemplateView } from "../../../../shared/business/types";
import { rebaseTemplate, templateBody, templateChanged, templateProblems, templateStart, type TemplateValues } from "./templateModel";

const first = { personId: "me", departmentId: "" };
const values = (more: Partial<TemplateValues> = {}): TemplateValues => ({
  ...templateStart(null, first), name: "Inspection", title: "Inspect the machine", ...more,
});
const checks = (...words: string[]) => words.map((text, at) => ({ id: String(at), text, done: false }));
const fields = (more: Partial<TemplateValues>, kind: "task" | "checklist" = "task") =>
  templateProblems(values(more), kind).map(({ field }) => field);

describe("what is wrong", () => {
  it("is told for the field", () => {
    expect(fields({})).toEqual([]);
    expect(fields({ name: " ", title: "" })).toEqual(["name", "title"]);
    expect(fields({ ownerRule: "fixed" })).toEqual(["fixedOwnerId"]);
    expect(fields({ ownerRule: "fixed", fixedOwnerId: "a", reviewerId: "a" })).toEqual(["reviewerId"]);
    expect(fields({ requiresApproval: true })).toEqual(["reviewerId"]);
    for (const days of ["367", "-367", "1.5", "soon"]) expect(fields({ days })).toEqual(["days"]);
    expect(fields({ days: "-2" })).toEqual([]);
  });
  it("is about the checks only for a saved checklist", () => {
    expect(fields({ title: "", days: "soon" }, "checklist")).toEqual(["checklist"]);
    expect(fields({ checklist: checks("Oil", " ") }, "checklist")).toEqual(["checklist"]);
    expect(fields({ checklist: checks("Oil") }, "checklist")).toEqual([]);
  });
});

describe("what is sent", () => {
  it("has only the checks for a saved checklist", () => {
    expect(templateBody(values({ checklist: checks(" Oil ") }), "checklist")).toEqual({
      name: "Inspection", description: "", scopeOwnerId: "me", scopeDepartmentId: "", defaults: { checklist: ["Oil"] },
    });
  });
  it("has the days only when they are written, and the fixed owner only with that rule", () => {
    const { defaults } = templateBody(values({ effort: "2,5", fixedOwnerId: "old" }), "task");
    expect(defaults).toMatchObject({ estimatedHours: 2.5, ownerPolicy: "actor", fixedOwnerId: "", status: "todo" });
    expect(defaults).not.toHaveProperty("relativeDueDays");
    expect(templateBody(values({ days: "0" }), "task").defaults.relativeDueDays).toBe(0);
  });
});

it("reads a saved template back without a change", () => {
  const body = templateBody(values({ checklist: checks("Oil"), days: "7", tags: ["Site"] }), "task");
  const template = { id: "t", companyId: "c", version: 1, kind: "task", archived: false, ...body } as TaskTemplateView;
  const start = templateStart(template, first);
  expect(templateBody(start, "task")).toEqual(body);
  expect(templateChanged(start, templateStart(template, first))).toBe(false);
  expect(templateChanged({ ...start, days: "8" }, start)).toBe(true);
});

it("changes only the name when only the name was typed", () => {
  const defaults = {
    title: "Delivery", description: "Review evidence", priority: "high", estimatedHours: 3.5, tags: ["delivery"],
    status: "backlog", ownerPolicy: "actor", relativeDueDays: 2, checklist: ["Inspect"],
  };
  const saved = (more: object) =>
    ({
      id: "t", companyId: "c", version: 3, kind: "task", archived: false, name: "Delivery template", description: "Delivery",
      scopeOwnerId: "me", scopeDepartmentId: "", defaults: { ...defaults, ...more },
    }) as TaskTemplateView;
  const renamed = (template: TaskTemplateView) =>
    templateBody({ ...templateStart(template, first), name: "Renamed" }, "task");
  expect(renamed(saved({}))).toMatchObject({ name: "Renamed", description: "Delivery", defaults });
  // No deadline stays no deadline, and the same day stays the same day
  expect(renamed(saved({ relativeDueDays: undefined })).defaults).not.toHaveProperty("relativeDueDays");
  expect(renamed(saved({ relativeDueDays: 0 })).defaults.relativeDueDays).toBe(0);
});

it("keeps what was typed when somebody else was faster", () => {
  const before = values();
  const now = values({ name: "Their name", title: "Their title" });
  expect(rebaseTemplate({ ...before, name: "Mine" }, before, now)).toMatchObject({ name: "Mine", title: "Their title" });
});
