import { expect, it } from "vitest";
import { canAskWebinar, canSeeSessions } from "./sessionAccess";

it("waits for membership before loading restricted sessions", () => {
  expect(canSeeSessions("from_join", false)).toBe(false);
  expect(canSeeSessions("from_join", undefined)).toBe(false);
  expect(canSeeSessions("from_join", true)).toBe(true);
  expect(canSeeSessions("full", false)).toBe(true);
});

it("requires admission before offering questions to non-hosts", () => {
  const audience = { canRegister: true, registered: false, canManage: false };
  expect(canAskWebinar(audience, true)).toBe(false);
  expect(canAskWebinar(audience, false)).toBe(true);
  expect(canAskWebinar({ ...audience, registered: true }, true)).toBe(true);
  expect(canAskWebinar({ ...audience, canRegister: false, registered: true }, false)).toBe(false);
  expect(canAskWebinar({ ...audience, canManage: true }, true)).toBe(true);
});
