// @vitest-environment happy-dom
// C-FIN-05: who sees which numbers, the warning, the filters. Also the history of finance (G-FIN-C20).
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FinanceHistoryScreen } from "./FinanceHistoryScreen";
import { changeWords, withoutTitle } from "./historyWords";
import { MoneySummaryScreen } from "./MoneySummaryScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  query: {} as any,
  retry: vi.fn(),
  push: vi.fn(),
}));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("../../../execution", () => ({ useExecutionRead: () => env.query }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/PageFrame", () => ({
  PageFrame: ({ title, subtitle, floating, children }: Record<string, ReactNode>) => (
    <main>
      <h1>{title}: {subtitle}</h1>
      {children}
      {floating}
    </main>
  ),
}));
vi.mock("../../../ui/Message", () => ({ useMessage: () => vi.fn() }));
vi.mock("../../../ui/icons", () => {
  const Icon = () => null;
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ open, title, children }: { open: boolean; title: string; children?: ReactNode }) =>
    open ? <section role="dialog" aria-label={`Sheet ${title}`}>{children}</section> : null,
}));
vi.mock("../../../ui/useMotion", () => ({
  useTextSize: () => ({ scale: 1, large: false }),
  useReduceMotion: () => true,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return { ...web, Platform: { ...web.Platform, OS: "android" } };
});

const expense = (id: string, change: object) => ({
  id,
  title: `Expense ${id}`,
  currency: "INR",
  status: "approved",
  createdBy: "other",
  departmentId: "d1",
  categoryId: "k1",
  expenseDate: "2026-12-01",
  ...change,
});
const budget = (id: string, change: object) => ({
  id,
  name: `Budget ${id}`,
  departmentId: "d1",
  currency: "INR",
  amountMinor: 100_000,
  startDate: "2026-04-01",
  endDate: "2027-03-31",
  status: "active",
  notes: "",
  version: 1,
  ...change,
});
const workspace = (role: string, financeScope: string, work: object = {}) => ({
  company: "c",
  foreground: true,
  policyEpoch: 1,
  session: { user: { id: "me" } },
  refresh: vi.fn(async () => {}),
  work: {
    financeScope,
    me: { id: "me", role, departmentId: "d1" },
    company: { id: "c", currency: "INR", timezone: "Asia/Kolkata", fiscalYearStartMonth: 4 },
    departments: [{ id: "d1", name: "Site" }, { id: "d2", name: "Design" }],
    expenseCategories: [{ id: "k1", name: "Materials", active: true }, { id: "k2", name: "Travel", active: true }],
    expenses: [
      expense("1", { amountMinor: 60_000, createdBy: "me" }),
      expense("2", { amountMinor: 50_000, status: "paid" }),
      expense("3", { amountMinor: 20_000, status: "submitted", departmentId: "d2", categoryId: "k2" }),
      expense("4", { amountMinor: 10_000, departmentId: "d2", categoryId: "k2" }),
      expense("5", { amountMinor: 99_900, status: "paid", expenseDate: "2025-05-01" }),
    ],
    budgets: [budget("1", {}), budget("2", { departmentId: "d2", status: "draft" })],
    ...work,
  },
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T06:00:00Z") });
  vi.clearAllMocks();
  env.w = workspace("finance", "company");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = (page: ReactNode = <MoneySummaryScreen />) => act(async () => root.render(page));
const find = (label: string) => {
  const all = [...host.querySelectorAll<HTMLElement>("[aria-label]")];
  return (
    all.findLast((one) => one.getAttribute("aria-label") === label) ??
    all.find((one) => one.getAttribute("aria-label")!.startsWith(`${label},`))
  );
};
const press = (label: string) =>
  act(async () => {
    vi.setSystemTime(Date.now() + 500); // two taps close together are one double tap
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const number = (id: string) => host.querySelector(`[data-testid="summary-${id}"]`)?.getAttribute("aria-label");
const alert = () => host.querySelector('[role="alert"]')?.textContent;

describe("money summary", () => {
  it("finance people see five numbers, the warning and all departments", async () => {
    await show();
    expect(host.querySelector("h1")?.textContent).toBe("Money summary: 2026 to 2027");
    expect(number("pending")).toContain("₹200.00");
    expect(number("approved")).toContain("₹700.00");
    expect(number("paid")).toContain("₹500.00");
    expect(number("budget")).toContain("₹1,000.00"); // without the draft
    expect(number("left")).toContain("-₹200.00");
    expect(alert()).toContain("₹200.00 over the budget.");
    expect(find("Site, ₹1,100.00 approved or paid")).toBeTruthy();
    expect(find("Materials, ₹1,100.00 approved or paid")).toBeTruthy();
    expect(find("Travel, ₹100.00 approved or paid")).toBeTruthy();
    await press("Budget 1");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/finance/budget", params: { company: "c", id: "1" } });
    await press("New budget");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/finance/budget", params: { company: "c" } });
  });

  it("a tap on a department filters, and all can come back", async () => {
    await show();
    await press("Site");
    expect(number("pending")).toContain("₹0.00");
    expect(alert()).toContain("₹100.00 over the budget.");
    expect(find("Design")).toBeUndefined();
    await press("Show all departments");
    expect(number("pending")).toContain("₹200.00");
  });

  it("shows another year", async () => {
    await show();
    await press("Year");
    await press("2025 to 2026");
    expect(number("paid")).toContain("₹999.00");
    expect(host.textContent).toContain("There is no budget for this year yet.");
    expect(alert()).toContain("₹999.00 over the budget.");
  });

  it("starts with the filter of the page before", async () => {
    await show(<MoneySummaryScreen year="2025" departmentId="d2" />);
    expect(find("Year, 2025 to 2026")).toBeTruthy();
    expect(find("Department, Design")).toBeTruthy();
    expect(host.textContent).toContain("Nothing was approved or paid in this year yet.");
  });

  it("personal scope shows only three numbers and no budgets", async () => {
    env.w = workspace("member", "personal", { budgets: [budget("1", {})] });
    await show();
    expect(host.querySelectorAll('[data-testid^="summary-"]')).toHaveLength(3);
    for (const words of ["Budget", "By department"]) expect(host.textContent).not.toContain(words);
    expect(find("New budget")).toBeUndefined();
    expect(find("Department")).toBeUndefined();
    expect(alert()).toBeUndefined();
  });

  it("finance people can look at their own expenses only", async () => {
    await show();
    await press("Only mine");
    expect(number("approved")).toContain("₹600.00");
    expect(number("paid")).toContain("₹0.00");
    expect(number("budget")).toBeUndefined();
  });

  it("a head sees the own department, and cannot change a budget", async () => {
    env.w = workspace("head", "department");
    await show();
    expect(number("approved")).toContain("₹600.00");
    expect(number("left")).toContain("-₹100.00");
    expect(find("Department")).toBeUndefined();
    expect(host.querySelector('[data-testid="budget-row"]')?.getAttribute("role")).not.toBe("button");
    expect(find("New budget")).toBeUndefined();
  });

  it.each([
    ["was spent without a budget", [budget("1", { amountMinor: 900_000 })]],
    ["What waits for approval is more", [budget("1", {}), budget("2", { departmentId: "d2", amountMinor: 30_000 })]],
  ])("warns: %s", async (words, budgets) => {
    env.w = workspace("finance", "company", { budgets });
    await show();
    expect(alert()).toContain(words);
  });

  it("says that totals are not available, and that a viewer has no right", async () => {
    env.w = workspace("finance", "company", { expenses: [expense("1", { amountMinor: 1.5 })] });
    await show();
    expect(host.textContent).toContain("Totals are not available");
    env.w = workspace("viewer", "none");
    await show();
    expect(host.textContent).toContain("You cannot see money");
  });
});

describe("history", () => {
  const event = (id: string, change: object) => ({
    id,
    entityId: "1",
    entityType: "expense",
    departmentId: "d1",
    userId: "me",
    action: "expense_approved",
    detail: "",
    createdAt: "2026-12-22T10:35:00Z",
    ...change,
  });
  const ready = (financeEvents: object[]) => ({
    ready: true,
    loading: false,
    retry: env.retry,
    data: { financeEvents, people: [{ id: "me", name: "Kavya Shah" }] },
  });

  it("says who changed what, and opens the expense", async () => {
    env.query = ready([
      event("a", { entityType: "budget", action: "budget_closed", detail: 'status: "active" → "closed". Reason: The site is finished' }),
      event("b", {}),
    ]);
    await show(<FinanceHistoryScreen />);
    expect(find("Budget closed")?.getAttribute("aria-label")).toContain("Kavya Shah, 22 Dec, 4:05 pm");
    expect(host.textContent).toContain('Status: "active" → "closed". Reason: The site is finished');
    await press("Expense approved");
    expect(env.push).toHaveBeenCalledWith({ pathname: "/expense/[id]", params: { company: "c", id: "1" } });
  });

  it("filters by department, and shows only the own expenses when asked", async () => {
    env.query = ready([
      event("a", { action: "expense_paid", departmentId: "d2", entityId: "4" }),
      event("b", { entityType: "budget", action: "budget_created" }),
      event("c", {}),
    ]);
    await show(<FinanceHistoryScreen departmentId="d1" />);
    expect(find("Expense paid")).toBeUndefined();
    expect(find("Budget added")).toBeTruthy();
    await show(<FinanceHistoryScreen personal />);
    expect(find("Budget added")).toBeUndefined();
    expect(find("Expense approved")).toBeTruthy();
  });

  it("shows more at the end", async () => {
    env.query = ready(Array.from({ length: 31 }, (_, at) => event(String(at), {})));
    await show(<FinanceHistoryScreen />);
    const rows = () => host.querySelectorAll('[aria-label^="Expense approved"]').length;
    expect(rows()).toBe(30);
    await press("Show more");
    expect(rows()).toBe(31);
  });

  it("has a text for nothing, and Try again after an error", async () => {
    env.query = ready([]);
    await show(<FinanceHistoryScreen />);
    expect(host.textContent).toContain("Nothing happened yet");
    env.query = { ready: false, loading: false, error: "Server words", retry: env.retry };
    await show(<FinanceHistoryScreen />);
    expect(host.textContent).not.toContain("Server words");
    await press("Try again");
    expect(env.retry).toHaveBeenCalledOnce();
  });

  it("puts the changes of the server in words", () => {
    const money = (minor: string) => `Rs ${minor}`;
    expect(changeWords('amountMinor: 100 → 200; departmentId: "d1" → "d2"; receiptRequired: true → false', money)).toBe(
      "Amount: Rs 100 → Rs 200; Department changed; Needs a receipt: No",
    );
    expect(changeWords("Created Travel.", money)).toBe("Created Travel.");
    expect(changeWords('expenseDate: "2026-12-01" → "2026-12-02"', money)).toBe("Date: 1 Dec 2026 → 2 Dec 2026");
  });

  it("shows no code, state, raw amount or raw date of the server", () => {
    const money = (minor: string, currency?: string) => `${currency}/${minor}`;
    expect(changeWords("EXP-0020: submitted → approved; INR 520000.00. Note: Seen on paper. Budget override: The law asks for it", money))
      .toBe("INR/52000000. Note: Seen on paper. Over the budget: The law asks for it");
    const added = changeWords(
      "EXP-0020 · Training week · INR 520000.00. Vendor: Lotus Training Centre. Invoice: LTC-2093. Expense date: 2026-12-23.",
      money,
    );
    expect(added).toBe("Training week. INR/52000000. Vendor: Lotus Training Centre. Invoice: LTC-2093. Date: 23 Dec 2026.");
    expect(withoutTitle(added, "Training week")).toMatch(/^INR\/52000000\. Vendor/);
    expect(withoutTitle(added, "Training")).toBe(added);
    expect(withoutTitle(changeWords("EXP-0012 · Controls workshop", money), "Controls workshop")).toBe("");
    expect(
      changeWords(
        "EXP-0004: approved → paid; INR 5.00. External payment recorded: 2026-12-23, bank_transfer, reference UTR 7. Expense-date budget attribution is unchanged.",
        money,
      ),
    ).toBe("INR/500. Paid on 23 Dec 2026. Bank transfer, reference UTR 7.");
    expect(changeWords("bill.pdf (1200 bytes) appended to EXP-0004; financial fields remain unchanged.", money)).toBe("bill.pdf");
  });
});
