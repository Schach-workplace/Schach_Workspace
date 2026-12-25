// @vitest-environment happy-dom
// C-FIN-03: one clear text and one next step for each state of the Finance page. Also the rows, the filters and the ways
// to every other page about money.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FinanceScreen } from "./FinanceScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  strip: null as null | { state: string; server?: boolean },
  say: vi.fn(),
  push: vi.fn(),
  shared: null as any,
  client: { generation: 1 },
}));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("../../client", () => ({ client: env.client }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({
  useConnection: () => ({ strip: env.strip, retry: async () => {} }),
  openNetworkSettings: async () => {},
}));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: { state: string } | null) => strip?.state === "off",
  PageFrame: ({ actions = [], subtitle, floating, children }: any) =>
    createElement(
      "main",
      {},
      createElement("p", { id: "subtitle" }, subtitle),
      actions.map((one: any) =>
        createElement("button", { key: one.testID, "aria-label": one.label, onClick: one.onPress }),
      ),
      children,
      floating,
    ),
}));
vi.mock("./summary/ExportExpensesSheet", () => ({
  ExportExpensesSheet: (props: any) => {
    env.shared = props;
    return props.open ? createElement("p", {}, "Share sheet") : null;
  },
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
    RefreshControl: ({ onRefresh, children }: any) =>
      createElement("div", {}, createElement("button", { "aria-label": "Pull to refresh", onClick: onRefresh }), children),
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const expense = (id: string, title: string, status: string, more: object = {}) => ({
  id, code: `EXP-000${id}`, title, description: "", status, version: 1, amountMinor: 1_250_000, currency: "INR",
  createdBy: "ravi", departmentId: "eng", categoryId: "k1", vendor: "Steel House", invoiceNumber: "",
  expenseDate: "2026-12-21", receiptExceptionReason: "", receipts: [], ...more,
});
const workspace = (role = "finance", financeScope = "company", expenses: unknown[] = [
  expense("1", "Safety training", "submitted"),
  expense("2", "Drawing board", "approved", { createdBy: "me", amountMinor: 130_050 }),
  expense("3", "Site gloves", "paid", { departmentId: "ops" }),
]) => ({
  company: "c",
  foreground: true,
  policyEpoch: 1,
  error: "",
  session: { user: { id: "me" } },
  refresh: vi.fn(async () => {}),
  work: {
    financeScope,
    me: { id: "me", role, departmentId: "eng" },
    company: { id: "c", name: "Sample Works", timezone: "Asia/Kolkata", currency: "INR", fiscalYearStartMonth: 4 },
    people: [{ id: "me", name: "Priya" }, { id: "ravi", name: "Ravi" }],
    departments: [{ id: "eng", name: "Engineering" }, { id: "ops", name: "Operations" }],
    projects: [],
    tasks: [],
    budgets: [],
    expenseCategories: [{ id: "k1", name: "Material", active: true }],
    expenses,
  },
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.strip = null;
  env.w = workspace();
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
    await vi.advanceTimersByTimeAsync(500); // two taps close together are one double tap
  });
const show = () => settle(() => root.render(<FinanceScreen />));
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label") === label).at(-1);
const press = (label: string) =>
  settle(() => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const tap = (testID: string) =>
  settle(() => {
    const button = [...host.querySelectorAll<HTMLElement>(`[data-testid="${testID}"]`)].at(-1);
    if (!button) throw new Error(`No ${testID} in ${host.innerHTML}`);
    button.click();
  });
const has = (testID: string) => !!host.querySelector(`[data-testid="${testID}"]`);
const type = (value: string) =>
  settle(() => {
    const input = find("Search expenses") as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const rows = () =>
  [...host.querySelectorAll('[data-testid="finance-expense"]')].map((row) => row.getAttribute("aria-label")?.split(",")[0]);
const count = () => host.querySelector('[data-testid="finance-count"]')?.textContent;

describe("the list", () => {
  it("shows every expense with its status and the exact amount, and opens it", async () => {
    await show();
    expect(rows()).toEqual(["Safety training", "Drawing board", "Site gloves"]);
    expect(count()).toBe("3 expenses");
    expect(host.querySelector("#subtitle")?.textContent).toBe("Sample Works");
    for (const words of ["₹1,300.50", "Approved, not paid yet", "Paid"]) expect(host.textContent).toContain(words);
    expect(host.querySelector('[data-testid="finance-waiting"]')?.textContent).toContain("₹12,500.00");
    await tap("finance-expense");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/expense/[id]", params: { id: "3", company: "c" } });
  });

  it("finds by title, vendor and code", async () => {
    await show();
    await type("exp-0002");
    expect(rows()).toEqual(["Drawing board"]);
    expect(count()).toBe("1 expense");
  });

  it("has quick filters, and a second tap takes one away", async () => {
    await show();
    await press("To pay");
    expect(rows()).toEqual(["Drawing board"]);
    await press("To approve");
    expect(rows()).toEqual(["Safety training"]);
    await press("To approve");
    await press("Mine");
    expect(rows()).toEqual(["Drawing board"]);
    expect(host.querySelector("#subtitle")?.textContent).toBe("Only my expenses");
  });

  it("filters in the sheet, says how many match, and clears all", async () => {
    await show();
    await tap("finance-filters");
    await tap("finance-status-paid");
    expect(rows()).toEqual(["Site gloves"]);
    await press("Show 1 expense");
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(find("Filters, 1 set")).toBeTruthy();
    await tap("finance-filters");
    await press("Clear all");
    expect(rows()).toHaveLength(3);
    expect(find("Show 3 expenses")).toBeTruthy();
  });

  it("keeps the filters while the data is away for a moment, but shows nothing of it", async () => {
    await show();
    await press("To pay");
    env.w = { ...env.w, foreground: false };
    await show();
    expect(host.textContent).not.toContain("Drawing board");
    env.w = { ...env.w, foreground: true };
    await show();
    expect(rows()).toEqual(["Drawing board"]);
    env.w = { ...env.w, policyEpoch: 2 };
    await show();
    expect(rows()).toHaveLength(3); // another right starts again
  });

  it("shares exactly the rows and the filters of the page", async () => {
    env.w = workspace("head", "department");
    await show();
    await press("Share expenses");
    expect(host.textContent).toContain("Share sheet");
    expect(env.shared.rows.map(({ id }: any) => id)).toEqual(["1", "2"]);
    expect(env.shared.filters).toMatchObject({ personal: false, status: "all", department: "eng" });
  });
});

describe("who sees what", () => {
  it.each([
    ["finance", "company", ["To approve", "To pay", "Mine"], true],
    ["head", "department", ["To approve", "Mine"], false],
    ["member", "personal", [], false],
  ])("%s", async (role, scope, chips, manages) => {
    env.w = workspace(role, scope);
    await show();
    expect(["To approve", "To pay", "Mine"].filter((label) => find(label))).toEqual(chips);
    await press("More for finance");
    for (const row of ["summary", "history", "receipt", "duplicates"]) expect(has(`finance-tool-${row}`)).toBe(true);
    for (const row of ["categories", "statement", "matching"]) expect(has(`finance-tool-${row}`)).toBe(manages);
  });

  it("says to a viewer what to do", async () => {
    env.w = workspace("viewer", "none");
    await show();
    expect(host.textContent).toContain("You cannot open Finance");
    expect(host.textContent).not.toContain("Safety training");
    expect(find("New expense")).toBeUndefined();
  });
});

describe("the other pages", () => {
  it.each([
    ["summary", "/finance/summary", {}],
    ["history", "/finance/history", {}],
    ["categories", "/finance/categories", {}],
    ["receipt", "/finance/assistance", {}],
    ["duplicates", "/finance/assistance", { tool: "duplicates" }],
    ["statement", "/finance/assistance", { tool: "statement" }],
    ["matching", "/finance/assistance", { tool: "reconciliation" }],
  ])("opens %s", async (row, pathname, params) => {
    await show();
    await press("More for finance");
    await tap(`finance-tool-${row}`);
    expect(env.push).toHaveBeenLastCalledWith({ pathname, params: { company: "c", ...params } });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it("opens the summary in the same view, and the form", async () => {
    await show();
    await press("Mine");
    await press("See summary");
    expect(env.push).toHaveBeenLastCalledWith({
      pathname: "/finance/summary", params: { company: "c", view: "personal" },
    });
    await press("New expense");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/expense/new", params: { company: "c" } });
  });
});

describe("states", () => {
  it("has no expense yet: New expense", async () => {
    env.w = workspace("member", "personal", []);
    await show();
    expect(host.textContent).toContain("No expenses yet");
    expect(has("finance-waiting")).toBe(false);
    await press("New expense");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/expense/new", params: { company: "c" } });
    await type("abc");
    expect(host.textContent).toContain("Nothing found");
    await press("Clear filters");
    expect(host.textContent).toContain("No expenses yet");
  });

  it("found nothing: Clear filters", async () => {
    await show();
    await type("abc");
    expect(host.textContent).toContain("Nothing found");
    await press("Clear filters");
    expect(rows()).toHaveLength(3);
  });

  it("is loading, then failed with Try again", async () => {
    env.w = { ...env.w, work: null };
    await show();
    expect(find("Loading the expenses")).toBeTruthy();
    env.w = { ...env.w, error: "Failed" };
    await show();
    expect(host.textContent).toContain("We could not load the expenses");
    await press("Try again");
    expect(env.w.refresh).toHaveBeenCalledWith("finance");
  });

  it("says that there is no internet", async () => {
    env.w = { ...env.w, work: null };
    env.strip = { state: "off" };
    await show();
    expect(host.textContent).toContain("Finance needs internet");
    expect(find("Try again")).toBeTruthy();
  });

  it("keeps the list and tells it when pulling down fails", async () => {
    env.w.refresh.mockRejectedValueOnce(new Error("Failed"));
    await show();
    await press("Pull to refresh");
    expect(env.say.mock.lastCall?.[0]).toMatchObject({ title: "Expenses not updated", action: { label: "Try again" } });
    expect(rows()).toHaveLength(3);
  });
});
