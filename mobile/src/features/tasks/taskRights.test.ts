// U-TASK-07: what each role may do in each of the 7 statuses. The same table as the server.
import { describe, expect, it } from "vitest";
import { canReviewTask, CHOOSABLE, taskRights, type RightsTask } from "./taskRights";

const person = (id: string, role = "member", more = {}) => ({
  id, role, departmentId: "d1", managerId: "", active: true, ...more,
});
const people = [
  person("founder", "founder", { departmentId: "" }),
  person("head", "head"),
  person("manager", "manager", { departmentId: "d9" }),
  person("owner", "member", { managerId: "manager" }),
  person("reviewer", "member", { departmentId: "d2" }),
  person("helper", "member", { departmentId: "d2" }),
  person("maker", "member", { departmentId: "d2" }),
  person("other", "member", { departmentId: "d2" }),
  person("viewer", "viewer"),
];
const as = (id: string) => ({ me: people.find((one) => one.id === id)!, people });
const task = (more: Partial<RightsTask> = {}): RightsTask => ({
  ownerId: "owner",
  reviewerId: "reviewer",
  departmentId: "d1",
  createdBy: "maker",
  collaborators: ["helper"],
  status: "todo",
  requiresApproval: true,
  ...more,
});
const STATUSES = ["backlog", "todo", "in_progress", "blocked", "in_review", "done", "cancelled"];
const EDITORS = ["founder", "head", "manager", "owner", "maker"];

describe("rights of a task", () => {
  it.each(STATUSES)("gives editors one next step in %s", (status) => {
    for (const id of EDITORS) {
      const rights = taskRights(as(id), task({ status }));
      const closed = status === "done" || status === "cancelled";
      expect([id, rights.edit]).toEqual([id, !closed]);
      expect([id, rights.submit, rights.takeBack, rights.reopen]).toEqual([
        id,
        !closed && status !== "in_review",
        status === "in_review",
        closed,
      ]);
      expect(rights.complete).toBe(false);
    }
  });

  it("completes a task without approval, and does not submit it", () => {
    const rights = taskRights(as("owner"), task({ requiresApproval: false }));
    expect([rights.submit, rights.complete]).toEqual([false, true]);
  });

  it.each(STATUSES)("lets people around the task only look and help in %s", (status) => {
    for (const id of ["reviewer", "helper", "other", "viewer"]) {
      const rights = taskRights(as(id), task({ status }));
      expect([id, rights.edit, rights.submit, rights.complete, rights.takeBack, rights.reopen]).toEqual([
        id, false, false, false, false, false,
      ]);
    }
    expect(taskRights(as("helper"), task({ status })).logTime).toBe(true);
    expect(taskRights(as("reviewer"), task({ status })).logTime).toBe(true);
    expect(taskRights(as("other"), task({ status })).logTime).toBe(false);
  });

  it("takes time but no files on a finished task", () => {
    for (const id of ["owner", "helper", "reviewer"]) {
      expect(taskRights(as(id), task()).addFiles).toBe(true);
      const done = taskRights(as(id), task({ status: "done" }));
      expect([id, done.logTime, done.addFiles]).toEqual([id, true, false]);
    }
  });

  it("gives a viewer nothing to change", () => {
    expect(taskRights(as("viewer"), task({ ownerId: "viewer", createdBy: "viewer" }))).toEqual({
      viewer: true, edit: false, definition: false, structure: false, submit: false, complete: false,
      takeBack: false, reopen: false, review: false, comment: false, nudge: false, logTime: false,
      addFiles: false, discuss: false,
    });
  });

  it("locks the words of a task that somebody else gave to the owner", () => {
    expect(taskRights(as("owner"), task()).definition).toBe(false);
    expect(taskRights(as("owner"), task({ createdBy: "owner" })).definition).toBe(true);
    expect(taskRights(as("maker"), task()).definition).toBe(true);
    expect(taskRights(as("owner"), task()).structure).toBe(false);
    expect(taskRights(as("head"), task()).structure).toBe(true);
  });

  it("lets everyone but a viewer comment, and only leaders and the reviewer ask for an update", () => {
    const of = (id: string) => {
      const { comment, nudge, logTime } = taskRights(as(id), task());
      return [comment, nudge, logTime];
    };
    expect(of("owner")).toEqual([true, false, true]);
    expect(of("reviewer")).toEqual([true, true, true]); // from another department
    expect(of("helper")).toEqual([true, false, true]);
    expect(of("other")).toEqual([true, false, false]);
    expect(of("viewer")).toEqual([false, false, false]);
    expect(of("founder")).toEqual([true, true, true]);
  });

  it("lets nobody ask themselves for an update", () => {
    expect(taskRights(as("owner"), task()).nudge).toBe(false);
    expect(taskRights(as("reviewer"), task()).nudge).toBe(true);
  });
});

describe("who may review", () => {
  it("is the reviewer or a leader, only in review", () => {
    for (const status of STATUSES) {
      const inReview = status === "in_review";
      expect(canReviewTask(as("reviewer"), task({ status }))).toBe(inReview);
      expect(canReviewTask(as("founder"), task({ status }))).toBe(inReview);
      expect(canReviewTask(as("head"), task({ status }))).toBe(false);
    }
  });
  it("is never the owner, also not a founder, and never a viewer", () => {
    const own = task({ status: "in_review", ownerId: "founder", reviewerId: "founder" });
    expect(canReviewTask(as("founder"), own)).toBe(false);
    expect(canReviewTask(as("viewer"), task({ status: "in_review", reviewerId: "viewer" }))).toBe(false);
    expect(canReviewTask(null, own)).toBe(false);
  });
});

it("does not offer Done and In review in the sheet", () => {
  expect(CHOOSABLE).toEqual(["todo", "in_progress", "blocked", "backlog", "cancelled"]);
});
