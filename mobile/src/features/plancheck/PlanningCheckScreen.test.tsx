// @vitest-environment happy-dom
// C-PROJ-06: a failed read has Try again, too many tasks ask for a shorter time. Also the sentences, and that only tasks
// this person can change go to Move dates.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { PlanningCheckScreen } from "./PlanningCheckScreen";

const env = vi.hoisted(() => ({ w: {} as any, say: vi.fn(), push: vi.fn(), request: vi.fn() }));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("../ai/localhelp/LocalHelp", () => ({
  LocalHelp: ({ choices }: any) => createElement("p", {}, `Explains ${choices[0].source.id}`),
}));
vi.mock("../../client", () => ({
  client: { endpoint: "https://fixture.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ title, actions = [], children }: any) =>
    createElement(
      "main",
      {},
      createElement("h1", {}, title),
      actions.map((one: any) => createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress })),
      children,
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
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const view = {
  timezone: "Asia/Kolkata", generatedAt: "2026-12-24T06:00:00Z", readBasis: "r", projectionBasis: "basis",
  filters: {}, methodDescription: "",
  weeks: [
    {
      from: "2026-12-21", to: "2026-12-27", selectedFrom: "2026-12-21", selectedTo: "2026-12-27", partial: false,
      remainingHours: 46, positiveCapacityHours: 40, positiveCapacityEffort: 46, utilization: 1.15,
      excludedCapacityRows: 0, people: [], drill: { category: "scheduled", week: "2026-12-21" },
    },
  ],
  coverage: {
    uniqueSelectedRemainingHours: 46, weeklyExposureHours: 46, undated: 2, invalidInterval: 0, recordedZeroEstimate: 1,
    missingOwner: 3, invalidNumeric: 0, visibleTasks: 5,
  },
};
const planned = (id: string, title: string) => ({
  id, title, version: 1, startDate: "", dueDate: "", deadlineMode: "all_day", dueAt: "", dueTimezone: "",
  remainingHours: 4, state: "undated",
});
const mine = { id: "a", title: "Build panels", status: "todo", version: 1, ownerId: "me", createdBy: "me" };

let summary: () => unknown;
let explains: boolean;
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.w = {
    company: "c", foreground: true, policyEpoch: 1, recordEpoch: 0, session: { user: { id: "me" } },
    work: {
      readBasis: "b", me: { id: "me", role: "member" }, company: { id: "c", timezone: "Asia/Kolkata" },
      people: [{ id: "me", name: "Meera Iyer", active: true }], departments: [], projects: [{ id: "p1", name: "Hall 2" }],
      tasks: [mine, { ...mine, id: "b", title: "Paint panels" }, { ...mine, id: "c", title: "Of Rahul", ownerId: "r", createdBy: "r" }],
    },
  };
  summary = () => view;
  explains = true;
  env.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/intelligence/capabilities")) return { operations: { report_explanation: explains } };
    if (path.includes("/planning/summary?")) return summary();
    if (path.includes("/planning/warnings?"))
      return {
        warnings: [
          { kind: "undated_work", taskId: "b", title: "Paint panels", description: "Server", drill: { category: "undated" } },
          {
            kind: "declared_weekly_overcapacity", week: "2026-12-21", description: "Server",
            drill: { category: "scheduled", week: "2026-12-21", personId: "me" },
          },
        ],
      };
    return { tasks: [planned("a", "Build panels"), planned("b", "Paint panels"), planned("c", "Of Rahul")] };
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const settle = (step: () => void = () => {}) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(500);
  });
const show = () => settle(() => root.render(<PlanningCheckScreen project="p1" />));
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label)).at(-1);
const press = (label: string) =>
  settle(() => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const refusal = (status: number, code: string, words: string) => () => {
  throw new NativeApiError(status, code, words);
};

it("shows the numbers, the sentences and the weeks of the project", async () => {
  await show();
  expect(env.request.mock.calls.find(([path]) => path.includes("/planning/summary?"))?.[0]).toBe(
    "/companies/c/planning/summary?from=2026-12-21&to=2027-02-14&ownerId=&departmentId=&projectId=p1",
  );
  for (const words of ["46 h", "Hall 2", "Paint panels has no date", "Meera Iyer has too much work in the week of 21 December"])
    expect(host.textContent).toContain(words);
  expect(host.textContent).not.toContain("Server");
  expect(find("21 to 27 Dec, 46 of 40 h planned, too much work")).toBeDefined();
});

it("loads a failed page again", async () => {
  summary = refusal(500, "broken", "Broken");
  await show();
  expect(host.textContent).toContain("We could not load the plan");
  summary = () => view;
  await press("Try again");
  expect(host.textContent).toContain("Paint panels has no date");
});

it("asks for a shorter time when there are too many tasks", async () => {
  summary = refusal(422, "range_too_large", "Calendar exceeds 10000 tasks or 8 MiB. Narrow its dates or filters.");
  await show();
  expect(host.textContent).toContain("Choose a shorter time");
  await press("Change the time");
  expect(host.querySelector('[role="dialog"]')?.textContent).toContain("The plan can show 84 days at most");
});

it("shows nothing of the plan after a refusal", async () => {
  await show();
  summary = refusal(403, "forbidden", "No");
  env.w = { ...env.w, recordEpoch: 1 };
  await show();
  expect(host.textContent).toContain("You cannot open this plan");
  expect(host.textContent).not.toContain("Paint panels");
});

it("opens Move dates with the ticked tasks only, and has no tick for a task of somebody else", async () => {
  await show();
  await press("Paint panels has no date");
  const ticks = [...host.querySelectorAll('[role="checkbox"]')].map((one) => one.getAttribute("aria-label"));
  expect(ticks).toEqual(["Paint panels, no date", "Build panels, no date"]); // the task of the warning first
  expect(host.textContent).toContain("You cannot change this task");
  await press("Move dates");
  expect(env.push).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Tick a task first.");
  await press("Paint panels, no date");
  await press("Build panels, no date");
  await press("Move dates of 2");
  expect(env.push).toHaveBeenCalledWith({
    pathname: "/move-dates",
    params: {
      company: "c", tasks: "b,a", from: "2026-12-21", to: "2027-02-14", ownerId: "", departmentId: "", projectId: "p1",
    },
  });
});

it.each([
  ["Show 2 tasks without a date", "undated"],
  ["Show 1 task without hours", "zero_estimate"],
])("opens the tasks behind a number: %s", async (label, category) => {
  await show();
  await press(label);
  expect(env.request.mock.calls.map(([path]) => path).filter((path) => path.includes("/planning/tasks?"))).toEqual([
    expect.stringContaining(`&projectionBasis=basis&category=${category}`),
  ]);
  expect(host.querySelector('[role="dialog"]')?.textContent).toContain("Build panels");
});

it("offers no tasks behind a number that is zero", async () => {
  await show();
  expect(find("Wrong dates, 0")).toBeDefined();
  expect(find("Show 0 tasks")).toBeUndefined();
});

it("does not offer to explain the numbers when this server has no help with AI", async () => {
  explains = false;
  await show();
  expect(host.textContent).toContain("Paint panels has no date");
  expect(find("Explain these numbers")).toBeUndefined();
});

it("explains the numbers with the newest basis", async () => {
  await show();
  await press("Explain these numbers");
  expect(host.textContent).toContain("Explains basis");
});
