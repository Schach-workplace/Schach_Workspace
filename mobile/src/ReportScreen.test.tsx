// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import ReportScreen from "./ReportScreen";
const h = vi.hoisted(() => ({
  w: {
    company: "co",
    foreground: true,
    work: {
      company: { timezone: "Asia/Kolkata" },
      tasks: [{ id: "t", title: "Inspect drawings", status: "todo" }],
    },
  },
  push: vi.fn(),
  read: vi.fn(),
  snapshot: "report-1",
  refused: false,
}));
vi.mock("./Workspace", () => ({
  useWorkspace: () => h.w,
  Page: ({ children }: any) => createElement("div", {}, children),
}));
vi.mock("./execution", () => ({
  useExecutionRead: (path: string, enabled = true) => {
    h.read(path, enabled);
    if (!enabled || !h.w.foreground) return { ready: false };
    if (path.startsWith("/reports/tasks/summary"))
      return {
        ready: true,
        data: {
          snapshot: h.snapshot,
          summary: {
            cohort: 1,
            blocked: 0,
            accepted: 0,
            overdue: 1,
            changed: 0,
            buckets: [],
          },
        },
      };
    if (h.refused && path.startsWith("/reports/tasks/rows"))
      return { ready: false, denied: true, error: "Server words" };
    if (path.startsWith("/reports/tasks/rows"))
      return {
        ready: true,
        data: { tasks: h.w.work.tasks, cursor: "page-2", hasMore: true },
      };
    return { ready: true, data: { projects: [] } };
  },
}));
vi.mock("./ExecutionControls", () => ({ ExecutionStatus: () => null }));
vi.mock("./ReportControls", () => ({
  ReportChoice: () => null,
  ReportField: ({ label }: { label: string }) =>
    createElement("input", { "aria-label": label }),
}));
vi.mock("./Media", () => ({ default: { downloadPath: vi.fn() } }));
vi.mock("./client", () => ({ client: { generation: 0 } }));
vi.mock("./confirmAction", () => ({ confirmAction: vi.fn(async () => false) }));
vi.mock("./IntelligenceLauncher", () => ({ default: () => null }));
vi.mock("./HistoricalReports", () => ({
  default: () => createElement("span", {}, "Historical snapshot view"),
}));
vi.mock("./SavedReports", () => ({
  default: () => createElement("span", {}, "Saved definition view"),
}));
vi.mock("expo-router", () => ({
  router: { push: h.push, back: vi.fn(), canGoBack: vi.fn(() => false), replace: vi.fn() },
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress }: any) =>
    createElement("button", { onClick: onPress }, title),
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: (x: any) => x },
  View: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
  ScrollView: ({ children }: any) => createElement("div", {}, children),
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
    accessibilityState,
  }: any) =>
    createElement(
      "button",
      {
        onClick: onPress,
        "aria-label": accessibilityLabel,
        "aria-pressed": accessibilityState?.selected,
      },
      children,
    ),
  FlatList: ({
    data,
    renderItem,
    ListHeaderComponent,
    ListEmptyComponent,
    ListFooterComponent,
  }: any) =>
    createElement(
      "div",
      {},
      ListHeaderComponent,
      data.length
        ? data.map((item: any) =>
            createElement("div", { key: item.id }, renderItem({ item })),
          )
        : ListEmptyComponent,
      ListFooterComponent,
    ),
}));
it("makes report basis explicit and keeps task routes qualified while hiding current records in background", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div"),
    root = createRoot(node);
  const click = async (label: string) =>
    act(async () =>
      [...node.querySelectorAll("button")]
        .find(
          (b) =>
            b.getAttribute("aria-label") === label || b.textContent === label,
        )!
        .click(),
    );
  try {
    await act(async () => root.render(<ReportScreen />));
    expect(node.textContent).toContain("Current visibility");
    expect(node.textContent).toContain(
      "later task changes can change these values",
    );
    expect(node.textContent).toContain("Delivery summary");
    expect(node.textContent).toContain("Commitments1");
    expect(node.textContent).toContain("Accepted0");
    expect(node.textContent).toContain("Overdue1");
    expect(node.querySelector('input[aria-label="Report start date"]')).toBeNull();
    await click("Report dates and filters");
    expect(node.querySelector('input[aria-label="Report start date"]')).toBeTruthy();
    await click("Hide report filters");
    await click("Exceptions");
    expect(h.read).toHaveBeenCalledWith(
      expect.stringContaining("snapshot=report-1&tab=exceptions"),
      true,
    );
    await click("Next page");
    h.snapshot = "report-2";
    await act(async () => root.render(<ReportScreen />));
    expect(h.read).toHaveBeenCalledWith(
      expect.stringContaining(
        "snapshot=report-1&tab=exceptions&limit=100&cursor=page-2",
      ),
      true,
    );
    await click("Inspect drawings · todo");
    expect(h.push).toHaveBeenLastCalledWith({
      pathname: "/task/[id]",
      params: { id: "t", company: "co" },
    });
    await click("Historical reports");
    expect(node.textContent).toContain("Historical snapshot view");
    expect(node.textContent).not.toContain("Inspect drawings");
    await click("Saved reports");
    expect(node.textContent).toContain("Saved definition view");
    await click("Current state");
    h.w.foreground = false;
    await act(async () => root.render(<ReportScreen />));
    expect(node.textContent).not.toContain("Inspect drawings");
  } finally {
    h.w.foreground = true;
    h.snapshot = "report-1";
    await act(async () => root.unmount());
  }
});

it("drops the numbers and tasks when the server refuses the report", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div");
  const root = createRoot(node);
  try {
    await act(async () => root.render(<ReportScreen />));
    expect(node.textContent).toContain("Inspect drawings");
    h.refused = true;
    await act(async () => root.render(<ReportScreen />));
    expect(node.textContent).not.toContain("Inspect drawings");
    expect(node.textContent).not.toContain("Commitments1");
    expect(node.textContent).toContain("This is not available any more.");
  } finally {
    h.refused = false;
    await act(async () => root.unmount());
  }
});

it("renders a report snapshot without an in-content Back button", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div");
  const root = createRoot(node);
  try {
    await act(async () => root.render(<ReportScreen id="snapshot" />));
    expect(node.textContent).toContain("Reports");
    expect([...node.querySelectorAll("button")].some((button) => /^(?:‹ )?Back\b/i.test(button.textContent ?? ""))).toBe(false);
  } finally {
    await act(async () => root.unmount());
  }
});
