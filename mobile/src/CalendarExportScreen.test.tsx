// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import CalendarExport from "./CalendarExport";
import DeadlineAgenda from "./DeadlineAgendaScreen";
import { calendarMonth } from "./deadlineAgenda";
const h = vi.hoisted(() => ({
  valid: true,
  read: {} as any,
  request: vi.fn(),
  share: vi.fn(),
  retry: vi.fn(),
  push: vi.fn(),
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
vi.mock("./shareDocument", () => ({ shareDocument: h.share }));
vi.mock("react-native", () => ({
  // T056 clientInfo reads Platform.OS through the API client.
  Platform: { OS: "web" },
  StyleSheet: { create: (value: unknown) => value },
  Text: ({ children, accessibilityRole }: any) =>
    createElement("span", { role: accessibilityRole }, children),
  View: ({ children }: any) => createElement("div", {}, children),
  Pressable: ({ children, onPress, accessibilityLabel }: any) =>
    createElement(
      "button",
      { onClick: onPress, "aria-label": accessibilityLabel },
      children,
    ),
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
          ...section.data.map((item: any) =>
            createElement("div", { key: item.task.id }, renderItem({ item })),
          ),
        ),
      ),
      !sections.length && ListEmptyComponent,
    ),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Sheet: ({ children }: any) => createElement("div", {}, children),
  Action: ({ title, onPress, disabled, accessibilityLabel, selected }: any) =>
    createElement("button", { onClick: onPress, disabled, "aria-label": accessibilityLabel, "aria-selected": selected }, title),
}));
beforeEach(() => {
  h.valid = true;
  h.read = {
    tasks: [
      {
        id: "t",
        title: "Drawings",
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
  h.meetingLoad.mockReset();
  h.meetingStatus = "complete";
  h.push.mockReset();
  h.request.mockImplementation(async () => h.read);
});
it("uses civil dates across leap months and year boundaries", () => {
  expect(calendarMonth("2028-01-31", 1)).toMatchObject({ from: "2028-02-01", to: "2028-02-29" });
  expect(calendarMonth("2028-01-01", -1).from).toBe("2027-12-01");
  expect(calendarMonth("2026-12-31", 1).to).toBe("2027-01-31");
});
it("scopes both lists on tap or jump, announces unavailable counts, refreshes both and exports a filtered month", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div");
  const root = createRoot(node);
  h.read.tasks = [
    { id: "a", title: "Delivery A", status: "todo", dueDate: "2032-03-18", deadlineMode: "all_day" },
    { id: "b", title: "Delivery B", status: "todo", dueDate: "2032-03-20", deadlineMode: "all_day" },
  ];
  const button = (title: string) => [...node.querySelectorAll("button")].find((b) => b.textContent === title)!;
  const click = (title: string) => act(async () => button(title).click());
  const byLabel = (label: string) => node.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
  try {
    await act(async () => root.render(<DeadlineAgenda />));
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
    await act(async () => root.render(<DeadlineAgenda />));
    expect(button("18").getAttribute("aria-label")).toContain("Loading meetings");
    h.meetingStatus = "incomplete";
    await act(async () => root.render(<DeadlineAgenda />));
    expect(button("18").getAttribute("aria-label")).toContain("Meeting count unavailable");
    h.read.complete = false;
    await act(async () => root.render(<DeadlineAgenda />));
    expect(button("18").getAttribute("aria-label")).toContain("Deadline count unavailable");
    h.read.complete = true;
    h.meetingStatus = "complete";
    await click("Deadline filters");
    await act(async () => byLabel("Department: All departments").click());
    await act(async () => byLabel("Design").click());
    await act(async () => byLabel("Owner: All owners").click());
    await act(async () => byLabel("Ada").click());
    await click("Include completed deadlines");
    expect(h.path).toBe("/planning/calendar?from=2032-03-01&to=2032-03-31&departmentId=d&ownerId=p&openOnly=false");
    await click("Export month");
    expect(node.textContent).toContain("2032-03-01 – 2032-03-31");
    expect(node.textContent).toContain("including completed tasks");
    await click("I reviewed the export fields and external audience");
    await click("Share calendar file");
    expect(h.request).toHaveBeenCalledWith("/companies/co/planning/calendar?from=2032-03-01&to=2032-03-31&departmentId=d&ownerId=p&openOnly=false");
    await click("Reset filters");
    expect(h.path).toContain("departmentId=&ownerId=&openOnly=true");
  } finally {
    await act(async () => root.unmount());
  }
});
it("renders dense deadline days as individual navigable section items and disables partial exports", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  h.read.tasks = Array.from({ length: 50 }, (_, index) => ({
    id: `task-${index + 1}`,
    title: `Delivery ${String(index + 1).padStart(2, "0")}`,
    status: "in_progress",
    ownerId: "person",
    dueDate: "2026-10-20",
    deadlineMode: "all_day",
  }));
  const node = document.createElement("div");
  const root = createRoot(node);
  try {
    await act(async () => root.render(<DeadlineAgenda />));
    expect(node.textContent).toContain("50 deadlines");
    expect(node.querySelectorAll('[aria-label^="Open task:"]')).toHaveLength(
      50,
    );
    await act(async () =>
      node
        .querySelector<HTMLButtonElement>(
          '[aria-label="Open task: Delivery 50"]',
        )!
        .click(),
    );
    expect(h.push).toHaveBeenCalledWith({
      pathname: "/task/[id]",
      params: { id: "task-50", company: "co" },
    });
    h.read = { ...h.read, complete: false };
    await act(async () => root.render(<DeadlineAgenda />));
    expect(node.textContent).toContain("The calendar is incomplete");
    expect(node.querySelectorAll('[aria-label^="Open task:"]')).toHaveLength(0);
    expect(
      [...node.querySelectorAll("button")].find(
        (button) => button.textContent === "Export calendar",
      )?.disabled,
    ).toBe(true);
  } finally {
    await act(async () => root.unmount());
  }
});
it.each(["current", "changed", "revoked"])(
  "reauthorizes %s calendar before export and requires explicit review",
  async (mode) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const node = document.createElement("div"),
      root = createRoot(node),
      close = vi.fn();
    const click = async (text: string) =>
      act(async () =>
        [...node.querySelectorAll("button")]
          .find((b) => b.textContent === text)!
          .click(),
      );
    try {
      await act(async () =>
        root.render(
          <CalendarExport from="2026-10-18" to="2026-11-14" onClose={close} />,
        ),
      );
      expect(
        [...node.querySelectorAll("button")].find(
          (b) => b.textContent === "Share calendar file",
        )!.disabled,
      ).toBe(true);
      await click("I reviewed the export fields and external audience");
      if (mode === "changed")
        h.request.mockResolvedValue({ ...h.read, tasks: [] });
      if (mode === "revoked")
        h.request.mockImplementation(async () => {
          h.valid = false;
          return h.read;
        });
      await click("Share calendar file");
      expect(h.request.mock.calls[0][0]).toContain(
        "/companies/co/planning/calendar?",
      );
      expect(h.share).toHaveBeenCalledTimes(mode === "current" ? 1 : 0);
      if (mode === "current") expect(close).toHaveBeenCalledTimes(1);
      if (mode === "changed") {
        expect(node.textContent).toContain("Calendar changed");
        expect(h.retry).toHaveBeenCalledOnce();
        expect(
          [...node.querySelectorAll("button")].find(
            (b) => b.textContent === "Share calendar file",
          )!.disabled,
        ).toBe(true);
      }
    } finally {
      await act(async () => root.unmount());
    }
  },
);
