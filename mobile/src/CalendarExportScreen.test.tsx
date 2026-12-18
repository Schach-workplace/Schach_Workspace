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
}));
vi.mock("./Workspace", () => ({
  Page: ({ children }: any) => createElement("div", {}, children),
  useWorkspace: () => ({
    company: "co",
    foreground: true,
    work: { company: { timezone: "Asia/Kolkata" }, people: [] },
  }),
}));
vi.mock("expo-router", () => ({ router: { push: h.push, back: vi.fn() } }));
vi.mock("./execution", () => ({
  useExecutionRead: () => ({ ready: true, data: h.read, retry: h.retry }),
  useExecutionGuard: () => () => () => h.valid,
}));
vi.mock("./client", () => ({ client: { request: h.request } }));
vi.mock("./DeadlinePicker", () => ({ default: () => null }));
// T036 meetings have their own test (MeetingsSection.test.tsx).
vi.mock("./MeetingsSection", () => ({ default: () => null }));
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
  }: any) =>
    createElement(
      "div",
      {},
      ListHeaderComponent,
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
  Action: ({ title, onPress, disabled }: any) =>
    createElement("button", { onClick: onPress, disabled }, title),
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
  h.push.mockReset();
  h.request.mockImplementation(async () => h.read);
});
it("uses civil dates across leap months and year boundaries", () => {
  expect(calendarMonth("2028-01-31", 1)).toMatchObject({ from: "2028-02-01", to: "2028-02-29" });
  expect(calendarMonth("2028-01-01", -1).from).toBe("2027-12-01");
  expect(calendarMonth("2026-12-31", 1).to).toBe("2027-01-31");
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
