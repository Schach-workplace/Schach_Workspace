// @vitest-environment happy-dom
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import ExpenseRoute from "./app/expense/[id]";
import FinanceRoute from "./app/finance";
import FinanceAssistanceRoute from "./app/finance/assistance";
import IntakeRoute from "./app/intake/[id]";
import ProjectsRoute from "./app/projects";
import RequestsRoute from "./app/requests";
import ReceiptRoute from "./app/expense/receipt";
const env = vi.hoisted(() => ({
  w: {} as any,
  company: "c",
  focused: true,
}));
vi.mock("./Workspace", () => ({
  useWorkspace: () => env.w,
  Page: ({ children }: any) => createElement("div", {}, children),
}));
vi.mock("./features/finance/ExpenseScreen", () => ({
  ExpenseScreen: ({ id }: any) => createElement("span", {}, "New expense page " + id),
}));
vi.mock("./features/finance/ReceiptScreen", () => ({
  ReceiptScreen: ({ id, receiptId }: any) =>
    createElement("span", {}, `Receipt ${receiptId} of ${id}`),
}));
vi.mock("./features/projects/ProjectListScreen", () => ({
  ProjectListScreen: () => <span>Projects body</span>,
}));
vi.mock("./features/shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("./features/shell/PageFrame", () => ({
  PageFrame: ({ children }: any) => createElement("div", {}, children),
}));
vi.mock("./ui/Loading", () => ({
  Loading: ({ label }: any) => createElement("span", {}, label),
}));
vi.mock("./features/requests/RequestFromChatScreen", () => ({
  RequestFromChatScreen: ({ id }: any) =>
    createElement("span", {}, "Exact published intake " + id),
}));
vi.mock("./features/requests/RequestsScreen", () => ({
  RequestsScreen: ({ start }: any) => createElement("span", {}, "Team requests, " + start),
}));
vi.mock("./features/finance/FinanceScreen", () => ({ FinanceScreen: () => <span>Finance body</span> }));
vi.mock("./features/finance/receipts/FinanceHelperScreen", () => ({
  FinanceHelperScreen: () => <span>Finance assistance body</span>,
}));
vi.mock("./ExecutionControls", () => ({
  NativeProjects: () => <span>Projects body</span>,
}));
vi.mock("./ConnectUI", () => ({ Action: () => null, ui: { row: {} } }));
vi.mock("react-native", () => ({
  Text: ({ children }: any) => createElement("span", {}, children),
  View: ({ children }: any) => createElement("div", {}, children),
}));
vi.mock("expo-router", () => ({
  router: { back: vi.fn(), canGoBack: vi.fn(() => false), replace: vi.fn() },
  useLocalSearchParams: () => ({
    id: "outside-first-100",
    company: env.company,
    view: "old", // a link from before M5-T06 opens the same page
    receipt: "r1",
  }),
  Redirect: ({ href }: any) => createElement("span", {}, "Redirect " + href),
  useFocusEffect: (fn: any) =>
    useEffect(() => (env.focused ? fn() : undefined), [fn]),
}));
it.each(["expense", "receipt", "intake"])(
  "opens exact %s independently of initial lists with current focus/company/access guards",
  async (kind) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    env.company = "c";
    env.focused = true;
    env.w = {
      company: "c",
      session: { user: { id: "u" } },
      foreground: true,
      work: { tasks: [], expenses: [] },
      policyEpoch: 1,
    };
    const host = document.createElement("div");
    const root = createRoot(host);
    const Component =
      kind === "intake" ? IntakeRoute : kind === "receipt" ? ReceiptRoute : ExpenseRoute;
    await act(async () => root.render(<Component />));
    expect(host.textContent).toContain("outside-first-100");
    if (kind === "expense") expect(host.textContent).toContain("New expense page");
    if (kind === "receipt") expect(host.textContent).toContain("Receipt r1");
    env.w = { ...env.w, foreground: false };
    await act(async () => root.render(<Component />));
    expect(host.textContent).not.toContain("outside-first-100");
    env.w = { ...env.w, foreground: true };
    env.company = "foreign";
    await act(async () => root.render(<Component />));
    expect(host.textContent).toContain("Redirect /(tabs)/work");
    await act(async () => root.unmount());
  },
);

it.each([
  ["Finance", FinanceRoute, "Finance body"],
  ["Finance assistance", FinanceAssistanceRoute, "Finance assistance body"],
  ["Projects", ProjectsRoute, "Projects body"],
  ["Requests", RequestsRoute, "Team requests, chat"],
] as const)("restores the session before resolving a direct %s link", async (_name, Component, body) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  env.company = "c";
  env.w = { company: "", restoring: true, session: null };
  const render = () => act(async () => root.render(<Component />));
  try {
    await render();
    expect(host.textContent).toContain("Checking your session");
    expect(host.textContent).not.toContain("Redirect");
    expect(host.textContent).not.toContain(body);

    env.w = { company: "c", restoring: false, session: { user: { id: "u" } } };
    await render();
    expect(host.textContent).toContain(body);

    env.company = "other";
    await render();
    expect(host.textContent).toContain("Redirect /(tabs)/more");

    env.w = { company: "", restoring: false, session: null };
    await render();
    expect(host.textContent).toContain("Redirect /login");
  } finally {
    await act(async () => root.unmount());
  }
});
