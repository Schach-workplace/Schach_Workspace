// @vitest-environment happy-dom
// U-TASK-11: only the reviewer or a leader who is not the owner decides, and Send back needs its reason.
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WorkTask } from "../shell/workspaceTypes";
import type { TaskWorkspace } from "./types";
import type { TaskDetail } from "./useTaskDetail";
import { hasDecision, useTaskReview } from "./useTaskReview";

vi.mock("../../client", () => ({ client: { generation: 1, request: vi.fn() } }));

const act_ = vi.fn<TaskDetail["act"]>(async () => ({ kind: "saved" }));
const task = { id: "t", version: 3, status: "in_review", ownerId: "dev", reviewerId: "me" } as WorkTask;
let review: ReturnType<typeof useTaskReview>;
let root: Root;

function Probe({ of, role, careful, tell }: {
  of: WorkTask; role: string; careful?: boolean; tell: (value: ReturnType<typeof useTaskReview>) => void;
}) {
  const me = { id: "me", role, departmentId: "d", managerId: "", active: true };
  const w = { work: { me, people: [me] } } as unknown as TaskWorkspace;
  const value = useTaskReview(w, { task: of, act: act_, busy: false }, { careful });
  useEffect(() => void tell(value));
  return null;
}
const show = (more: Partial<WorkTask> = {}, role = "member", careful = true) =>
  act(async () =>
    root.render(<Probe of={{ ...task, ...more }} role={role} careful={careful} tell={(value) => (review = value)} />),
  );

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

it("sends the decision with the task that the person saw", async () => {
  await show();
  expect(await review.accept()).toEqual({ kind: "saved" });
  await review.sendBack("  The photo is dark ");
  expect(act_.mock.calls.map(([of, decision]) => [of.version, decision])).toEqual([
    [3, { decision: "approve", comment: "" }],
    [3, { decision: "request_changes", comment: "The photo is dark" }],
  ]);
});

it("does not send back without a reason", async () => {
  await show();
  expect(await review.sendBack("   ")).toEqual({ kind: "nothing" });
  expect(act_).not.toHaveBeenCalled();
});

it.each([
  ["the owner", { ownerId: "me" }, "founder", false],
  ["a leader", { reviewerId: "x" }, "founder", true],
  ["a member who is not the reviewer", { reviewerId: "x" }, "member", false],
  ["a viewer", {}, "viewer", false],
  ["the reviewer after the decision", { status: "done" }, "member", false],
])("asks %s only when allowed", async (_who, more, role, may) => {
  await show(more, role);
  expect(review.canReview).toBe(may);
  await review.accept();
  expect(act_).toHaveBeenCalledTimes(may ? 1 : 0);
});

it("knows its own decision after a lost answer", async () => {
  const back = { decision: "request_changes", comment: "Dark" } as const;
  const comments = [{ id: "1", userId: "me", body: "[request changes] Dark" }];
  expect(hasDecision({ ...task, status: "in_progress", comments }, back, "me")).toBe(true);
  expect(hasDecision({ ...task, status: "in_progress", comments }, back, "x")).toBe(false);
  expect(hasDecision({ ...task, status: "in_progress" }, back, "me")).toBe(false);
  expect(hasDecision({ ...task, status: "done" }, { decision: "approve", comment: "" }, "me")).toBe(true);
  await show({}, "member", false);
  await review.accept();
  expect(act_.mock.calls[0][2]?.landed).toBeUndefined(); // the old page works as before
});
