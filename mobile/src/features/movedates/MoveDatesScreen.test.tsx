// @vitest-environment happy-dom
// C-PROJ-08: finished tasks and tasks of others have no tick, every task needs a reason, and nothing moves before the
// second step.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../shared/business/attempts";
import { clearAllDrafts } from "../../conversationDrafts";
import { MoveDatesScreen } from "./MoveDatesScreen";
import { moveWords, overlapWords } from "./MovePreview";

const env = vi.hoisted(() => ({
  w: {} as any,
  say: vi.fn(),
  router: { push: vi.fn(), back: vi.fn(), dismissTo: vi.fn(), canGoBack: () => true },
  held: false,
  request: vi.fn(),
  keys: 0,
}));
vi.mock("expo-router", () => ({
  router: env.router,
  usePreventRemove: (held: boolean) => {
    env.held = held;
    return () => {};
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => `key-${++env.keys}` }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://fixture.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: null }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: () => false,
  PageFrame: ({ title, strip, children }: any) => createElement("main", {}, createElement("h1", {}, title), children, strip),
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
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const task = (id: string, title: string, more = {}) => ({
  id, title, projectId: "p1", status: "todo", version: 3, ownerId: "me", createdBy: "me", startDate: "",
  dueDate: "2026-12-28", deadlineMode: "all_day", dueAt: "", dueTimezone: "", ...more,
});
const day = (dueDate: string) => ({ startDate: "", dueDate, deadlineMode: "all_day", dueAt: "", dueTimezone: "" });
const proposal = {
  id: "s1", version: 1, method: "calendar_day_shift", expiresAt: "2026-12-24T12:30:00Z", expired: false,
  rows: [
    {
      taskId: "a", code: "T-1", title: "Build panels", version: 3, before: day("2026-12-28"), current: day("2026-12-28"),
      original: day("2026-12-28"), after: day("2026-12-31"), reason: "The hall is late",
    },
  ],
  advisories: [], notice: "", context: {},
};

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.w = {
    company: "c", foreground: true, policyEpoch: 1, recordEpoch: 0, session: { user: { id: "me" } },
    refresh: vi.fn(async () => {}),
    work: {
      readBasis: "b", me: { id: "me", role: "member" }, company: { id: "c", timezone: "Asia/Kolkata" }, people: [],
      departments: [], projects: [{ id: "p1", name: "Hall 2" }],
      tasks: [
        task("a", "Build panels"),
        task("b", "Paint panels"),
        task("c", "Order steel", { status: "done" }),
        task("d", "Plan of Rahul", { ownerId: "rahul", createdBy: "rahul" }),
        task("e", "Other project", { projectId: "p2" }),
      ],
    },
  };
  env.request.mockImplementation(async (path: string, method?: string) => {
    if (method) return path.endsWith("/apply") ? { ids: ["a"] } : { proposal };
    return path.endsWith("/projects/p1") ? { project: { id: "p1", version: 8 } } : { proposal };
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearAllBusinessAttempts();
  clearAllDrafts();
  vi.useRealTimers();
});

const settle = (step: () => void = () => {}) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(500);
  });
const show = () => settle(() => root.render(<MoveDatesScreen source={{ kind: "project", projectId: "p1" }} />));
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label)).at(-1);
const press = (label: string) =>
  settle(() => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const write = (label: string, words: string) =>
  settle(() => {
    const field = find(label) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const ticks = () => [...host.querySelectorAll('[role="checkbox"]')].map((one) => one.getAttribute("aria-label"));
const posts = (end: string) => env.request.mock.calls.filter(([path, method]) => method === "POST" && path.endsWith(end));

it("has a tick only for open tasks that this person can change, and says why not for the others", async () => {
  await show();
  expect(ticks()).toEqual(["Build panels, 28 Dec", "Paint panels, 28 Dec"]);
  expect(host.textContent).toContain("2 tasks cannot be moved.");
  await press("Show the 2 tasks that cannot be moved");
  expect(host.textContent).toContain("Order steel");
  expect(host.textContent).toContain("Done");
  expect(host.textContent).toContain("You cannot change this task");
  expect(ticks()).toHaveLength(2);
  expect(host.textContent).not.toContain("Other project");
});

it("asks for a reason, then shows the old and the new date before anything moves", async () => {
  await show();
  await press("Build panels");
  expect(env.held).toBe(true);
  await write("Days", "3");
  expect(host.textContent).toContain("New 31 Dec");
  await press("Show the change");
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "missing", title: "A reason is missing" }));
  expect(host.textContent).toContain("Write why the dates change.");
  expect(posts("/preview")).toHaveLength(0);

  await write("Reason for Build panels", "The hall is late");
  await press("Show the change");
  expect(posts("/preview")).toHaveLength(1);
  for (const words of ["Nothing is moved yet", "From 28 Dec to 31 Dec", "The hall is late", "This preview ends at 6:00 pm."])
    expect(host.textContent).toContain(words);
  expect(posts("/apply")).toHaveLength(0);

  await press("Move dates");
  expect(posts("/apply")).toHaveLength(1);
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "done", title: "1 task moved" }));
  expect(env.router.back).toHaveBeenCalled();
});

it("offers a new preview when this one is too old", async () => {
  await show();
  await press("Build panels");
  await write("Reason for Build panels", "The hall is late");
  await press("Show the change");
  await act(async () => void (await vi.advanceTimersByTimeAsync(31 * 60_000)));
  expect(host.textContent).toContain("This preview is too old, make a new one.");
  expect(find("Move dates")).toBeUndefined();
  await press("Make a new preview");
  expect(posts("/preview")).toHaveLength(2);
  expect(posts("/apply")).toHaveLength(0);
});

it("says the first deadline only when the task was moved before", () => {
  const words = (original: string) =>
    moveWords(
      { before: day("2026-12-28"), after: day("2026-12-31"), original: day(original) } as Parameters<typeof moveWords>[0],
      "Asia/Kolkata",
      new Date("2026-12-24T12:00:00Z"),
    );
  expect(words("2026-12-20")).toEqual(["From 28 Dec to 31 Dec", "First deadline 20 Dec"]);
  expect(words("2026-12-28")).toEqual(["From 28 Dec to 31 Dec"]);
});

it("says a warning about the order with the names of the tasks", () => {
  const rows = [{ code: "T-1", title: "Build panels" }, { code: "T-2", title: "Paint panels" }];
  expect(overlapWords("T-1 deadline overlaps T-2 start; review this visible dependency.", rows)).toBe(
    "Paint panels starts before Build panels ends. Look at the order of these two.",
  );
  expect(overlapWords("Something new.", rows)).toBe("Something new.");
});
