// @vitest-environment happy-dom
// C-FIN-06, the part of the duplicates: four reasons in simple words, both expenses, and a reason for "Not a duplicate".
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import { clearAllDrafts } from "../../../../../shared/communication/drafts";
import { NativeApiError } from "../../../client";
import { duplicateReason, DuplicatesScreen } from "./DuplicatesScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  typed: false, // the page asks before it closes
  letGo: vi.fn(),
  server: {} as Record<string, (body?: any) => unknown>,
  request: vi.fn(),
  say: vi.fn(),
  router: { push: vi.fn() },
}));
vi.mock("expo-router", () => ({ router: env.router }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("expo-file-system", () => ({ File: class {} }));
vi.mock("../../../client", () => ({
  client: { endpoint: "https://fixture.test", token: "t", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../../capture", () => ({}));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    env.typed = typed;
    return env.letGo;
  },
}));
vi.mock("../../shell/PageFrame", () => ({
  PageFrame: ({ title, strip, children }: any) => createElement("main", {}, createElement("h1", {}, title), children, strip),
}));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../../ui/icons", () => {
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
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true, announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const expense = (id: string, title: string, version: number, invoiceNumber: string) => ({
  id, title, version, invoiceNumber, amountMinor: 1_250_000, currency: "INR", vendor: "Sample Steel", expenseDate: "2026-12-21",
  createdBy: "me", receipts: [],
});
const pair = {
  id: "p1", sourceKind: "expense", sourceId: "e1", sourceVersion: 1, comparedExpenseId: "e2", comparedVersion: 2,
  reason: "same_vendor_amount_date", state: "open", version: 3,
};
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  clearAllDrafts();
  clearAllBusinessAttempts();
  env.server = {
    "GET /finance/duplicate-candidates": () => ({ items: [pair] }),
    "GET /finance/duplicate-candidates/p1": () => pair,
    "POST /finance/duplicate-candidates/p1/dismiss": () => ({ ok: true }),
  };
  env.request.mockImplementation(async (path: string, method = "GET", body?: unknown) => {
    const key = `${method} ${path.replace("/companies/c", "").split("?")[0]}`;
    const answer = env.server[key];
    if (!answer) throw new Error(`The test has no answer for ${key}`);
    return structuredClone(await answer(body));
  });
  const me = { id: "me", name: "Priya Menon", role: "finance", departmentId: "x", memberAccessEpoch: 1, managerId: "" };
  env.w = {
    company: "c", foreground: true, policyEpoch: 1, recordEpoch: 0, attentionEpoch: 0, executionEpoch: 0,
    session: { user: { id: "me" } }, refresh: vi.fn(async () => {}),
    work: {
      company: { id: "c", timezone: "Asia/Kolkata", currency: "INR" }, me, people: [me],
      expenses: [expense("e1", "Steel plates", 1, "A-1"), expense("e2", "Plates of steel", 2, "A-2")],
    },
  };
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
    await vi.advanceTimersByTimeAsync(500);
  });
const show = (candidateId?: string) =>
  settle(() => root.render(<DuplicatesScreen work={env.w.work} candidateId={candidateId} />));
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label));
const press = (label: string) =>
  settle(() => {
    const button = all(label).filter((one) => one.closest('[role="dialog"]')).at(-1) ?? all(label).at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const write = (label: string, words: string) =>
  settle(() => {
    const field = all(label).at(-1) as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const sent = (path: string) =>
  env.request.mock.calls
    .filter(([to, method]) => method === "POST" && to === "/companies/c/finance/duplicate-candidates" + path)
    .map(([, , body]) => body);
const text = () => host.textContent ?? "";

it("has four reasons in simple words", () => {
  const words = ["exact_vendor_invoice", "same_receipt_content", "near_invoice", "same_vendor_amount_date"].map(duplicateReason);
  expect(new Set(words).size).toBe(4);
  for (const one of words) expect(one).not.toContain("_");
});

it("shows both expenses and says which values are different", async () => {
  await show("p1");
  expect(text()).toContain("Same vendor, amount and date");
  expect(all("Open expense")).toHaveLength(2);
  expect(all("Invoice, A-1, different")).toHaveLength(1);
  expect(all("Invoice, A-2, different")).toHaveLength(1);
  expect(all("Vendor, Sample Steel").map((one) => one.getAttribute("aria-label"))).toEqual([
    "Vendor, Sample Steel", "Vendor, Sample Steel",
  ]);
});

it("needs a reason of 12 characters, and then goes back to the list", async () => {
  await show("p1");
  await press("Not a duplicate");
  await press("Not a duplicate");
  expect(text()).toContain("Write a reason of 12 characters or more.");
  await write("Why are they not the same?", "too short");
  await press("Not a duplicate");
  expect(sent("/p1/dismiss")).toEqual([]);
  await write("Why are they not the same?", "Two separate orders");
  expect(env.typed).toBe(true);
  expect(env.letGo).not.toHaveBeenCalled();
  env.server["GET /finance/duplicate-candidates"] = () => ({ items: [] });
  await press("Not a duplicate");
  expect(sent("/p1/dismiss")).toEqual([{ expectedVersion: 3, reason: "Two separate orders", retryKey: "key" }]);
  expect(env.letGo).toHaveBeenCalledOnce();
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "done", title: "Not a duplicate" }));
  expect(text()).toContain("Nothing found");
});

it("says it when the pair is gone, and leads to the list", async () => {
  env.server["GET /finance/duplicate-candidates/p1"] = () => {
    throw new NativeApiError(404, "not_found", "Not found");
  };
  await show("p1");
  expect(text()).toContain("This is not available any more.");
  expect(text()).not.toContain("Steel plates");
  await press("Look at the list");
  expect(text()).toContain("Steel plates and Plates of steel");
});

it("forgets the typed reason when the pair is refused", async () => {
  await show("p1");
  await press("Not a duplicate");
  await write("Why are they not the same?", "Two separate orders");
  const works = env.server["GET /finance/duplicate-candidates/p1"];
  env.server["GET /finance/duplicate-candidates/p1"] = () => {
    throw new NativeApiError(404, "not_found", "Not found");
  };
  env.w = { ...env.w, recordEpoch: 1 };
  await show("p1");
  expect(text()).not.toContain("Two separate orders");
  env.server["GET /finance/duplicate-candidates/p1"] = works;
  env.w = { ...env.w, recordEpoch: 2 };
  await show("p1");
  if (!all("Why are they not the same?").length) await press("Not a duplicate");
  expect((all("Why are they not the same?").at(-1) as HTMLTextAreaElement).value).toBe("");
});

it("checks one expense, and goes on with the rest of a large company", async () => {
  env.server["POST /finance/duplicate-candidates/review"] = ({ comparisonCursor }) => ({
    nextComparisonCursor: comparisonCursor ? "" : "more",
  });
  await show();
  await press("Check an expense");
  await press("Steel plates");
  await press("Compare more");
  expect(sent("/review")).toEqual([
    { sourceKind: "expense", sourceId: "e1", expectedVersion: 1, retryKey: "key" },
    { sourceKind: "expense", sourceId: "e1", expectedVersion: 1, comparisonCursor: "more", retryKey: "key" },
  ]);
  expect(all("Compare more")).toHaveLength(0);
});

it("says that the list did not load", async () => {
  const works = env.server["GET /finance/duplicate-candidates"];
  env.server["GET /finance/duplicate-candidates"] = () => {
    throw new NativeApiError(500, "internal", "No");
  };
  await show();
  expect(text()).toContain("The list did not load");
  env.server["GET /finance/duplicate-candidates"] = works;
  await press("Try again");
  expect(text()).toContain("Steel plates and Plates of steel");
});
