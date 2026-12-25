// @vitest-environment happy-dom
// M6-T04.1: the reminder of a goal: the exact fields, a lost answer, a change on another device, a refusal.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../businessAttempts";
import { NativeApiError } from "../../client";
import { clearAllDrafts } from "../../conversationDrafts";
import { reminderSentence, useGoalReminder } from "./useGoalReminder";

const env = vi.hoisted(() => ({
  w: {} as any, request: vi.fn(), read: vi.fn(), save: vi.fn(), typed: false, letGo: vi.fn(),
}));
vi.mock("../../client", () => ({
  client: { endpoint: "https://owned.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    env.typed = typed;
    return env.letGo;
  },
}));
vi.mock("../../ui/TimeField", () => ({ timeLabel: (time: string) => (time === "09:00" ? "9:00 am" : time) }));

const preference = {
  goalId: "g", userId: "u", version: 3, enabled: false, cadence: "weekly", weekday: 1, monthDay: 1, localTime: "09:00",
  createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
};
let root: Root;
let form: ReturnType<typeof useGoalReminder>;
const onSaved = vi.fn();
function Harness({ offline }: { offline: boolean }) {
  const now = useGoalReminder({ goalId: "g", open: true, offline, onSaved });
  useLayoutEffect(() => {
    form = now;
  });
  return null;
}
const run = (step: () => unknown = () => {}) =>
  act(async () => {
    await step();
  });
const show = (offline = false) => run(() => root.render(createElement(Harness, { offline })));
const sent = () => env.save.mock.calls.map(([body]) => body);

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  clearAllBusinessAttempts();
  clearAllDrafts();
  vi.clearAllMocks();
  env.read.mockReset().mockImplementation(async () => ({ preference }));
  env.save.mockReset().mockResolvedValue({ id: "g" });
  env.request.mockImplementation((_path: string, method?: string, body?: unknown) =>
    method === "PATCH" ? env.save(body) : env.read(),
  );
  env.w = {
    company: "co", session: { user: { id: "u" } }, foreground: true, refresh: vi.fn(async () => {}),
    work: { me: { id: "u", role: "member", departmentId: "d", managerId: "", memberAccessEpoch: 1 } },
  };
  root = createRoot(document.createElement("div"));
  await show();
});
afterEach(async () => {
  await act(async () => root.unmount());
});

describe("the reminder", () => {
  it("says when it comes", () => {
    const one = { enabled: true, cadence: "weekly" as const, weekday: 1, monthDay: 28, localTime: "09:00" };
    expect(reminderSentence(one)).toBe("Reminder is on. Every Monday at 9:00 am.");
    expect(reminderSentence({ ...one, cadence: "monthly" })).toBe("Reminder is on. Every month on day 28 at 9:00 am.");
    expect(reminderSentence({ ...one, enabled: false })).toBe("Reminder is off.");
  });

  it("sends only the fields that the server takes, with the reason of the app", async () => {
    expect(form.choice).toMatchObject({ enabled: false, weekday: 1 });
    expect(env.typed).toBe(false);
    await run(() => form.set({ enabled: true, weekday: 5 }));
    // The page asks before it closes, until the choice is sent
    expect(env.typed).toBe(true);
    expect(env.letGo).not.toHaveBeenCalled();
    await run(() => form.save());
    expect(env.letGo).toHaveBeenCalled();
    expect(env.typed).toBe(false);
    expect(sent()).toEqual([
      {
        expectedVersion: 3, enabled: true, cadence: "weekly", weekday: 5, monthDay: 1, localTime: "09:00",
        reason: "Changed in the app", retryKey: expect.any(String),
      },
    ]);
    expect(onSaved).toHaveBeenCalledWith("Reminder is on. Every Friday at 9:00 am.");
  });

  it("keeps the choice without internet, and after a lost answer sends the same once more", async () => {
    await run(() => form.set({ enabled: true }));
    await show(true);
    await run(() => form.save());
    expect(sent()).toEqual([]);
    expect(form.problem).toContain("No internet.");
    await show(false);
    env.save.mockRejectedValueOnce(new NativeApiError(0, "network", "No answer"));
    await run(() => form.save());
    expect(form.unsure).toBe(true);
    expect(form.problem).toContain("Nothing is saved twice.");
    await run(() => form.set({ weekday: 7 }));
    await run(() => form.save());
    expect(sent()[1]).toEqual(sent()[0]);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("loads again after a change on another device, and keeps the choice", async () => {
    await run(() => form.set({ enabled: true, weekday: 4 }));
    env.save.mockRejectedValueOnce(new NativeApiError(409, "version_conflict", "Changed"));
    env.read.mockImplementation(async () => ({ preference: { ...preference, version: 9 } }));
    await run(() => form.save());
    await run();
    expect(form.conflict).toBe(true);
    await run(() => form.save());
    expect(sent()).toHaveLength(1);
    expect(form.choice).toMatchObject({ enabled: true, weekday: 4 });
    await run(() => form.save());
    expect(sent()[1]).toMatchObject({ expectedVersion: 9, weekday: 4 });
  });

  it("throws the choice away when the server refuses the reminder", async () => {
    await run(() => form.set({ enabled: true }));
    env.read.mockImplementation(async () => {
      throw new NativeApiError(403, "forbidden", "No");
    });
    await run(() => form.retry());
    await run();
    expect(form.denied).toBe(true);
    expect(form.known).toBe(false);
    expect(form.choice.enabled).toBe(false);
    expect(env.typed).toBe(false);
  });
});
