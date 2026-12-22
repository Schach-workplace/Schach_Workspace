import { expect, it } from "vitest";
import {
  canAddChecklistItem,
  pendingChecklistError,
  taskEffort,
  taskFieldsError,
  taskTitleError,
} from "../../shared/taskValidation";
import { newTaskDraft, projectAssignment, taskCreatePayload } from "./taskCreateModel";
import type { WorkData } from "./Workspace";
import type { ProjectDetail } from "./execution";

it("counts titles in code points, checklists and descriptions in UTF-8 bytes", () => {
  for (const count of [80, 81, 240]) {
    expect(taskTitleError("क".repeat(count))).toBe("");
    expect(taskTitleError("😀".repeat(count))).toBe("");
  }
  expect(taskTitleError("क".repeat(241))).toContain("240");
  expect(taskFieldsError({ description: "a".repeat(6001) })).toBe("");
  expect(taskFieldsError({ description: "क".repeat(6666) + "ab" })).toBe("");
  expect(taskFieldsError({ description: "क".repeat(6667) })).toContain("20,000");
  expect(canAddChecklistItem("क".repeat(166) + "xy", 99)).toBe(true);
  expect(canAddChecklistItem("क".repeat(167), 99)).toBe(false);
  expect(canAddChecklistItem("pending", 100)).toBe(false);
  expect(pendingChecklistError("pending", 100)).toContain("100 items");
  expect(pendingChecklistError("   ", 100)).toBe("");
});

it("sends manual overrides and leaves project metadata out of the request", () => {
  const me = { id: "me", role: "member", departmentId: "mine", active: true };
  const work = {
    company: { timezone: "UTC" }, me,
    people: [me, { id: "outside", role: "member", departmentId: "other", active: true }],
  } as WorkData;
  const project = {
    id: "p", taskOwnerPolicy: "fixed", defaultTaskOwnerId: "outside", defaultRequiresApproval: true,
  } as ProjectDetail["project"];
  const start = newTaskDraft(work);
  const selected = { ...start, ...projectAssignment(start, work, project) };
  expect(selected).toMatchObject({ ownerId: "me", departmentId: "mine", requiresApproval: true });
  const manual = { reviewerId: "outside", requiresApproval: true };
  const edited = { ...selected, ...manual, manual, estimatedHours: "2,5", tags: "qa, qa" };
  const cleared = { ...edited, ...projectAssignment(edited, work) };
  const payload = taskCreatePayload(cleared, null);
  expect(payload).toMatchObject({ ...manual, projectId: "", estimatedHours: 2.5, tags: ["qa"] });
  expect(payload).not.toHaveProperty("manual");
  expect(payload).not.toHaveProperty("beforeProject");
  expect(taskEffort("")).toBe(0);
  expect(taskEffort("0")).toBe(0);
  expect(taskEffort("1,2,3")).toBeNaN();
});
