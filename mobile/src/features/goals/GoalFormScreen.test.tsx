// @vitest-environment happy-dom
// C-KPI-04: the form of a goal: the first missing thing is in the strip, red text at the fields, and the states.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../businessAttempts";
import { NativeApiError } from "../../client";
import { clearAllDrafts } from "../../conversationDrafts";
import { GoalFormScreen } from "./GoalFormScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  strip: null as any,
  detail: {} as any,
  save: vi.fn(),
  read: vi.fn(),
  request: vi.fn(),
  say: vi.fn(),
  banner: vi.fn(),
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), dismissTo: vi.fn(), canGoBack: () => true },
}));
vi.mock("expo-router", () => ({ router: env.router, usePreventRemove: () => () => {} }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://fixture.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip, retry: async () => {} }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: any) => strip?.state === "off",
  PageFrame: ({ title, subtitle, strip, children }: any) =>
    createElement(
      "main", {},
      createElement("h1", {}, title), createElement("h2", {}, subtitle), children, createElement("footer", {}, strip),
    ),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const goal = {
  id: "g", companyId: "c", version: 7, name: "Reduce manufacturing rework", description: "", ownerId: "vikram",
  departmentId: "d", unit: "%", baseline: 8, target: 3, current: 4.8, dueDate: "2027-01-09", taskIds: ["t"],
  currentMeasurementId: "m", measurementCoverageFrom: null, legacyObservedCurrent: null, legacyObservedUnit: "",
};
let root: Root;
let host: HTMLElement;
const settle = (step: () => void = () => {}) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(500);
  });
const open = (id?: string) => settle(() => root.render(<GoalFormScreen id={id} />));
const write = (testID: string, words: string) =>
  settle(() => {
    const field = host.querySelector<HTMLInputElement>(`[data-testid="${testID}"]`)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const press = (label: string) =>
  settle(() => {
    const button = [...host.querySelectorAll<HTMLElement>("[aria-label]")]
      .filter((one) => one.getAttribute("aria-label")?.startsWith(label))
      .at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const save = () => settle(() => host.querySelector<HTMLElement>('[data-testid="goal-save"]')!.click());
const note = () => host.querySelector("footer")!.textContent ?? "";
const valueOf = (testID: string) => host.querySelector<HTMLInputElement>(`[data-testid="${testID}"]`)!.value;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  clearAllBusinessAttempts();
  clearAllDrafts();
  env.strip = null;
  env.detail = { goal: { ...goal }, canMeasure: true, canEdit: true, attainment: 64, readBasis: "b" };
  env.read.mockReset().mockImplementation(async () => structuredClone(env.detail));
  env.save.mockReset().mockResolvedValue({ id: "made" });
  env.request.mockImplementation((_path: string, method?: string, body?: unknown) =>
    method ? env.save(body) : env.read(),
  );
  env.w = {
    company: "c", foreground: true, policyEpoch: 0, recordEpoch: 0, attentionEpoch: 0, executionEpoch: 0,
    refresh: vi.fn(async () => {}), session: { user: { id: "vikram" } },
    work: {
      readBasis: "b", company: { id: "c", timezone: "Asia/Kolkata" },
      me: { id: "vikram", role: "head", departmentId: "d", memberAccessEpoch: 1, managerId: "" },
      people: [{ id: "vikram", name: "Vikram Shah", active: true, departmentId: "d", title: "Head" }],
      departments: [{ id: "d", name: "Manufacturing" }],
      tasks: [
        { id: "t", title: "Correct two panel types", status: "in_progress", code: "T-1" },
        { id: "u", title: "Check the new tool", status: "todo", code: "T-2" },
      ],
    },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("says the first missing thing in the strip, and all of them in red after Save", async () => {
  await open();
  expect(note()).toContain("What you want to reach is missing");
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(0);
  await write("goal-name", "Reduce rework");
  expect(note()).toContain("Started at is missing");
  await save();
  expect([...host.querySelectorAll('[role="alert"]')].map((one) => one.textContent)).toEqual([
    "Write the number at the start.", "Write the number you want to reach.", "Choose a day.", "Write the value of now.",
    "Write where this number comes from.",
  ]);
  expect(env.save).not.toHaveBeenCalled();
  await write("goal-baseline", "8");
  await write("goal-target", "8");
  expect(host.textContent).toContain("Start and target cannot be the same number.");
});

it("makes a goal with its tasks and its first result, then opens it", async () => {
  await open();
  await write("goal-name", "Reduce rework");
  await write("goal-baseline", "8");
  await write("goal-target", "3");
  expect(host.textContent).toContain("Lower is better for this goal.");
  await write("goal-value", "8");
  await write("goal-source", "The quality list");
  await press("In a week");
  await press("Tasks that move this number");
  await press("Correct two panel types");
  await press("Check the new tool");
  await press("Done");
  expect(note()).toContain("Ready to save");
  await save();
  expect(env.save).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Reduce rework", departmentId: "d", dueDate: "2026-12-31", taskIds: ["t", "u"] }),
  );
  expect(env.say).toHaveBeenLastCalledWith({ kind: "done", title: "Goal created" });
  expect(env.router.replace).toHaveBeenCalledWith({ pathname: "/goals/[id]", params: { company: "c", id: "made" } });
});

it("changes a goal: a reason is needed, and a new unit needs a result", async () => {
  await open("g");
  expect(valueOf("goal-name")).toBe("Reduce manufacturing rework");
  expect(note()).toContain("Reason is missing");
  expect(host.querySelector('[data-testid="goal-value"]')).toBeNull();
  await write("goal-unit", "parts");
  expect(host.textContent).toContain("A new unit needs a new result in that unit.");
  await write("goal-unit", "%");
  await write("goal-reason", "Clear words");
  await save();
  expect(env.save).toHaveBeenCalledWith(expect.objectContaining({ version: 7, reason: "Clear words" }));
  expect(env.router.back).toHaveBeenCalled();
});

it("keeps the typed words when somebody else was faster", async () => {
  env.save.mockRejectedValueOnce(new NativeApiError(409, "version_conflict", "Changed"));
  await open("g");
  await write("goal-name", "My new name");
  await write("goal-reason", "Clear words");
  env.detail.goal.version = 8;
  await save();
  expect(host.textContent).toContain("Someone changed this goal. Load it again.");
  await press("Load it again");
  expect(host.textContent).not.toContain("Someone changed this goal.");
  expect(valueOf("goal-name")).toBe("My new name");
  await save();
  expect(env.save.mock.calls[1][0]).toMatchObject({ version: 8, name: "My new name" });
});

it("sends nothing without internet, and keeps the words", async () => {
  await open("g");
  await write("goal-reason", "Clear words");
  env.strip = { state: "off" };
  await open("g");
  await save();
  expect(env.save).not.toHaveBeenCalled();
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "failed", title: "No internet" }));
  expect(valueOf("goal-reason")).toBe("Clear words");
});

it("shows no form to somebody without the right", async () => {
  env.w.work.me.role = "member";
  await open();
  expect(host.textContent).toContain("You cannot make a goal");
  env.detail.canEdit = false;
  await open("g");
  expect(host.textContent).toContain("You cannot change this goal");
  expect(host.querySelector('[data-testid="goal-form"]')).toBeNull();
});
