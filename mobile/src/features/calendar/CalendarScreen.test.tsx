// @vitest-environment happy-dom
// M9-T08: the page Calendar: numbers of the days, rows of a day, list, dates, filters and the calendar file.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppMessage } from "../shell/messages";
import { CalendarScreen } from "./CalendarScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  say: vi.fn(),
  push: vi.fn(),
  zone: "Asia/Kolkata",
  meetings: {} as Record<string, unknown[]>,
  deadlines: {} as Record<string, unknown[]>,
  asked: [] as { from: string; to: string; filters: any }[],
  file: [] as any[],
}));
vi.mock("expo-router", () => ({ router: { push: env.push }, useFocusEffect: () => {} }));
// The names of the people in the meetings come from the workspace here, not from the server
vi.mock("../../client", () => ({ client: { generation: 1, request: async () => ({ people: [] }) } }));
vi.mock("../meetings/useMeetingCalendar", () => ({
  deviceTimeZone: () => env.zone,
  useMeetingCalendar: () => ({
    zone: env.zone,
    days: new Map(Object.entries(env.meetings)),
    calendar: { complete: true },
    error: "",
    refused: false,
    loading: false,
    load: async () => {},
    retry: async () => {},
  }),
}));
vi.mock("../tasks/useTaskDeadlines", () => ({
  MAX_DEADLINE_DAYS: 84,
  useTaskDeadlines: (options: any) => {
    env.asked.push(options);
    return {
      zone: "Asia/Kolkata",
      byDay: new Map(Object.entries(env.deadlines)),
      loading: false,
      incomplete: false,
      error: "",
      denied: false,
      retry: () => {},
    };
  },
}));
vi.mock("../tasks/CalendarFileSheet", () => ({
  CalendarFileSheet: (props: any) => {
    if (props.open) env.file.push(props);
    return props.open ? createElement("p", {}, "Calendar file") : null;
  },
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ actions = [], subtitle, floating, children }: any) =>
    createElement(
      "main",
      {},
      createElement("h1", {}, subtitle),
      actions.map((one: any) =>
        createElement("button", { key: one.testID, "aria-label": one.label, onClick: one.onPress }),
      ),
      children,
      floating,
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

const meeting = {
  id: "o1",
  meetingId: "m1",
  conversationId: "room",
  startAt: "2026-12-23T11:00:00Z",
  endAt: "2026-12-23T11:30:00Z",
  state: "scheduled",
  response: "accepted",
  title: "Drawings review",
};
const deadline = { task: { id: "t1", title: "Load test report", status: "in_progress", ownerId: "me" }, time: "18:00" };
const workspace = (role = "manager") => ({
  company: "c",
  foreground: true,
  policyEpoch: 1,
  session: { user: { id: "me" } },
  conversations: [],
  work: {
    me: { id: "me", role },
    company: { id: "c", timezone: "Asia/Kolkata" },
    people: [{ id: "me", name: "Rohan Mehta" }],
    departments: [],
    projects: [{ id: "p1", name: "Phoenix" }],
  },
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-23T16:00:00+05:30") });
  vi.clearAllMocks();
  Object.assign(env, {
    w: workspace(),
    zone: "Asia/Kolkata",
    meetings: { "2026-12-23": [meeting] },
    deadlines: { "2026-12-23": [deadline] },
    asked: [],
    file: [],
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

const show = () => act(async () => root.render(<CalendarScreen />));
const press = (label: string) =>
  act(async () => {
    const button = [...host.querySelectorAll<HTMLElement>("[aria-label], button, [role=button]")]
      .filter((one) => (one.getAttribute("aria-label") ?? one.textContent) === label)
      .at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    // Two taps close together are one double tap
    await vi.advanceTimersByTimeAsync(500);
  });
const range = () => {
  const { from, to } = env.asked.at(-1)!;
  return [from, to];
};

describe("month", () => {
  it("counts meetings and deadlines of a day and shows the meetings first", async () => {
    await show();
    expect(range()).toEqual(["2026-12-01", "2026-12-31"]);
    expect(host.querySelector('[aria-label="Wed 23 Dec 2026, 2 items, today"]')).toBeTruthy();
    expect(host.textContent).toContain("Today, Wednesday 23");
    const words = host.textContent ?? "";
    expect(words.indexOf("Drawings review")).toBeLessThan(words.indexOf("Load test report"));
    await press("Meeting, Drawings review, 4:30 to 5:00 pm");
    expect(env.push).toHaveBeenLastCalledWith({
      pathname: "/meeting/[id]",
      params: { company: "c", id: "m1", occurrence: "o1" },
    });
    await press("Load test report, In progress, Due 18:00, Rohan Mehta");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/task/[id]", params: { id: "t1", company: "c" } });
  });

  it("opens a day, another month, a date, and goes back to today", async () => {
    await show();
    expect(host.querySelector('[data-testid="calendar-today"]')).toBeNull();
    await press("Thu 24 Dec 2026, no items");
    expect(host.textContent).toContain("Tomorrow, Thursday 24");
    expect(host.textContent).toContain("Nothing planned on this day.");
    await press("Next month");
    expect(range()).toEqual(["2027-01-01", "2027-01-31"]);
    expect(host.querySelector("h1")?.textContent).toBe("January 2027");
    await press("Today");
    expect(range()[0]).toBe("2026-12-01");
    await press("December 2026. Go to a date");
    await press("Month before");
    await press("Mon 9 Nov 2026");
    expect(range()[0]).toBe("2026-11-01");
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it("explains the two times only when they differ", async () => {
    await show();
    expect(host.textContent).not.toContain("time of your phone");
    env.zone = "Europe/London";
    await act(async () => root.unmount());
    root = createRoot(host);
    await show();
    expect(host.textContent).toContain("Meetings are in the time of your phone.");
  });
});

it("shows 28 days as a list and the next 28 on request", async () => {
  await show();
  await press("List");
  expect(range()).toEqual(["2026-12-23", "2027-01-19"]);
  await press("Show the next 28 days");
  expect(range()).toEqual(["2027-01-20", "2027-02-16"]);
});

describe("filters and file", () => {
  it("filters by project, says that a filter is on, and does not share a wrong file", async () => {
    await show();
    await press("Filter deadlines");
    await press("Project, All projects");
    await press("Phoenix");
    await press("Show deadlines");
    expect(env.asked.at(-1)?.filters).toMatchObject({ projectId: "p1", openOnly: true });
    expect(host.textContent).toContain("Filter is on");
    await press("Share deadlines as a calendar file");
    expect((env.say.mock.calls.at(-1)?.[0] as AppMessage).title).toBe("The file cannot follow the project filter");
    expect(env.file).toEqual([]);
    await press("Filter is on");
    await press("Clear");
    expect(host.textContent).not.toContain("Filter is on");
  });

  it("shares the shown days", async () => {
    await show();
    await press("Share deadlines as a calendar file");
    expect(env.file.at(-1)).toMatchObject({ from: "2026-12-01", to: "2026-12-31" });
  });
});

it("offers no new meeting to a viewer", async () => {
  await show();
  expect(host.querySelector('[data-testid="calendar-new"]')).toBeTruthy();
  env.w = workspace("viewer");
  await show();
  expect(host.querySelector('[data-testid="calendar-new"]')).toBeNull();
});
