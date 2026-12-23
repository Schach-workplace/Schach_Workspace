// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import FinanceScreen from "./FinanceScreen";
vi.mock("./FinanceExport", () => ({
  default: () => createElement("div", {}, "Reviewed expense export"),
}));
vi.mock("./FinanceHistory", () => ({ default: () => null }));
vi.mock("./FilteredLedgerExport", () => ({ default: () => null }));
const h = vi.hoisted(() => ({
  foreground: true,
  company: "owned-company",
  work: {
    me: { role: "member", departmentId: "eng" },
    company: {
      currency: "INR",
      timezone: "Asia/Kolkata",
      fiscalYearStartMonth: 4,
    },
    departments: [{ id: "eng", name: "Engineering" }],
    expenseCategories: [],
    budgets: [{ id: "b", version: 3, name: "Prior draft", status: "draft", departmentId: "eng",
      amountMinor: 1, currency: "INR", startDate: "2026-03-31", endDate: "2026-03-31" }],
    expenses: [
      {
        id: "e",
        title: "Human draft",
        status: "draft",
        amountMinor: 130050,
        currency: "INR",
        departmentId: "eng",
        expenseDate: "2026-12-12",
      },
    ],
  },
  push: vi.fn(),
  request: vi.fn(async (..._args: unknown[]) => ({ ok: true })),
  refresh: vi.fn(async () => {}),
  typed: false,
  sent: vi.fn(),
}));
vi.mock("./features/shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    h.typed = typed;
    return h.sent;
  },
}));
vi.mock("./client", () => ({
  client: { generation: 1, request: h.request },
  NativeApiError: class extends Error {},
}));
vi.mock("./DeadlinePicker", () => ({
  default: ({ dateLabel, date, onChange }: any) =>
    createElement("input", {
      "aria-label": dateLabel,
      value: date,
      onInput: (e: any) => onChange({ date: e.target.value }),
    }),
}));
vi.mock("./ExecutionControls", () => ({
  ExecutionField: ({ label, value, onChange }: any) =>
    createElement("input", {
      "aria-label": label,
      value,
      onInput: (e: any) => onChange(e.target.value),
    }),
}));
vi.mock("./Workspace", () => ({
  useWorkspace: () => h,
  styles: {},
  Page: ({ children }: any) => createElement("div", {}, children),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress, disabled }: any) =>
    createElement("button", { onClick: onPress, disabled }, title),
  Sheet: ({ children }: any) => createElement("section", {}, children),
}));
vi.mock("./FinanceDraftForm", () => ({
  default: () => createElement("div", {}, "Human draft form"),
}));
vi.mock("expo-router", () => ({ router: { push: h.push } }));
vi.mock("react-native", () => ({
  StyleSheet: { create: (x: unknown) => x },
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
  View: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
  TextInput: () => createElement("input"),
  FlatList: ({
    data,
    renderItem,
    ListHeaderComponent,
    ListEmptyComponent,
  }: any) =>
    createElement(
      "div",
      {},
      ListHeaderComponent,
      !data.length && ListEmptyComponent,
      data.map((item: any) =>
        createElement("div", { key: item.id }, renderItem({ item })),
      ),
    ),
}));
it("keeps real manual finance/exact money and company route, withholds fetched expenses in background", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div");
  const root = createRoot(node);
  await act(async () => root.render(createElement(FinanceScreen)));
  expect(node.textContent).toContain("₹1,300.50");
  expect(node.textContent).not.toContain("Export detailed ledger CSV");
  await act(async () => [...node.querySelectorAll("button")].find(b => b.textContent === "Finance tools")!.click());
  await act(async () =>
    [...node.querySelectorAll("button")]
      .find(
        (b) =>
          b.textContent === "Receipt extraction, duplicates and statements",
      )!
      .click(),
  );
  expect(h.push).toHaveBeenCalledWith({
    pathname: "/finance/assistance",
    params: { company: "owned-company" },
  });
  await act(async () =>
    [...node.querySelectorAll("button")]
      .find((b) => b.textContent === "New expense")!
      .click(),
  );
  expect(node.textContent).toContain("Human draft form");
  h.foreground = false;
  await act(async () => root.render(createElement(FinanceScreen)));
  expect(node.textContent).not.toContain("Human draft");
  expect(node.textContent).toContain("Checking current finance access");
  await act(async () => root.unmount());
  h.foreground = true;
});

it("filters visible exact-money records and explains an empty status without any financial mutation", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div"),
    root = createRoot(node);
  h.push.mockClear();
  try {
    await act(async () => root.render(createElement(FinanceScreen)));
    expect(node.textContent).toContain("1 matching authorized expenses");
    await act(async () => [...node.querySelectorAll("button")].find(b => b.textContent === "Expense status")!.click());
    await act(async () =>
      [...node.querySelectorAll("button")]
        .find((b) => b.getAttribute("aria-label") === "Paid")!
        .click(),
    );
    expect(node.textContent).not.toContain("₹1,300.50");
    expect(node.textContent).toContain("No expenses in this view");
    expect(h.push).not.toHaveBeenCalled();
    await act(async () => [...node.querySelectorAll("button")].find(b => b.textContent === "Paid")!.click());
    await act(async () =>
      [...node.querySelectorAll("button")]
        .find((b) => b.getAttribute("aria-label") === "All expenses")!
        .click(),
    );
    const toggle = async (label: string) =>
      act(async () =>
        [...node.querySelectorAll("button")]
          .find((b) => b.getAttribute("aria-label") === label || b.textContent === label)!
          .click(),
      );
    expect(node.textContent).not.toContain("All departments");
    await toggle("Additional filters");
    await toggle("Engineering");
    await toggle("Hide additional filters");
    expect(node.textContent).toContain("Additional filters (1 active)");
    expect(node.textContent).toContain("₹1,300.50");
    await act(async () =>
      [...node.querySelectorAll("button")]
        .find((b) => b.getAttribute("aria-label") === "Inspect Human draft")!
        .click(),
    );
    expect(h.push).toHaveBeenLastCalledWith({
      pathname: "/expense/[id]",
      params: { id: "e", company: "owned-company" },
    });
  } finally {
    await act(async () => root.unmount());
  }
});

it("lets Finance create a department budget and category through the company API", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  h.request.mockClear();
  h.work.me.role = "finance";
  const node = document.createElement("div"),
    root = createRoot(node);
  const press = async (label: string) =>
    act(async () => {
      [...node.querySelectorAll("button")]
        .find(
          (b) =>
            b.textContent === label || b.getAttribute("aria-label") === label,
        )!
        .click();
    });
  const fill = async (label: string, value: string) =>
    act(async () => {
      const input = node.querySelector<HTMLInputElement>(
        `input[aria-label="${label}"]`,
      )!;
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  try {
    await act(async () => root.render(createElement(FinanceScreen)));
    await press("Finance tools");
    await press("Manage budgets and categories");
    await press("Set budget");
    await fill("Name", "Equipment allowance");
    await fill("Budget start date", "2026-04-01");
    await fill("Budget end date", "2026-03-31");
    await fill("Budget amount (INR)", "0.00");
    await press("Create record");
    expect(node.textContent).toContain("end on or after");
    await fill("Budget end date", "2027-04-01");
    await press("Create record");
    expect(node.textContent).toContain("one company financial year");
    await fill("Budget end date", "2026-04-01");
    await fill("Budget amount (INR)", "-1");
    await press("Create record");
    expect(h.request).not.toHaveBeenCalled();
    await fill("Budget amount (INR)", "0.00");
    await press("Create record");
    expect(h.request).toHaveBeenLastCalledWith("/companies/owned-company/budgets", "POST", expect.objectContaining({
      startDate: "2026-04-01", endDate: "2026-04-01", amountMinor: 0,
    }));
    await press("Edit budget: Prior draft");
    await fill("Budget amount (INR)", "0");
    await press("Save changes");
    expect(h.request).toHaveBeenLastCalledWith("/companies/owned-company/budgets/b", "PATCH", expect.objectContaining({
      amountMinor: 0, version: 3,
    }));
    await press("Set budget");
    await fill("Name", "Equipment allowance");
    await fill("Budget start date", "2026-04-01");
    await fill("Budget end date", "2027-03-31");
    await fill("Budget amount (INR)", "2000.50");
    await press("Create record");
    expect(h.request).toHaveBeenLastCalledWith(
      "/companies/owned-company/budgets",
      "POST",
      {
        name: "Equipment allowance",
        departmentId: "eng",
        startDate: "2026-04-01",
        endDate: "2027-03-31",
        amountMinor: 200050,
        status: "active",
        notes: "",
      },
    );
    await press("Categories");
    await press("New expense category");
    await fill("Name", "Fictional supplies");
    await press("Create record");
    expect(h.request).toHaveBeenLastCalledWith(
      "/companies/owned-company/expense-categories",
      "POST",
      {
        name: "Fictional supplies",
        color: "#64748B",
        active: true,
        receiptRequired: true,
      },
    );
  } finally {
    await act(async () => root.unmount());
    h.work.me.role = "member";
  }
});

it("holds a typed budget, not an opened one, and lets go before the lists are read again", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  h.work.me.role = "finance";
  h.sent.mockClear();
  h.refresh.mockClear();
  const node = document.createElement("div"),
    root = createRoot(node);
  const press = (label: string) =>
    act(async () => {
      [...node.querySelectorAll("button")]
        .find((b) => b.textContent === label || b.getAttribute("aria-label") === label)!
        .click();
    });
  try {
    await act(async () => root.render(createElement(FinanceScreen)));
    await press("Finance tools");
    await press("Manage budgets and categories");
    await press("Edit budget: Prior draft");
    expect(h.typed).toBe(false);
    await act(async () => {
      const input = node.querySelector<HTMLInputElement>('input[aria-label="Budget amount (INR)"]')!;
      input.value = "5";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(h.typed).toBe(true);
    expect(h.sent).not.toHaveBeenCalled();
    await press("Save changes");
    expect(h.sent).toHaveBeenCalledOnce();
    expect(h.sent.mock.invocationCallOrder[0]).toBeLessThan(h.refresh.mock.invocationCallOrder[0]);
  } finally {
    await act(async () => root.unmount());
    h.work.me.role = "member";
  }
});
