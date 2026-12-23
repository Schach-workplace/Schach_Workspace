// @vitest-environment happy-dom
// C-TASK-19: the deadlines on the old calendar page, their filters and the calendar file.
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DeadlineAgenda from "./DeadlineAgendaScreen";
import { calendarMonth } from "./deadlineAgenda";
import { CalendarFileSheet } from "./features/tasks/CalendarFileSheet";
import { formatWorkDate } from "./workDates";
const h = vi.hoisted(() => ({
  valid: true,
  read: {} as any,
  request: vi.fn(),
  share: vi.fn(),
  retry: vi.fn(),
  push: vi.fn(),
  say: vi.fn(),
  path: "",
  meetingLoad: vi.fn(),
  meetingStatus: "complete",
}));
vi.mock("./Workspace", () => ({
  Page: ({ children }: any) => createElement("div", {}, children),
  useWorkspace: () => ({
    company: "co",
    foreground: true,
    work: { company: { timezone: "Asia/Kolkata" }, people: [{ id: "p", name: "Ada" }], departments: [{ id: "d", name: "Design" }] },
  }),
}));
// The new parts read the same workspace from its new place.
vi.mock("./features/shell/WorkspaceProvider", async () => ({
  useWorkspace: (await import("./Workspace")).useWorkspace,
}));
vi.mock("expo-router", () => ({ router: { push: h.push, back: vi.fn() } }));
vi.mock("./execution", () => ({
  useExecutionRead: (path: string) => { h.path = path; return { ready: true, data: h.read, retry: h.retry }; },
  useExecutionGuard: () => () => () => h.valid,
}));
vi.mock("./client", () => ({ client: { request: h.request } }));
vi.mock("./DeadlinePicker", () => ({ default: ({ onChange }: any) =>
  createElement("button", { onClick: () => onChange({ date: "2032-03-18" }) }, "Jump to date") }));
// T036 meetings have their own test (MeetingsSection.test.tsx).
vi.mock("./MeetingsSection", () => ({
  useMeetingCalendar: () => ({ days: new Map([["2032-03-18", [{}]], ["2032-03-19", [{}, {}]]]),
    load: h.meetingLoad, calendar: { complete: h.meetingStatus === "complete" }, loading: h.meetingStatus === "loading" }),
  CalendarMeetings: ({ selectedDay }: any) => createElement("div", {}, selectedDay ? "Selected " + selectedDay : "All meetings"),
}));
vi.mock("./MeetingRecap", () => ({ default: () => null }));
vi.mock("./CallRecordings", () => ({ default: () => null }));
vi.mock("./shareDocument", () => ({ shareDocument: h.share }));
vi.mock("./ui/Message", () => ({ useMessage: () => h.say, MessageLayer: () => null }));
// Every icon becomes <i data-icon="its name">
vi.mock("./ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) =>
        (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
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
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
    },
    Keyboard: { isVisible: () => false, addListener: () => ({ remove() {} }) },
    SectionList: ({
      sections,
      renderSectionHeader,
      renderItem,
      ListHeaderComponent,
      ListEmptyComponent,
      onRefresh,
    }: any) =>
      createElement(
        "div",
        {},
        ListHeaderComponent,
        createElement("button", { onClick: onRefresh }, "Pull to refresh"),
        ...sections.map((section: any) =>
          createElement(
            "section",
            { key: section.key },
            renderSectionHeader({ section }),
            ...section.data.map((item: any, index: number) =>
              createElement("div", { key: item.task.id }, renderItem({ item, index })),
            ),
          ),
        ),
        !sections.length && ListEmptyComponent,
      ),
  };
});
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress, disabled, accessibilityLabel, selected }: any) =>
    createElement("button", { onClick: onPress, disabled, "aria-label": accessibilityLabel, "aria-selected": selected }, title),
}));

const TICK = "I checked what is in the file and who will get it";
let node: HTMLElement;
let root: ReturnType<typeof createRoot>;
const show = (element: ReactNode) => act(async () => root.render(element));
const button = (title: string) => [...node.querySelectorAll("button")].find((b) => b.textContent === title)!;
const byLabel = (label: string) => node.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
const deadlines = () => node.querySelectorAll<HTMLElement>('[data-testid^="deadline-"]');
// A second tap in the same moment is a double tap, so every press is one second later
const press = (target: HTMLElement) =>
  act(async () => {
    vi.setSystemTime(Date.now() + 1000);
    target.click();
  });
const click = (title: string) => press(button(title));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"] });
  h.valid = true;
  h.read = {
    tasks: [
      {
        id: "t",
        title: "Drawings",
        status: "todo",
        dueDate: "2026-10-20",
        deadlineMode: "all_day",
      },
    ],
    complete: true,
    timezone: "Asia/Kolkata",
  };
  h.request.mockReset();
  h.share.mockReset();
  h.retry.mockReset();
  h.say.mockReset();
  h.meetingLoad.mockReset();
  h.meetingStatus = "complete";
  h.push.mockReset();
  h.request.mockImplementation(async () => h.read);
  node = document.createElement("div");
  root = createRoot(node);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});
it("uses civil dates across leap months and year boundaries", () => {
  expect(calendarMonth("2028-01-31", 1)).toMatchObject({ from: "2028-02-01", to: "2028-02-29" });
  expect(calendarMonth("2028-01-01", -1).from).toBe("2027-12-01");
  expect(calendarMonth("2026-12-31", 1).to).toBe("2027-01-31");
});
it("scopes both lists on tap or jump, announces unavailable counts, refreshes both and exports a filtered month", async () => {
  h.read.tasks = [
    { id: "a", title: "Delivery A", status: "todo", dueDate: "2032-03-18", deadlineMode: "all_day" },
    { id: "b", title: "Delivery B", status: "todo", dueDate: "2032-03-20", deadlineMode: "all_day" },
  ];
  await show(<DeadlineAgenda />);
  await click("Month");
  await click("Jump to date");
  expect(node.textContent).toContain("Selected 2032-03-18");
  expect(button("18").getAttribute("aria-selected")).toBe("true");
  expect(button("18").getAttribute("aria-label")).toContain("1 deadline, 1 meeting");
  expect(button("19").getAttribute("aria-label")).toContain("0 deadlines, 2 meetings");
  expect(node.textContent).toContain("Delivery A");
  expect(node.textContent).not.toContain("Delivery B");
  await click("19");
  expect(node.textContent).toContain("Selected 2032-03-19");
  expect(node.textContent).not.toContain("Delivery A");
  await click("All dates this month");
  expect(node.textContent).toContain("All meetings");
  expect(node.textContent).toContain("Delivery B");
  await click("18");
  await click("Pull to refresh");
  expect(h.retry).toHaveBeenCalledOnce();
  expect(h.meetingLoad).toHaveBeenCalledOnce();
  h.meetingStatus = "loading";
  await show(<DeadlineAgenda />);
  expect(button("18").getAttribute("aria-label")).toContain("Loading meetings");
  h.meetingStatus = "incomplete";
  await show(<DeadlineAgenda />);
  expect(button("18").getAttribute("aria-label")).toContain("Meeting count unavailable");
  h.read.complete = false;
  await show(<DeadlineAgenda />);
  expect(button("18").getAttribute("aria-label")).toContain("Deadline count unavailable");
  h.read.complete = true;
  h.meetingStatus = "complete";
  await click("Deadline filters");
  await press(byLabel("Department, All departments"));
  await press(byLabel("Design"));
  await press(byLabel("Owner, Everyone"));
  await press(byLabel("Ada"));
  await press(byLabel("Include finished tasks, Also tasks that are cancelled"));
  expect(h.path).toContain("departmentId=&ownerId=&openOnly=true"); // not before the button
  await click("Show deadlines");
  expect(h.path).toBe("/planning/calendar?from=2032-03-01&to=2032-03-31&departmentId=d&ownerId=p&openOnly=false");
  await click("Export month");
  expect(node.textContent).toContain(`2 deadlines, ${formatWorkDate("2032-03-01")} to ${formatWorkDate("2032-03-31")}`);
  expect(node.textContent).toContain("Open, finished and cancelled tasks");
  await press(byLabel(TICK));
  await click("Share file");
  expect(h.request).toHaveBeenCalledWith("/companies/co/planning/calendar?from=2032-03-01&to=2032-03-31&departmentId=d&ownerId=p&openOnly=false");
  await click("Deadline filters applied");
  await click("Clear");
  expect(h.path).toContain("departmentId=&ownerId=&openOnly=true");
});
it("leaves the filters as they were when the sheet is closed without the button", async () => {
  await show(<DeadlineAgenda />);
  await click("Deadline filters");
  await press(byLabel("Include finished tasks, Also tasks that are cancelled"));
  await press(byLabel("Close"));
  expect(h.path).toContain("openOnly=true");
  await click("Deadline filters");
  expect(byLabel("Include finished tasks, Also tasks that are cancelled").getAttribute("aria-checked")).toBe("false");
});
it("renders dense deadline days as individual navigable section items and disables partial exports", async () => {
  h.read.tasks = Array.from({ length: 50 }, (_, index) => ({
    id: `task-${index + 1}`,
    title: `Delivery ${String(index + 1).padStart(2, "0")}`,
    status: "in_progress",
    ownerId: "person",
    dueDate: "2026-10-20",
    deadlineMode: "all_day",
  }));
  await show(<DeadlineAgenda />);
  expect(node.textContent).toContain("50 deadlines");
  expect(deadlines()).toHaveLength(50);
  await press(byLabel("Delivery 50, In progress, All day, Unassigned"));
  expect(h.push).toHaveBeenCalledWith({
    pathname: "/task/[id]",
    params: { id: "task-50", company: "co" },
  });
  h.read = { ...h.read, complete: false };
  await show(<DeadlineAgenda />);
  expect(node.textContent).toContain("The calendar is incomplete");
  expect(deadlines()).toHaveLength(0);
  expect(button("Export calendar").disabled).toBe(true);
});
it("says the status, the time of the company and the owner of a deadline", async () => {
  h.read.tasks = [
    { id: "timed", title: "Pour slab", status: "blocked", ownerId: "p", dueDate: "2026-10-12", deadlineMode: "timed", dueAt: "2026-10-12T11:00:00Z" },
    { id: "new", title: "Check steel", status: "on_ice", ownerId: "p", dueDate: "2026-10-12", deadlineMode: "all_day" },
  ];
  await show(<DeadlineAgenda />);
  expect(byLabel("Pour slab, Blocked, Due 16:30, Ada").querySelector('[data-icon="blocked"]')).not.toBeNull();
  expect(byLabel("Check steel, on ice, All day, Ada")).not.toBeNull();
});
it.each(["current", "changed", "revoked", "failed"])(
  "reauthorizes %s calendar before export and requires explicit review",
  async (mode) => {
    const close = vi.fn();
    await show(<CalendarFileSheet open from="2026-10-18" to="2026-11-14" onClose={close} />);
    expect(node.textContent).toContain("Drawings");
    await click("Share file");
    expect(h.request).not.toHaveBeenCalled();
    expect(h.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "missing", title: "Tick the box first" }));
    await press(byLabel(TICK));
    if (mode === "changed")
      h.request.mockResolvedValue({ ...h.read, tasks: [] });
    if (mode === "revoked")
      h.request.mockImplementation(async () => {
        h.valid = false;
        return h.read;
      });
    if (mode === "failed") h.request.mockRejectedValueOnce(Error("Cannot reach the server."));
    await click("Share file");
    expect(h.request.mock.calls[0][0]).toContain(
      "/companies/co/planning/calendar?",
    );
    expect(h.share).toHaveBeenCalledTimes(mode === "current" ? 1 : 0);
    expect(close).toHaveBeenCalledTimes(mode === "current" ? 1 : 0);
    if (mode === "changed" || mode === "failed") {
      expect(node.querySelector('[role="alert"]')?.textContent).toContain(
        mode === "changed" ? "The deadlines changed" : "Cannot reach the server.",
      );
      expect(h.retry).toHaveBeenCalledTimes(mode === "changed" ? 1 : 0);
      // The tick is gone, so nothing can be shared before a new look
      expect(byLabel(TICK).getAttribute("aria-checked")).toBe("false");
      await click("Share file");
      expect(h.request).toHaveBeenCalledOnce();
    }
    if (mode === "failed") {
      await press(byLabel(TICK));
      await click("Share file");
      expect(h.share).toHaveBeenCalledOnce();
      expect(h.share.mock.calls[0][0]).toBe("workspace-deadlines-2026-10-18.ics");
      expect(h.share.mock.calls[0][1]).toContain("SUMMARY:Drawings");
    }
  },
);
it("takes the tick away when the list changes under it, and offers Try again for an incomplete list", async () => {
  const sheet = () => <CalendarFileSheet open from="2026-10-18" to="2026-11-14" onClose={() => {}} />;
  await show(sheet());
  await press(byLabel(TICK));
  expect(byLabel(TICK).getAttribute("aria-checked")).toBe("true");
  h.read = { ...h.read, tasks: [...h.read.tasks, { id: "u", title: "Second", dueDate: "2026-10-21", deadlineMode: "all_day" }] };
  await show(sheet());
  expect(byLabel(TICK).getAttribute("aria-checked")).toBe("false");
  h.read = { ...h.read, complete: false };
  await show(sheet());
  expect(byLabel(TICK)).toBeNull();
  await click("Share file");
  expect(h.request).not.toHaveBeenCalled();
  await click("Try again");
  expect(h.retry).toHaveBeenCalledOnce();
});
