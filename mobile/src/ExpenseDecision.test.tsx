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
vi.mock("./client", () => ({
  client: { generation: 0, endpoint: "http://127.0.0.1", request: h.request },
}));
vi.mock("./ramInput", () => ({
  useRamInput: (_form: string, _field: string, initial: string) =>
    useState(initial),
}));
vi.mock("./CaptureControl", () => ({ default: () => null }));
vi.mock("./ExpenseReceiptAssistance", () => ({ default: () => null }));
vi.mock("./IntelligenceLauncher", () => ({ default: () => null }));
vi.mock("./Media", () => ({ default: { downloadPath: vi.fn() } }));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress, disabled, selected }: any) =>
    createElement("button", { onClick: onPress, disabled, "aria-pressed": selected }, title),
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
  Pressable: ({ accessibilityLabel, accessibilityState, onPress, children }: any) =>
    createElement("button", {
      "aria-label": accessibilityLabel,
      "aria-pressed": accessibilityState.selected,
      onClick: onPress,
    }, children),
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
    act(async () => root.render(<ExpenseDecision expense={expense} onClose={close} />));
  const button = (label: string) =>
    [...node.querySelectorAll("button")].find((item) => item.textContent === label);
  const fill = async (label: string, value: string) =>
    act(async () => {
      const input = node.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  try {
    h.role = "viewer";
    await render();
    expect(node.textContent).toContain("₹1,300.50");
    expect(button("Inspect receipt: fixture.png")).toBeDefined();
    expect(button("Record external payment")).toBeUndefined();

    h.role = "finance";
    h.actor = "owner";
    await render();
    expect(button("Record external payment")).toBeUndefined();

    h.actor = "payer";
    await render();
    await fill("Paid date", "2026-10-11");
    await fill("Payment reference", "FIXTURE-17");
    await act(async () => button("UPI")!.click());
    expect(button("Record external payment")?.disabled).toBe(true);
    expect(h.request.mock.calls.filter((call) => call[1] === "POST")).toHaveLength(0);
    await act(async () => button("I reviewed this amount, date and evidence")!.click());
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
  } finally {
    await act(async () => root.unmount());
  }
});
