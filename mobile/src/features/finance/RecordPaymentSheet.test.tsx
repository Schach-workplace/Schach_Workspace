// @vitest-environment happy-dom
// C-FIN-04: the red text stands at the right field, and nothing is saved before everything is there.
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Payment } from "../expenses/expenseRules";
import { RecordPaymentSheet } from "./RecordPaymentSheet";

vi.mock("../../ui/Message", () => ({ useMessage: () => vi.fn(), MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const Icon = () => null;
  return { icons: new Proxy({}, { get: () => Icon }) };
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
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const NOTHING: Payment = { paidDate: "", paymentMethod: "", paymentReference: "" };
const FULL: Payment = { paidDate: "2026-12-24", paymentMethod: "cash", paymentReference: "Bill 7" };
const save = vi.fn();
let root: Root;
let host: HTMLElement;

function Page({ start, refused }: { start: Payment; refused?: Partial<Payment> }) {
  const [payment, setPayment] = useState(start);
  return (
    <RecordPaymentSheet
      open
      amount="₹12,500.00"
      about="Sample Safety Academy, for Manufacturing"
      expenseDate="2026-12-23"
      zone="Asia/Kolkata"
      payment={payment}
      onPayment={(part) => setPayment((old) => ({ ...old, ...part }))}
      busy={false}
      refused={refused}
      onSave={() => save(payment)}
      onClose={() => {}}
    />
  );
}
const settle = (step: () => void = () => {}) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(500);
  });
const open = (start: Payment, refused?: Partial<Payment>) =>
  settle(() => root.render(<Page start={start} refused={refused} />));
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label));
const press = (label: string) =>
  settle(() => {
    const button = all(label).at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const alerts = () => [...host.querySelectorAll('[role="alert"]')].map((one) => one.textContent);
const TICK = "I reviewed this amount";

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  save.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("the payment sheet", () => {
  it("chooses nothing by itself, and says at each field what is missing", async () => {
    await open(NOTHING);
    expect(alerts()).toEqual([]);
    await press("Save payment");
    expect(save).not.toHaveBeenCalled();
    expect(alerts()).toEqual(
      expect.arrayContaining([
        "Choose the day of the payment.",
        "Choose how it was paid.",
        "Write the reference of the payment.",
      ]),
    );
    expect(all("Reference, required, Write the reference of the payment.")).toHaveLength(1);
    expect(all("How, required, Choose how it was paid.")).toHaveLength(1);
  });

  it("takes the red text away as soon as the field is right", async () => {
    await open({ ...FULL, paymentMethod: "" });
    await press("Save payment");
    expect(all("How, required, Choose how it was paid.")).toHaveLength(1);
    await press("Bank transfer");
    expect(all("How, required, Choose how it was paid.")).toEqual([]);
  });

  it("offers no day before the expense or after today", async () => {
    await open(NOTHING);
    expect(all("Today, ")).toHaveLength(1);
    expect(all("Yesterday, ")).toHaveLength(1);
    expect(all("Tuesday, ")).toEqual([]); // 22 December, one day before the expense
  });

  it("refuses a day that was typed before the expense was changed", async () => {
    await open({ ...FULL, paidDate: "2026-12-20" });
    await press(TICK);
    await press("Save payment");
    expect(save).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Choose a day from the day of the expense to today.");
  });

  it("needs the tick, then saves once", async () => {
    await open(FULL);
    await press("Save payment");
    expect(save).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Tick the box to say you reviewed it.");
    await press(TICK);
    await press("Save payment");
    expect(save).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith(FULL);
  });

  it("shows what the server refused at its field", async () => {
    await open(FULL, { paymentReference: "Write the reference again." });
    expect(all("Reference, required, Write the reference again.")).toHaveLength(1);
  });
});
