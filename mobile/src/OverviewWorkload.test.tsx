// @vitest-environment happy-dom
import { act, Children, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import OverviewScreen from "./OverviewScreen";
import { workloadQuery } from "./features/workload/useWorkload";
import WorkloadScreen from "./WorkloadScreen";
const env = vi.hoisted(() => ({
  work: null as any,
  refresh: vi.fn(),
  push: vi.fn(),
  read: {} as any,
  paths: [] as string[],
  company: "c",
  dimensions: { width: 390, fontScale: 1 },
}));
function container({ children, accessibilityRole, accessibilityLabel, testID }: any) {
  for (const child of Children.toArray(children))
    if (
      (typeof child === "string" && child !== "") ||
      typeof child === "number"
    )
      throw Error("Raw native container text: " + JSON.stringify(child));
  return createElement("div", { role: accessibilityRole, "aria-label": accessibilityLabel, "data-testid": testID }, children);
}
function workspace() {
  return {
    company: env.company,
    session: { user: { id: "me" } },
    foreground: true,
    policyEpoch: 0,
    work: env.work,
    refresh: env.refresh,
  };
}
vi.mock("./Workspace", () => ({ Page: container, useWorkspace: workspace }));
vi.mock("./features/shell/WorkspaceProvider", () => ({ useWorkspace: workspace }));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("./execution", () => ({
  useExecutionRead: (path: string) => {
    env.paths.push(path);
    return env.read;
  },
}));
vi.mock("./ConnectUI", () => ({
  ui: new Proxy({}, { get: () => ({}) }),
  Action: ({ title, onPress }: any) =>
    createElement("button", { onClick: onPress }, title),
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: (value: unknown) => value },
  useWindowDimensions: () => env.dimensions,
  View: container,
  Pressable: ({ children, onPress, accessibilityLabel }: any) =>
    createElement(
      "button",
      { onClick: onPress, "aria-label": accessibilityLabel },
      children,
    ),
  Text: ({ children, accessibilityRole }: any) =>
    createElement("span", { role: accessibilityRole }, children),
  ScrollView: ({ children, refreshControl, showsHorizontalScrollIndicator, showsVerticalScrollIndicator }: any) =>
    createElement(
      "div",
      {
        "data-horizontal-indicator": String(showsHorizontalScrollIndicator),
        "data-vertical-indicator": String(showsVerticalScrollIndicator),
      },
      createElement(
        "button",
        {
          "data-refreshing": String(refreshControl.props.refreshing),
          onClick: refreshControl.props.onRefresh,
        },
        "pull to refresh",
      ),
      children,
    ),
  RefreshControl: () => null,
}));
afterEach(() => {
  vi.useRealTimers();
  env.work = null;
  env.read = {};
  env.paths = [];
  env.company = "c";
  env.dimensions = { width: 390, fontScale: 1 };
  env.refresh.mockReset();
  env.push.mockReset();
});
it("Workload initializes its week after the company timezone resolves across midnight", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-18T18:55:00Z"));
  env.read = { ready: false, loading: true, retry: vi.fn() };
  const r = await render(<WorkloadScreen />);
  try {
    env.work = { ...work("head"), company: { timezone: "Asia/Kolkata" } };
    await act(async () => r.root.render(<WorkloadScreen />));
    expect(
      new URLSearchParams(env.paths.at(-1)!.split("?")[1]).get("from"),
    ).toBe("2026-10-19");
    expect(r.host.textContent).toContain("19 Oct 2026 – 1 Nov 2026 · Asia/Kolkata");
  } finally {
    await act(async () => r.root.unmount());
  }
});
it("Workload retains its initialized company week during a temporary workspace clear", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-18T18:55:00Z"));
  env.read = { ready: false, loading: true, retry: vi.fn() };
  env.work = { ...work("head"), company: { timezone: "Asia/Kolkata" } };
  const r = await render(<WorkloadScreen />);
  try {
    env.work = null;
    await act(async () => r.root.render(<WorkloadScreen />));
    expect(
      new URLSearchParams(env.paths.at(-1)!.split("?")[1]).get("from"),
    ).toBe("2026-10-19");
  } finally {
    await act(async () => r.root.unmount());
  }
});
it("Workload preserves an explicitly selected week when timezone loading completes", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-18T18:55:00Z"));
  env.read = { ready: false, loading: true, retry: vi.fn() };
  const r = await render(<WorkloadScreen />);
  try {
    await r.click("Next");
    const selected = new URLSearchParams(env.paths.at(-1)!.split("?")[1]).get(
      "from",
    );
    env.work = { ...work("head"), company: { timezone: "Asia/Kolkata" } };
    await act(async () => r.root.render(<WorkloadScreen />));
    expect(
      new URLSearchParams(env.paths.at(-1)!.split("?")[1]).get("from"),
    ).toBe(selected);
  } finally {
    await act(async () => r.root.unmount());
  }
});
async function render(node: any) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(node));
  const click = (label: string) =>
    act(async () =>
      [...host.querySelectorAll("button")]
        .find(
          (b) =>
            b.textContent === label || b.getAttribute("aria-label") === label,
        )!
        .click(),
    );
  return { host, root, click };
}
const work = (role: string, tasks: any[] = []) => ({
  me: { role },
  company: { timezone: "UTC" },
  departments: [],
  people: [{ id: "u", name: "Una" }],
  projects: [],
  activities: [],
  tasks,
});
it("Overview shows loading, then read-only cards and empty states", async () => {
  const r = await render(<OverviewScreen />);
  expect(r.host.textContent).toContain("Loading the current company overview");
  env.work = work("admin");
  await act(async () => r.root.render(<OverviewScreen key="2" />));
  expect(r.host.textContent).toContain("Open commitments");
  expect(r.host.textContent).toContain("Nothing needs attention right now.");
  expect(r.host.textContent).toContain("No active projects.");
  expect(r.host.textContent).toContain("No recent activity is visible.");
  await act(async () => r.root.unmount());
});

it.each([
  { width: 320, fontScale: 1, sizes: [1, 1, 1, 1] },
  { width: 375, fontScale: 1, sizes: [2, 2] },
  { width: 430, fontScale: 1.6, sizes: [1, 1, 1, 1] },
  { width: 920, fontScale: 1, sizes: [4] },
])("fits the Overview KPIs at $width points and text scale $fontScale with hidden indicators", async ({ width, fontScale, sizes }) => {
  env.dimensions = { width, fontScale };
  env.work = work("founder");
  const r = await render(<OverviewScreen />);
  try {
    const rows = [...r.host.querySelectorAll('[data-testid="overview-kpi-row"]')];
    expect(rows.map((row) => row.children.length)).toEqual(sizes);
    expect(rows.flatMap((row) => [...row.children].map((card) => card.getAttribute("aria-label")))).toEqual([
      "Open commitments: 0. 0 active projects",
      "Overdue tasks: 0. All current deadlines are clear",
      "Awaiting review: 0. No pending decisions",
      "On-time acceptance: No data. No accepted tasks with deadlines",
    ]);
    expect(r.host.querySelector('[data-horizontal-indicator="false"][data-vertical-indicator="false"]')).not.toBeNull();
  } finally {
    await act(async () => r.root.unmount());
  }
});
it("shows department counts, project risk and completion, and readable activity in the company timezone", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T06:00:00Z"));
  const task = {
    title: "Folder handoff", ownerId: "u", departmentId: "ops", projectId: "delivery",
    deadlineMode: "all_day", dueDate: "2026-12-12", dueAt: "",
  };
  env.work = {
    ...work("founder", [{ ...task, id: "t1", status: "todo" }, { ...task, id: "t2", status: "done" }]),
    company: { timezone: "Asia/Kolkata" },
    departments: [{ id: "ops", name: "Operations" }],
    projects: [
      { id: "delivery", name: "Delivery project ", status: "active" },
      { id: "empty", name: "Empty project", status: "active" },
    ],
    activities: [
      { id: "earlier", userId: "u", action: "comment_added", detail: "Waiting on files.", createdAt: "2026-12-12T20:00:00Z" },
      { id: "later", userId: "u", action: "task_updated", detail: "Changed ownerId, status. Status: todo → in_review.", createdAt: "2026-12-13T20:00:00Z" },
      { id: "duplicate", userId: "u", action: "comment_added", detail: "Added a comment.", createdAt: "2026-12-12T19:00:00Z" },
    ],
  };
  const r = await render(<OverviewScreen />);
  try {
    expect(r.host.querySelector('[data-testid="overview-departments"] [aria-label]')?.getAttribute("aria-label"))
      .toBe("Operations. 1 open, 1 overdue, 1 of 2 accepted.");
    const projects = [...r.host.querySelectorAll('[data-testid="overview-projects"] [aria-label]')];
    expect(projects.map((project) => project.getAttribute("aria-label"))).toEqual([
      "Delivery project. 1 task needs attention. 1 of 2 accepted, 50 percent.",
      "Empty project. No tasks yet.",
    ]);
    expect(projects[0].textContent).toContain("50%");
    expect(projects[1].textContent).not.toContain("0%");
    const activity = r.host.querySelector('[data-testid="overview-activity"]')!.textContent!;
    expect(activity).toContain("14 Dec 2026");
    expect(activity).toContain("Status changed from To do to In review.");
    expect(activity).toContain("Waiting on files.");
    expect(activity).not.toContain("Added a comment.");
    expect(activity).not.toContain("ownerId");
    expect(activity.indexOf("Una updated the task")).toBeLessThan(activity.indexOf("Una added a comment"));
  } finally {
    await act(async () => r.root.unmount());
  }
});

it("Overview links attention to task detail and refreshes through the workspace reauthorization", async () => {
  env.work = work("ceo", [
    {
      id: "t1",
      title: "Late drawing",
      status: "blocked",
      ownerId: "u",
      deadlineMode: "all_day",
      dueDate: "",
      dueAt: "",
    },
  ]);
  env.refresh.mockRejectedValueOnce(Error("Network unavailable"));
  const r = await render(<OverviewScreen />);
  await r.click("Open task Late drawing");
  expect(env.push).toHaveBeenCalledWith({
    pathname: "/task/[id]",
    params: { id: "t1", company: "c" },
  });
  await r.click("pull to refresh");
  expect(env.refresh).toHaveBeenCalledWith("all");
  expect(r.host.querySelector('[role="alert"]')!.textContent).toBe(
    "Network unavailable",
  );
  await act(async () => r.root.unmount());
});
it("Overview mirrors the browser and withholds the company overview from members", async () => {
  env.work = work("member", [
    {
      id: "t1",
      title: "Hidden",
      status: "blocked",
      ownerId: "u",
      deadlineMode: "all_day",
      dueDate: "",
      dueAt: "",
    },
  ]);
  const r = await render(<OverviewScreen />);
  expect(r.host.textContent).toContain("available to leadership roles");
  expect(r.host.textContent).not.toContain("Hidden");
  await act(async () => r.root.unmount());
});
it("Workload reads only the planning summary and surfaces a 403 denial", async () => {
  env.work = work("member");
  env.read = {
    denied: true,
    error: "Forbidden",
    ready: false,
    loading: false,
    retry: vi.fn(),
  };
  const r = await render(<WorkloadScreen />);
  expect(env.paths.every((p) => p.startsWith("/planning/summary?from="))).toBe(
    true,
  );
  expect(r.host.querySelector('[role="alert"]')!.textContent).toContain(
    "Access denied",
  );
  expect(r.host.querySelector('[role="alert"]')!.textContent).toContain(
    "Forbidden",
  );
  await act(async () => r.root.unmount());
});
it("Workload shows loading, error with retry, empty, and data with pull-to-refresh", async () => {
  env.work = work("head");
  const retry = vi.fn();
  env.read = { loading: true, ready: false, retry };
  const r = await render(<WorkloadScreen />);
  expect(r.host.textContent).toContain("Loading currently authorized workload");
  env.read = { error: "Server unavailable", ready: false, retry };
  await act(async () => r.root.render(<WorkloadScreen />));
  await r.click("Retry workload");
  expect(retry).toHaveBeenCalledOnce();
  const empty = {
    method: "visible_remaining_overlap_v1",
    methodDescription: "Remaining hours",
    timezone: "UTC",
    generatedAt: "now",
    readBasis: "",
    projectionBasis: "b",
    filters: { from: "", to: "" },
    weeks: [],
    coverage: {
      uniqueSelectedRemainingHours: 0,
      weeklyExposureHours: 0,
      undated: 0,
      invalidInterval: 0,
      recordedZeroEstimate: 0,
      missingOwner: 0,
      invalidNumeric: 0,
      visibleTasks: 0,
    },
  };
  env.read = { ready: true, data: empty, retry };
  await act(async () => r.root.render(<WorkloadScreen />));
  expect(r.host.textContent).toContain("No visible work or recorded capacity");
  env.read = {
    ready: true,
    retry,
    data: {
      ...empty,
      coverage: {
        ...empty.coverage,
        visibleTasks: 2,
        uniqueSelectedRemainingHours: 12,
      },
      weeks: [
        {
          from: "2026-10-12",
          to: "2026-10-18",
          selectedFrom: "2026-10-12",
          selectedTo: "2026-10-18",
          partial: false,
          remainingHours: 12,
          positiveCapacityHours: 40,
          positiveCapacityEffort: 12,
          utilization: 30,
          excludedCapacityRows: 0,
          drill: { category: "scheduled" },
          people: [
            {
              id: "u",
              name: "Una",
              recordedCapacity: 40,
              capacityState: "recorded_positive",
              remainingHours: 12,
              utilization: 30,
              drill: { category: "scheduled" },
            },
          ],
        },
      ],
    },
  };
  await act(async () => r.root.render(<WorkloadScreen />));
  expect(r.host.textContent).toContain("Una");
  expect(r.host.textContent).toContain(
    "12h remaining · 40h capacity · 30% utilization",
  );
  await r.click("pull to refresh");
  expect(retry).toHaveBeenCalledTimes(2);
  const before = env.paths.at(-1)!;
  await r.click("Next");
  expect(env.paths.at(-1)).not.toBe(before);
  await act(async () => r.root.unmount());
});
it("Workload builds the same planning summary query as the browser", () => {
  expect(
    workloadQuery({
      from: "2026-10-12",
      to: "2026-10-25",
      ownerId: "u",
      departmentId: "d1",
    }),
  ).toBe("from=2026-10-12&to=2026-10-25&ownerId=u&departmentId=d1");
  expect(
    workloadQuery({
      from: "2026-10-12",
      to: "2026-10-25",
      ownerId: "",
      departmentId: "",
    }),
  ).toBe("from=2026-10-12&to=2026-10-25&ownerId=&departmentId=");
});
it("Workload filters by visible owner and department, shows them, clears them and resets on company change", async () => {
  env.work = {
    ...work("head"),
    departments: [{ id: "d1", name: "Design" }],
    people: [
      { id: "u", name: "Una", active: true },
      { id: "gone", name: "Former", active: false },
    ],
  };
  env.read = { loading: true, ready: false, retry: vi.fn() };
  const r = await render(<WorkloadScreen />);
  const last = () => new URLSearchParams(env.paths.at(-1)!.split("?")[1]);
  expect(last().get("ownerId")).toBe("");
  expect(last().get("departmentId")).toBe("");
  expect(r.host.textContent).not.toContain("Clear filters");
  await r.click("Owner: Everyone");
  // Only active people from the visible directory are offered.
  expect(r.host.textContent).not.toContain("Former");
  await r.click("Una");
  await r.click("Department: All departments");
  await r.click("Design");
  expect(last().get("ownerId")).toBe("u");
  expect(last().get("departmentId")).toBe("d1");
  expect(r.host.textContent).toContain(
    "Filtered: owner Una · department Design",
  );
  await r.click("Clear filters");
  expect(last().get("ownerId")).toBe("");
  expect(last().get("departmentId")).toBe("");
  expect(r.host.textContent).not.toContain("Filtered:");
  await r.click("Owner: Everyone");
  await r.click("Una");
  expect(last().get("ownerId")).toBe("u");
  env.company = "other";
  await act(async () => r.root.render(<WorkloadScreen />));
  expect(last().get("ownerId")).toBe("");
  expect(last().get("departmentId")).toBe("");
  expect(r.host.textContent).not.toContain("Filtered:");
  await act(async () => r.root.unmount());
});
it("Workload drops a filter that is no longer in the visible directory", async () => {
  env.work = {
    ...work("head"),
    departments: [{ id: "d1", name: "Design" }],
    people: [{ id: "u", name: "Una", active: true }],
  };
  env.read = { loading: true, ready: false, retry: vi.fn() };
  const r = await render(<WorkloadScreen />);
  await r.click("Department: All departments");
  await r.click("Design");
  expect(env.paths.at(-1)).toContain("departmentId=d1");
  env.work = { ...env.work, departments: [] };
  await act(async () => r.root.render(<WorkloadScreen />));
  expect(env.paths.at(-1)!.endsWith("departmentId=")).toBe(true);
  await act(async () => r.root.unmount());
});
