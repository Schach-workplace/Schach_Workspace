// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import ExpenseDecision from "./ExpenseDecision";
import type { NativeExpense } from "./Workspace";

const h = vi.hoisted(() => ({
  request: vi.fn(),
  refresh: vi.fn(async () => {}),
  setError: vi.fn(),
  role: "finance",
  actor: "payer",
  confirm: vi.fn(async () => false),
  typed: false,
  sent: vi.fn(),
}));
vi.mock("./features/shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    h.typed = typed;
    return h.sent;
  },
}));
vi.mock("./Workspace", () => ({
  useWorkspace: () => ({
    company: "company",
    foreground: true,
    session: { user: { id: h.actor } },
    work: {
      me: { role: h.role, id: h.actor, departmentId: "finance" },
      company: { timezone: "Asia/Kolkata" },
    },
    refresh: h.refresh,
    setError: h.setError,
  }),
}));
// The hooks in features/expenses read the same workspace from its new place.
vi.mock("./features/shell/WorkspaceProvider", async () => ({
  useWorkspace: (await import("./Workspace")).useWorkspace,
}));
vi.mock("./client", () => ({
  client: { generation: 0, endpoint: "http://127.0.0.1", request: h.request },
}));
vi.mock("./ramInput", () => ({
  useRamInput: (_form: string, _field: string, initial: string) =>
    useState(initial),
}));
vi.mock("./CaptureControl", () => ({ default: () => null }));
vi.mock("./confirmAction", () => ({ confirmAction: h.confirm }));
vi.mock("./ExpenseReceiptAssistance", () => ({ default: () => null }));
vi.mock("./FinanceDraftForm", () => ({ default: () => null }));
vi.mock("./IntelligenceLauncher", () => ({ default: () => null }));
vi.mock("./Media", () => ({ default: { downloadPath: vi.fn() } }));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress, disabled, selected }: any) =>
    createElement(
      "button",
      { onClick: onPress, disabled, "aria-pressed": selected },
      title,
    ),
}));
vi.mock("./DeadlinePicker", () => ({
  default: ({ dateLabel, date, onChange }: any) =>
    createElement("input", {
      "aria-label": dateLabel,
      value: date,
      onInput: (e: any) => onChange({ date: e.target.value }),
    }),
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
  TextInput: ({ accessibilityLabel, onChangeText, value }: any) =>
    createElement("input", {
      "aria-label": accessibilityLabel,
      value,
      onInput: (e: any) => onChangeText(e.target.value),
    }),
  Pressable: ({
    accessibilityLabel,
    accessibilityState,
    onPress,
    children,
  }: any) =>
    createElement(
      "button",
      {
        "aria-label": accessibilityLabel,
        "aria-pressed": accessibilityState.selected,
        onClick: onPress,
      },
      children,
    ),
}));

it("shows exact expense details and records only a confirmed external payment from an eligible actor", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const expense: NativeExpense = {
    id: "owned-expense",
    version: 3,
    title: "Fictional equipment",
    description: "Gloves",
    status: "approved",
    amountMinor: 130050,
    currency: "INR",
    createdBy: "owner",
    departmentId: "finance",
    vendor: "Fictional vendor",
    invoiceNumber: "F-7",
    expenseDate: "2026-10-10",
    receiptExceptionReason: "",
    receipts: [{ id: "fixture-receipt", fileName: "fixture.png" }],
  };
  h.request.mockImplementation(async (_path, method) =>
    method === "POST" ? {} : { expense },
  );
  const node = document.createElement("div");
  const root = createRoot(node);
  const close = vi.fn();
  const render = () =>
    act(async () =>
      root.render(<ExpenseDecision expense={expense} onClose={close} />),
    );
  const button = (label: string) =>
    [...node.querySelectorAll("button")].find(
      (item) => item.textContent === label,
    );
  const fill = async (label: string, value: string) =>
    act(async () => {
      const input = node.querySelector<HTMLInputElement>(
        `[aria-label="${label}"]`,
      )!;
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  try {
    h.role = "viewer";
    await render();
    expect(node.textContent).toContain("₹1,300.50");
    expect(button("Inspect receipt: fixture.png")).toBeDefined();
    expect(button("Record external payment")).toBeUndefined();
    expect(button("Void this expense")).toBeUndefined();

    h.role = "finance";
    h.actor = "owner";
    await render();
    expect(button("Record external payment")).toBeUndefined();
    expect(button("Void this expense")).toBeUndefined();

    h.actor = "payer";
    await render();
    expect(button("Void this expense")?.disabled).toBe(true);
    await fill("Paid date", "2026-10-11");
    await fill("Payment reference", "FIXTURE-17");
    await act(async () => button("UPI")!.click());
    expect(button("Record external payment")?.disabled).toBe(true);
    expect(
      h.request.mock.calls.filter((call) => call[1] === "POST"),
    ).toHaveLength(0);
    await act(async () =>
      button("I reviewed this amount, date and evidence")!.click(),
    );
    await act(async () => button("Record external payment")!.click());
    expect(h.request).toHaveBeenCalledWith(
      "/companies/company/expenses/owned-expense/transition",
      "POST",
      {
        version: 3,
        action: "pay",
        note: "",
        overrideReason: "",
        paidDate: "2026-10-11",
        paymentMethod: "upi",
        paymentReference: "FIXTURE-17",
      },
    );
    expect(close).toHaveBeenCalledOnce();
    expect(h.refresh).toHaveBeenCalledWith("finance");
    const unpaid = { ...expense, id: "unpaid-expense" };
    h.request.mockImplementation(async (_path, method) =>
      method === "POST" ? {} : { expense: unpaid },
    );
    await act(async () =>
      root.render(<ExpenseDecision key={unpaid.id} expense={unpaid} onClose={close} />),
    );
    await fill("Financial decision note", "Duplicate supplier invoice");
    expect(button("Void this expense")?.disabled).toBe(true);
    await act(async () => button("I reviewed this amount, date and evidence")!.click());
    expect(button("Void this expense")?.disabled).toBe(false);
    await act(async () => button("Void this expense")!.click());
    expect(h.request).toHaveBeenCalledWith(
      "/companies/company/expenses/unpaid-expense/transition",
      "POST",
      { version: 3, action: "void", note: "Duplicate supplier invoice", overrideReason: "" },
    );
  } finally {
    await act(async () => root.unmount());
  }
});

it("shows recorded approval and payment details and restricts receipt removal to a confirmed draft", async () => {
  h.request.mockReset();
  h.confirm.mockReset();
  h.role = "finance";
  h.actor = "payer";
  let expense: NativeExpense = {
    id: "expense",
    code: "EXP-0010",
    title: "Fictional prepaid supplies",
    description: "Fictional record",
    amountMinor: 700,
    currency: "INR",
    createdBy: "owner",
    departmentId: "finance",
    status: "paid",
    version: 5,
    vendor: "Fixture vendor",
    invoiceNumber: "LOCAL-10",
    expenseDate: "2026-10-01",
    receiptExceptionReason: "",
    reviewedBy: "reviewer",
    reviewNote: "Verified",
    paidBy: "payer",
    paidDate: "2026-10-02",
    paymentMethod: "cash",
    paymentReference: "QA-PAID-10",
    receipts: [{ id: "receipt", fileName: "fixture.png" }],
  };
  h.request.mockImplementation(async (_path, method) => {
    if (method === "DELETE") {
      expense = { ...expense, receipts: [] };
      return {};
    }
    return {
      expense,
      people: [
        { id: "reviewer", name: "Fixture reviewer" },
        { id: "payer", name: "Fixture finance" },
      ],
      financeEvents: [
        {
          id: "event",
          userId: "payer",
          action: "payment_recorded",
          detail: "Fixture payment",
          createdAt: "2026-10-02T05:30:00Z",
        },
      ],
    };
  });
  const node = document.createElement("div");
  const root = createRoot(node);
  const render = () =>
    act(async () =>
      root.render(<ExpenseDecision expense={expense} onClose={() => {}} />),
    );
  const button = (label: string) =>
    [...node.querySelectorAll("button")].find(
      (item) => item.textContent === label,
    );
  try {
    await render();
    expect(node.textContent).toContain("Approved by Fixture reviewer");
    expect(node.textContent).toContain("QA-PAID-10");
    expect(node.textContent).toContain("Recorded by Fixture finance");
    await act(async () => button("Show expense history")!.click());
    expect(node.textContent).toContain("Fixture payment");
    expect(button("Remove receipt")).toBeUndefined();
    expense = { ...expense, status: "draft", version: 6 };
    await render();
    h.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await act(async () => button("Remove receipt")!.click());
    expect(h.request.mock.calls.some((call) => call[1] === "DELETE")).toBe(
      false,
    );
    await act(async () => button("Remove receipt")!.click());
    expect(h.request).toHaveBeenCalledWith(
      "/companies/company/expenses/expense/receipts/receipt",
      "DELETE",
    );
    expect(button("Inspect receipt: fixture.png")).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
  }
});

it.each([403, 404])("shows nothing of an expense when a decision is refused with %i and it cannot be read any more", async (status) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  h.request.mockReset();
  h.role = "finance";
  h.actor = "payer";
  const expense: NativeExpense = {
    id: "gone-expense", version: 3, title: "Fictional equipment", description: "", status: "approved",
    amountMinor: 130050, currency: "INR", createdBy: "owner", departmentId: "finance", vendor: "Fictional vendor",
    invoiceNumber: "", expenseDate: "2026-10-10", receiptExceptionReason: "", receipts: [],
  };
  let gone = false;
  h.request.mockImplementation(async (_path, method) => {
    if (method === "POST") gone = true;
    if (gone) throw Object.assign(new Error("Refused"), { status });
    return { expense };
  });
  const node = document.createElement("div");
  const root = createRoot(node);
  const press = (label: string) =>
    act(async () => [...node.querySelectorAll("button")].find((item) => item.textContent === label)!.click());
  try {
    await act(async () => root.render(<ExpenseDecision expense={expense} onClose={() => {}} />));
    await act(async () => {
      const note = node.querySelector<HTMLInputElement>('[aria-label="Financial decision note"]')!;
      note.value = "Duplicate supplier invoice";
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(node.textContent).toContain("₹1,300.50");
    await press("I reviewed this amount, date and evidence");
    await press("Void this expense");
    expect(node.textContent).not.toContain("₹1,300.50");
    expect(node.textContent).not.toContain("Fictional");
    expect(h.request.mock.calls.filter((call) => call[1] === "POST")).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
  }
});

it("holds a typed decision note, not an opened expense, and lets go before it closes", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  h.request.mockReset();
  h.sent.mockReset();
  h.role = "finance";
  h.actor = "payer";
  const expense: NativeExpense = {
    id: "typed-expense", version: 3, title: "Fictional equipment", description: "", status: "approved",
    amountMinor: 700, currency: "INR", createdBy: "owner", departmentId: "finance", vendor: "Fictional vendor",
    invoiceNumber: "", expenseDate: "2026-10-10", receiptExceptionReason: "", receipts: [],
  };
  h.request.mockImplementation(async (_path, method) => (method === "POST" ? {} : { expense }));
  const close = vi.fn();
  const node = document.createElement("div");
  const root = createRoot(node);
  const press = (label: string) =>
    act(async () => [...node.querySelectorAll("button")].find((item) => item.textContent === label)!.click());
  try {
    await act(async () => root.render(<ExpenseDecision expense={expense} onClose={close} />));
    expect(node.textContent).toContain("Fictional equipment");
    expect(h.typed).toBe(false);
    await act(async () => {
      const note = node.querySelector<HTMLInputElement>('[aria-label="Financial decision note"]')!;
      note.value = "Duplicate supplier invoice";
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(h.typed).toBe(true);
    await press("I reviewed this amount, date and evidence");
    await press("Void this expense");
    expect(close).toHaveBeenCalledOnce();
    expect(h.sent.mock.invocationCallOrder[0]).toBeLessThan(close.mock.invocationCallOrder[0]);
    expect(h.typed).toBe(false);
  } finally {
    await act(async () => root.unmount());
  }
});
