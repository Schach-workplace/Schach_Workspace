// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import FinanceDraftForm from "./FinanceDraftForm";
import { clearAllBusinessAttempts } from "../../shared/business/attempts";
import { clearAllDrafts } from "./conversationDrafts";
import type { NativeExpense } from "./Workspace";
const s = vi.hoisted(() => ({ w: {} as any, request: vi.fn(), typed: false, sent: vi.fn() }));
vi.mock("./features/shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    s.typed = typed;
    return s.sent;
  },
}));
vi.mock("./ExecutionControls", () => ({ NativeProjectChoice: () => null }));
vi.mock("./DeadlinePicker", () => ({
  default: ({ dateLabel, date, onChange, disabled }: any) =>
    createElement("input", {
      "aria-label": dateLabel,
      value: date,
      disabled,
      onInput: (e: any) => onChange({ date: e.target.value }),
    }),
}));
vi.mock("./Workspace", () => ({ useWorkspace: () => s.w, styles: {} }));
vi.mock("./client", () => ({
  client: { endpoint: "https://owned.test", generation: 1, request: s.request },
  NativeApiError: class extends Error {},
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Sheet: ({ children }: any) => createElement("div", {}, children),
  Action: ({ title, onPress, disabled }: any) =>
    createElement("button", { onClick: onPress, disabled }, title),
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
  TextInput: ({ value, onChangeText, accessibilityLabel, editable }: any) =>
    createElement("input", {
      "aria-label": accessibilityLabel,
      value,
      disabled: editable === false,
      onInput: (e: any) => onChangeText(e.target.value),
    }),
}));
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-10T18:30:01Z"));
  clearAllBusinessAttempts();
  clearAllDrafts();
  s.request.mockReset();
});
afterEach(() => vi.useRealTimers());

it("validates company dates, Unicode and positive amounts before saving an eligible project and task", async () => {
  s.w = {
    company: "c", foreground: true, session: { user: { id: "u" } }, refresh: vi.fn(),
    work: {
      company: { timezone: "Asia/Kolkata", currency: "INR" },
      me: { id: "u", role: "finance", departmentId: "d" },
      departments: [{ id: "d", name: "Finance" }, { id: "o", name: "Operations" }],
      expenseCategories: [{ id: "cat", name: "Paper", active: true, receiptRequired: true }],
      projects: [{ id: "p", departmentId: "d" }, { id: "ops", departmentId: "o" }],
      tasks: [
        { id: "t1", code: "JOB-01", title: "Buy supplies", departmentId: "d", projectId: "hidden" },
        { id: "t2", code: "JOB-02", title: "Buy supplies", departmentId: "d", projectId: "p" },
        { id: "t3", code: "JOB-03", title: "Office supplies", departmentId: "o", projectId: "ops" },
      ],
    },
  };
  s.request.mockResolvedValue({ id: "created" });
  const node = document.createElement("div");
  const root = createRoot(node);
  const input = (name: string, value: string) => act(async () => {
    const field = node.querySelector<HTMLInputElement>(`[aria-label="${name}"]`)!;
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const click = (name: string) => act(async () =>
    [...node.querySelectorAll("button")].find((button) => button.textContent === name)!.click());
  const save = () => click("Save expense draft");
  try {
    await act(async () => root.render(<FinanceDraftForm onClose={() => {}} onCreated={() => {}} />));
    await input("Expense title", "  ");
    await input("Vendor", "  ");
    await input("Amount (INR)", "0.00");
    await input("Expense date", "2026-10-12");
    await click("Paper");
    await save();
    expect(node.textContent).toContain("Enter an expense title.");
    await input("Expense title", "😀".repeat(240));
    await save();
    expect(node.textContent).toContain("Enter a vendor or payee.");
    await input("Vendor", "क".repeat(241));
    await save();
    expect(node.textContent).toContain("Vendor allows up to 240");
    await input("Vendor", "  Demo  ");
    await save();
    expect(node.textContent).toContain("on or before 2026-10-11 (Asia/Kolkata)");
    await input("Expense date", "2026-10-11");
    await save();
    expect(node.textContent).toContain("positive amount");
    await input("Amount (INR)", "0.01");
    await input("Receipt exception reason", "😀".repeat(11));
    await save();
    expect(node.textContent).toContain("Explain the receipt exception");
    expect(s.request).not.toHaveBeenCalled();
    await input("Receipt exception reason", "😀".repeat(12));
    await click("Link a project or task");
    expect(node.textContent).not.toContain("JOB-03");
    await click("JOB-01 · Buy supplies");
    expect(node.textContent).toContain("JOB-02");
    await click("JOB-02 · Buy supplies");
    expect(node.textContent).not.toContain("JOB-01");
    await click("Operations");
    expect(node.textContent).toContain("JOB-03");
    await click("Finance");
    expect(node.textContent).toContain("JOB-01");
    await click("JOB-02 · Buy supplies");
    await save();
    expect(s.request).toHaveBeenCalledWith("/companies/c/expenses", "POST", expect.objectContaining({
      expenseDate: "2026-10-11", amountMinor: 1, title: "😀".repeat(240), vendor: "Demo",
      receiptExceptionReason: "😀".repeat(12), taskId: "t2", projectId: "p",
    }));
  } finally {
    await act(async () => root.unmount());
  }
});

it("submits human decimal amount as a keyed exact draft and keeps frozen unknown response", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  s.w = {
    foreground: true,
    company: "c",
    session: { user: { id: "u" } },
    work: {
      company: { currency: "INR" },
      me: { id: "u", role: "founder", departmentId: "d" },
      departments: [{ id: "d", name: "Finance" }],
      expenseCategories: [{ id: "cat", name: "Materials", active: true }],
      projects: [],
      tasks: [],
    },
    refresh: vi.fn(),
  };
  s.request.mockRejectedValue(Error("Lost response"));
  const c = document.createElement("div");
  document.body.append(c);
  const root = createRoot(c);
  await act(async () =>
    root.render(
      createElement(FinanceDraftForm, {
        onClose: () => {},
        onCreated: () => {},
      }),
    ),
  );
  const input = async (label: string, value: string) =>
    act(async () => {
      const x = c.querySelector(`[aria-label="${label}"]`) as HTMLInputElement;
      x.value = value;
      x.dispatchEvent(new Event("input", { bubbles: true }));
    });
  expect(c.textContent).toContain("Purchase details");
  expect(c.textContent).toContain("Expense title");
  await input("Expense title", "Fictional supplies");
  await input("Vendor", "Demo Stationery");
  await input("Expense date", "2026-10-10");
  await input("Amount (INR)", "1300.50");
  await act(async () => {
    [...c.querySelectorAll("button")]
      .find((x) => x.textContent === "Materials")!
      .click();
  });
  await act(async () => {
    [...c.querySelectorAll("button")]
      .find((x) => x.textContent === "Save expense draft")!
      .click();
  });
  expect(s.request.mock.calls[0][2].amountMinor).toBe(130050);
  expect(s.request.mock.calls[0][2].expenseDate).toBe("2026-10-10");
  expect(s.request.mock.calls[0][2].retryKey).toBeTruthy();
  const first = s.request.mock.calls[0][2];
  await act(async () => {
    [...c.querySelectorAll("button")]
      .find((x) => x.textContent === "Retry same draft")!
      .click();
  });
  expect(s.request.mock.calls[1][2]).toEqual(first);
  await act(async () => root.unmount());
  c.remove();
});
it("requires an active replacement for archived categories and sends a versioned patch", async () => {
  s.request.mockReset().mockResolvedValue({ id: "rejected" });
  s.w = {
    company: "c",
    foreground: true,
    session: { user: { id: "u" } },
    work: {
      company: { currency: "INR" },
      me: { id: "u", role: "member", departmentId: "d" },
      departments: [{ id: "d", name: "Finance" }],
      expenseCategories: [{ id: "cat", name: "Materials", active: false }],
    },
    refresh: vi.fn(),
  };
  const expense: NativeExpense = {
    id: "rejected", version: 7, title: "Materials", description: "", status: "rejected",
    amountMinor: 931, currency: "INR", createdBy: "u", departmentId: "d", categoryId: "cat",
    vendor: "Fictional vendor", invoiceNumber: "", expenseDate: "2026-10-10", receiptExceptionReason: "", receipts: [],
  };
  const node = document.createElement("div");
  const root = createRoot(node);
  try {
    await act(async () =>
      root.render(<FinanceDraftForm expense={expense} onClose={() => {}} onCreated={() => {}} />),
    );
    expect(node.querySelector<HTMLInputElement>('[aria-label="Amount (INR)"]')?.value).toBe("9.31");
    await act(async () => {
      const vendor = node.querySelector<HTMLInputElement>('[aria-label="Vendor"]')!;
      vendor.value = "Updated fictional vendor";
      vendor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => [...node.querySelectorAll("button")].find((b) => b.textContent === "Save corrections")!.click());
    expect(s.request).not.toHaveBeenCalled();
    expect(node.textContent).toContain("Materials (archived)");
    expect(node.textContent).toContain("Ask your finance team");
    s.w.work.expenseCategories.push({ id: "new", name: "New supplies", active: true });
    await act(async () =>
      root.render(<FinanceDraftForm expense={expense} onClose={() => {}} onCreated={() => {}} />),
    );
    await act(async () => [...node.querySelectorAll("button")].find((b) => b.textContent === "New supplies")!.click());
    await act(async () => [...node.querySelectorAll("button")].find((b) => b.textContent === "Save corrections")!.click());
    expect(s.request).toHaveBeenCalledWith("/companies/c/expenses/rejected", "PATCH", expect.objectContaining({
      version: 7, categoryId: "new", amountMinor: 931, vendor: "Updated fictional vendor",
    }));
    expect(s.request.mock.calls[0][2]).not.toHaveProperty("retryKey");
  } finally {
    await act(async () => root.unmount());
  }
});
it("holds typed corrections, not an opened form or a new saved version, and lets go before it closes", async () => {
  s.sent.mockReset();
  s.request.mockReset().mockResolvedValue({ id: "saved" });
  s.w = {
    company: "c",
    foreground: true,
    session: { user: { id: "u" } },
    work: {
      company: { currency: "INR" },
      me: { id: "u", role: "member", departmentId: "d" },
      departments: [{ id: "d", name: "Finance" }],
      expenseCategories: [{ id: "cat", name: "Materials", active: true }],
    },
    refresh: vi.fn(),
  };
  const expense: NativeExpense = {
    id: "saved", version: 1, title: "Materials", description: "", status: "draft",
    amountMinor: 931, currency: "INR", createdBy: "u", departmentId: "d", categoryId: "cat",
    vendor: "Fictional vendor", invoiceNumber: "", expenseDate: "2026-10-10", receiptExceptionReason: "", receipts: [],
  };
  const created = vi.fn();
  const node = document.createElement("div");
  const root = createRoot(node);
  const show = (version: number) =>
    act(async () =>
      root.render(<FinanceDraftForm expense={{ ...expense, version }} onClose={() => {}} onCreated={created} />),
    );
  try {
    await show(1);
    expect(s.typed).toBe(false);
    await show(2);
    expect(s.typed).toBe(false);
    await show(1);
    await act(async () => {
      const vendor = node.querySelector<HTMLInputElement>('[aria-label="Vendor"]')!;
      vendor.value = "Other vendor";
      vendor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(s.typed).toBe(true);
    expect(s.sent).not.toHaveBeenCalled();
    await act(async () => [...node.querySelectorAll("button")].find((b) => b.textContent === "Save corrections")!.click());
    expect(created).toHaveBeenCalledOnce();
    expect(s.sent.mock.invocationCallOrder[0]).toBeLessThan(created.mock.invocationCallOrder[0]);
  } finally {
    await act(async () => root.unmount());
  }
});
