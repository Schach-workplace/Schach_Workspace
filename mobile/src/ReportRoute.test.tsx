// @vitest-environment happy-dom
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import ReportRoute from "./app/report/[id]";
import QuestionsRoute from "./app/report/questions";
import SavedRoute from "./app/report/saved";
import ReportsRoute from "./app/reports";
const env = vi.hoisted(() => ({
  w: {} as any,
  company: "co",
  tool: undefined as string | undefined,
  saved: null as Record<string, string> | null,
}));
vi.mock("./features/shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("./features/shell/PageFrame", () => ({
  PageFrame: ({ children }: any) => createElement("main", {}, children),
}));
vi.mock("./ui/Loading", () => ({ Loading: ({ label }: any) => createElement("span", {}, label) }));
vi.mock("./features/reports/ReportCopyScreen", () => ({
  ReportCopyScreen: ({ id, kind }: any) =>
    createElement("span", {}, `Targeted ${kind} ${id}`),
}));
vi.mock("./features/reports/ReportsScreen", () => ({ ReportsScreen: () => createElement("span", {}, "New reports") }));
vi.mock("./features/reports/ReportQuestionsScreen", () => ({
  ReportQuestionsScreen: () => createElement("span", {}, "Questions"),
}));
vi.mock("./features/reports/SavedReportsScreen", () => ({
  SavedReportsScreen: () => createElement("span", {}, "Saved list"),
}));
vi.mock("./features/reports/SavedReportFormScreen", () => ({
  SavedReportFormScreen: ({ id }: any) => createElement("span", {}, `Saved form ${id || "new"}`),
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => env.saved ?? { id: "rj_outside-list", company: env.company, tool: env.tool },
  Redirect: ({ href }: any) =>
    createElement("span", {}, typeof href === "string" ? href : `${href.pathname} ${href.params.company}`),
  useFocusEffect: (fn: any) => useEffect(fn, [fn]),
}));
it.each(["pending", "foreign", "logged-out", "authorized"])(
  "company-qualified report route independently gates %s",
  async (mode) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    env.company = mode === "foreign" ? "other" : "co";
    env.w = {
      company: "co",
      session: mode === "logged-out" ? null : { user: { id: "user" } },
      work: { tasks: [] },
      foreground: mode !== "pending",
      restoring: false,
    };
    const c = document.createElement("div"),
      root = createRoot(c);
    try {
      await act(async () => root.render(<ReportRoute />));
      expect(c.textContent?.includes("Targeted job rj_outside-list")).toBe(
        mode === "authorized",
      );
      if (mode === "foreign") expect(c.textContent).toContain("/(tabs)/work");
      if (mode === "logged-out") expect(c.textContent).toContain("/login");
    } finally {
      await act(() => root.unmount());
    }
  },
);

// M6-T05 to M6-T08: /reports shows the report. An old address with a tool goes to the page of this tool.
async function open(Route: () => ReactNode, change: Record<string, unknown> = {}) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.company = "co";
  env.w = {
    company: "co",
    session: { user: { id: "user" } },
    work: { tasks: [] },
    foreground: true,
    restoring: false,
    recordEpoch: 0,
    ...change,
  };
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<Route />));
  const words = host.textContent;
  await act(async () => root.unmount());
  return words;
}

it.each([
  [undefined, "New reports"],
  ["something-else", "New reports"],
  ["copies", "New reports"],
  ["saved", "/report/saved co"],
  ["questions", "/report/questions co"],
])("Reports with the tool %s", async (tool, words) => {
  env.tool = tool;
  expect(await open(ReportsRoute)).toBe(words);
});

it.each([
  [{}, "Saved list"],
  [{ form: "new" }, "Saved form new"],
  [{ id: "rd_1" }, "Saved form rd_1"],
])("Saved reports with %o", async (params, words) => {
  env.saved = params as Record<string, string>;
  try {
    expect(await open(SavedRoute)).toBe(words);
  } finally {
    env.saved = null;
  }
});

it("shows nothing of the reports without a session", async () => {
  env.tool = undefined;
  expect(await open(QuestionsRoute)).toBe("Questions");
  for (const Route of [ReportsRoute, QuestionsRoute, SavedRoute])
    expect(await open(Route, { session: null })).toBe("/login");
});
