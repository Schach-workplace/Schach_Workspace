// @vitest-environment happy-dom
// C-WORK-01 to C-WORK-04: the week, the people, the red and the grey text, large text, and one text for each problem.
// Also the sheet of a person with the tasks of the week, and the sheet with the filters.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScrollEndProvider, useScrollEnd } from "../../ui/loadMore";
import { WorkloadScreen } from "./WorkloadScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  read: {} as any,
  tasks: {} as any, // the answer for the tasks of one person
  retryTasks: vi.fn(),
  paths: [] as string[], // of the summary
  taskPaths: [] as string[],
  push: vi.fn(),
  retry: vi.fn(),
  fontScale: 1,
}));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("../../execution", () => ({
  useExecutionRead: (path: string, enabled = true) => {
    if (path.startsWith("/planning/tasks")) {
      if (enabled) env.taskPaths.push(path);
      return { retry: env.retryTasks, ...(enabled ? env.tasks : { ready: false }) };
    }
    env.paths.push(path);
    return { retry: env.retry, ...env.read };
  },
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
let scrollEnd: ReturnType<typeof useScrollEnd>;
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ title, subtitle, actions = [], onRefresh, children }: any) => {
    scrollEnd = useScrollEnd();
    return createElement(
      "main",
      {},
      createElement("p", { "data-testid": "bar" }, `${title}: ${subtitle}`),
      actions.map((one: any) =>
        createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress }),
      ),
      createElement("button", { "aria-label": "Pull to refresh", onClick: onRefresh }),
      createElement(ScrollEndProvider, { value: scrollEnd }, children),
    );
  },
}));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("../../ui/Message", () => ({ useMessage: () => () => {}, MessageLayer: () => null }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
    Platform: { ...web.Platform, OS: "android" },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: env.fontScale }),
  };
});

const person = (id: string, name: string, left: number, weekly: number, state = "recorded_positive") => ({
  id,
  name,
  recordedCapacity: weekly,
  capacityState: state,
  remainingHours: left,
  utilization: weekly ? (left / weekly) * 100 : null,
  drill: { category: "scheduled", week: "2026-12-21", personId: id },
});
const TEAM = [
  person("dev", "Dev Kulkarni", 38, 40),
  person("ananya", "Ananya Nair", 46, 44),
  person("nora", "Nora Thomas", 0, 0, "invalid"),
];
const answer = (people = TEAM, coverage: Record<string, number> = {}) => ({
  ready: true,
  loading: false,
  data: {
    timezone: "Asia/Kolkata",
    generatedAt: "2026-12-24T12:00:00Z",
    projectionBasis: "basis",
    weeks: [{ remainingHours: people.reduce((sum, { remainingHours }) => sum + remainingHours, 0), people }],
    coverage: { undated: 0, recordedZeroEstimate: 0, visibleTasks: people.length, ...coverage },
  },
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.paths = [];
  env.taskPaths = [];
  env.fontScale = 1;
  env.read = answer();
  env.tasks = {
    ready: true,
    data: {
      tasks: [
        { id: "t1", title: "Check formwork", dueDate: "2026-12-22", deadlineMode: "all_day", dueAt: "", remainingHours: 6 },
        { id: "t2", title: "Order panels", dueDate: "2026-12-26", deadlineMode: "all_day", dueAt: "", remainingHours: 1 },
      ],
    },
  };
  env.w = {
    company: "c",
    foreground: true,
    policyEpoch: 1,
    recordEpoch: 1,
    session: { user: { id: "me" } },
    work: { readBasis: "one", company: { timezone: "Asia/Kolkata" }, people: [], departments: [] },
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

const show = () => act(async () => root.render(<WorkloadScreen />));
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].find((one) => one.getAttribute("aria-label") === label);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    // Two taps close together are one double tap
    await vi.advanceTimersByTimeAsync(500);
  });
const byId = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const bar = () => byId("bar")[0].textContent;
const rows = () => byId("workload-person").map((row) => row.getAttribute("aria-label"));
const ANANYA = "Ananya Nair, 46 hours left, 44 hours a week, too much work";

describe("one week", () => {
  it("shows the hours left of each person against the own weekly hours", async () => {
    await show();
    expect(bar()).toBe("Workload: This week, 84 h left");
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Ananya has too much work this week.");
    expect(rows()).toEqual([
      ANANYA,
      "Dev Kulkarni, 38 hours left, 40 hours a week",
      "Nora Thomas, 0 hours left, no working hours saved",
    ]);
    expect(find(ANANYA)?.textContent).toContain("46 of 44 h");
    // Never colour alone
    expect(find(ANANYA)?.querySelector('[data-icon="failed"]')).not.toBeNull();
    expect(host.textContent).toContain("No working hours saved");
    expect(host.textContent).toContain("Progress reduces the hours left.");
    expect(host.textContent).toContain("Numbers from 24 Dec, 5:30 pm");
  });

  it("has no red text when nobody has too much work", async () => {
    env.read = answer([TEAM[0]]);
    await show();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(rows()).toHaveLength(1);
  });

  it("goes one week on and back with the arrows, and straight back to this week", async () => {
    await show();
    expect(env.paths.at(-1)).toBe("/planning/summary?from=2026-12-21&to=2026-12-27&ownerId=&departmentId=");
    expect(find("Go back to this week")).toBeUndefined();
    await press("Week after");
    expect(env.paths.at(-1)).toContain("from=2026-12-28&to=2027-01-03");
    expect(bar()).toContain("Next week");
    expect(host.textContent).toContain("28 December 2026 to 3 January 2027");
    expect(host.textContent).toContain("Ananya has too much work next week.");
    await press("Week after");
    expect(bar()).toContain("From 4 Jan");
    expect(host.textContent).toContain("Ananya has too much work in this week.");
    await press("Go back to this week");
    expect(env.paths.at(-1)).toContain("from=2026-12-21");
    await press("Week before");
    expect(bar()).toContain("Last week");
  });

  it("reads again after a pull", async () => {
    await show();
    await press("Pull to refresh");
    expect(env.retry).toHaveBeenCalledOnce();
  });
});

describe("a person", () => {
  const sheet = () => host.querySelector('[role="dialog"]');

  it("opens with the tasks of exactly this week and these filters", async () => {
    await show();
    expect(env.taskPaths).toEqual([]);
    await press(ANANYA);
    expect(env.taskPaths.at(-1)).toBe(
      "/planning/tasks?from=2026-12-21&to=2026-12-27&ownerId=&departmentId=" +
        "&projectionBasis=basis&category=scheduled&week=2026-12-21&personId=ananya",
    );
    expect(sheet()?.textContent).toContain("46 of 44 hours, too much work");
    expect(byId("workload-task").map((row) => row.getAttribute("aria-label"))).toEqual([
      "Check formwork, 6 hours left, Late since 22 Dec",
      "Order panels, 1 hour left, Due 26 Dec",
    ]);
    await press("Order panels, 1 hour left, Due 26 Dec");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/task/[id]", params: { company: "c", id: "t2" } });
    expect(sheet()).toBeNull();
  });

  it("leads to the profile and to the plan", async () => {
    await show();
    await press(ANANYA);
    await act(async () => byId("workload-open-profile")[0].click());
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/people/[id]", params: { id: "ananya", company: "c" } });
    await act(async () => void (await vi.advanceTimersByTimeAsync(500)));
    await press(ANANYA);
    await press("Check the plan");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/planning-check", params: { company: "c" } });
  });

  it("has a text for loading, an error and no tasks", async () => {
    env.tasks = { ready: false, loading: true };
    await show();
    await press(ANANYA);
    expect(sheet()?.textContent).toContain("Loading the tasks");
    env.tasks = { ready: false, error: "Server words" };
    await show();
    expect(sheet()?.textContent).toContain("We could not load the tasks.");
    // The numbers can be older than the tasks, so both are read again
    await press("Try again, tasks of the week");
    expect(env.retry).toHaveBeenCalledOnce();
    expect(env.retryTasks).toHaveBeenCalledOnce();
    env.tasks = { ready: true, data: { tasks: [] } };
    await show();
    expect(sheet()?.textContent).toContain("No tasks that you can see.");
  });
});

describe("filters", () => {
  beforeEach(() => {
    env.w.work.people = [{ id: "ananya", name: "Ananya Nair", active: true }, { id: "dev", name: "Dev Kulkarni", active: true }];
    env.w.work.departments = [{ id: "d1", name: "Design" }];
  });
  const asked = () => env.paths.at(-1)!.split("&").slice(-2).join("&");

  it("change nothing before Show, then a chip says what is on and takes it away", async () => {
    await show();
    await press("Filter by person or department");
    await press("Department, All departments");
    await press("Design");
    expect(asked()).toBe("ownerId=&departmentId=");
    await press("Show the workload");
    expect(asked()).toBe("ownerId=&departmentId=d1");
    await press("Only Design. Tap to show all departments");
    expect(asked()).toBe("ownerId=&departmentId=");
    expect(byId("workload-filtered")).toHaveLength(0);
  });

  it("choose a person, and Clear takes everything away", async () => {
    await show();
    await press("Filter by person or department");
    await press("Person, Everyone");
    await press("Dev Kulkarni");
    await press("Show the workload");
    expect(asked()).toBe("ownerId=dev&departmentId=");
    env.read = answer([]);
    await show();
    expect(host.textContent).toContain("The filters may hide people.");
    await press("Filter by person or department");
    // The button of the sheet, not the one on the page
    await act(async () => byId("workload-filters-clear")[0].click());
    expect(asked()).toBe("ownerId=&departmentId=");
  });
});

describe("missing hours and large text", () => {
  it("says in grey that the real work is more", async () => {
    env.read = answer(TEAM, { undated: 3, recordedZeroEstimate: 2 });
    await show();
    expect(host.textContent).toContain("3 tasks have no date and 2 have no hours, so the real work is more.");
  });

  it("puts name, hours and bar under each other with 200% text, and cuts nothing", async () => {
    env.fontScale = 2;
    env.read = answer([person("long", "Venkatanarasimharajuvaripeta Subramaniam", 46, 44)], { undated: 1 });
    await show();
    const row = byId("workload-person")[0];
    expect(row.textContent).toContain("Venkatanarasimharajuvaripeta Subramaniam");
    const hours = [...row.querySelectorAll<HTMLElement>("*")].find(
      (one) => one.childElementCount === 0 && one.textContent === "46 of 44 h",
    )!;
    // The hours have a line of their own between the name and the bar. With normal text they stand beside the name
    const line = hours.parentElement!;
    expect(line.previousElementSibling?.textContent).toBe("Venkatanarasimharajuvaripeta Subramaniam");
    expect(line.nextElementSibling).not.toBeNull();
    expect(host.textContent).toContain("1 task has no date, so the real work is more.");
  });
});

describe("states", () => {
  const noTryAgain = () => expect(find("Try again")).toBeUndefined();

  it("is loading", async () => {
    env.read = { ready: false, loading: true };
    await show();
    expect(host.textContent).toContain("Loading the workload");
    expect(bar()).toBe("Workload: This week");
  });

  it("says that nobody has work, also when tasks have no date", async () => {
    env.read = answer([], { undated: 2 });
    await show();
    expect(host.textContent).toContain("Nobody has work this week");
    expect(host.textContent).toContain("2 tasks have no date, so the real work is more.");
    noTryAgain();
  });

  it("offers Try again after an error, then the list appears", async () => {
    env.read = { ready: false, loading: false, error: "Server words" };
    await show();
    expect(host.textContent).toContain("We could not load the workload");
    expect(host.textContent).not.toContain("Server words");
    await press("Try again");
    expect(env.retry).toHaveBeenCalledOnce();
    env.read = answer();
    await show();
    expect(rows()).toHaveLength(3);
    noTryAgain();
  });

  it("tells a refusal and leaves no old numbers", async () => {
    await show();
    expect(rows()).toHaveLength(3);
    env.read = { ready: false, loading: false, denied: true, error: "Forbidden" };
    await show();
    expect(host.textContent).toContain("You do not have access to this page");
    expect(host.textContent).not.toContain("Ananya");
    expect(bar()).toBe("Workload: This week");
    noTryAgain();
  });
});

it("searches all 200 people before paging, combines filters, and resets after clearing", async () => {
  env.read = answer(Array.from({ length: 200 }, (_, i) => person(String(i), "Person " + (i + 1), i === 199 ? 1 : 44, 40)));
  env.w.work.people = [{ id: "199", employeeId: "EMP200", name: "Person 200", active: true, departmentId: "d" }];
  env.w.work.departments = [{ id: "d", name: "Sales" }];
  await show();
  expect(rows()).toHaveLength(25);
  await act(async () => {
    scrollEnd.laidOut({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 800 } } } as Parameters<typeof scrollEnd.laidOut>[0]);
    scrollEnd.resized(390, 3000);
    scrollEnd.scrolled({ nativeEvent: { contentOffset: { x: 0, y: 1650 } } } as Parameters<typeof scrollEnd.scrolled>[0]);
  });
  expect(rows()).toHaveLength(50);
  await act(async () => scrollEnd.resized(390, 5100));
  await act(async () => byId("workload-more")[0].click());
  expect(rows()).toHaveLength(75);
  const input = find("Search workload") as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "sales emp200");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(rows()).toHaveLength(1);
  expect(rows()[0]).toContain("Person 200");
  await press("Over 100%");
  expect(rows()).toHaveLength(0);
  expect(host.textContent).toContain("No people match");
  await press("Clear list filters");
  expect(rows()).toHaveLength(25);
  await press("Under 85%");
  expect(rows()).toHaveLength(1);
  await press(rows()[0]!);
  expect(env.taskPaths.at(-1)).toContain("personId=199");
});
