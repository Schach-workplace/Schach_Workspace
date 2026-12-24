// U-CALL-01: a call start that is tried again never makes a second call.
import { expect, it } from "vitest";
import { callScope, createPendingCall, pendingInScope, planCallStart } from "./pendingCall";

const scope = callScope("e", "c", "u", 1);
const attempt = createPendingCall(scope, "c", "a", "audio", "k");

it("sends the same key again for the same chat and kind", () => {
  expect(attempt).toMatchObject({
    path: "/companies/c/conversations/a/calls",
    body: { kind: "audio", retryKey: "k" },
  });
  expect(Object.isFrozen(attempt) && Object.isFrozen(attempt.body)).toBe(true);
  const plan = planCallStart(attempt, scope, "a", "audio");
  expect(plan.type).toBe("retry");
  expect(plan.type === "retry" && plan.attempt).toBe(attempt);
});

it("asks first when another kind or another chat is wanted", () => {
  expect(planCallStart(attempt, scope, "a", "video")).toEqual({ type: "conflict", attempt });
  expect(planCallStart(attempt, scope, "b", "audio")).toEqual({ type: "conflict", attempt });
});

it("forgets the start of another company, person or access", () => {
  expect(planCallStart(null, scope, "a", "audio")).toEqual({ type: "new" });
  for (const other of [callScope("e", "d", "u", 1), callScope("e", "c", "v", 1), callScope("e", "c", "u", 2), callScope("f", "c", "u", 1)]) {
    expect(pendingInScope(attempt, other)).toBeNull();
    expect(planCallStart(attempt, other, "a", "audio")).toEqual({ type: "new" });
  }
  expect(pendingInScope(attempt, scope)).toBe(attempt);
});
