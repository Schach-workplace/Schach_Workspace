// @vitest-environment happy-dom
// M2-T05: a refused receipt, statement or suggestion leaves the open sheet, and typed text is held (M2-T06).
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ExpenseReceiptAssistance from "./ExpenseReceiptAssistance";
import FinanceDuplicateReview from "./FinanceDuplicateReview";
import FinanceReceiptReview from "./FinanceReceiptReview";
import FinanceReconciliation from "./FinanceReconciliation";
import FinanceStatementReview from "./FinanceStatementReview";
import { clearAllDrafts } from "./conversationDrafts";
import { clearAllBusinessAttempts } from "../../shared/business/attempts";
const gone = "This is not available any more.";
const h = vi.hoisted(() => ({
  w: {} as any,
  fail: 0,
  answer: (_path: string, _method: string): unknown => ({}),
  typed: false,
  sent: vi.fn(),
}));
vi.mock("./features/shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    h.typed = typed;
    return h.sent;
  },
}));
vi.mock("./Workspace", () => ({ useWorkspace: () => h.w, styles: {} }));
vi.mock("./client", () => {
  class NativeApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return {
    NativeApiError,
    client: {
      endpoint: "https://owned.test",
      generation: 1,
      request: async (path: string, method = "GET") => {
        if (h.fail) throw new NativeApiError(h.fail, "refused", "Server words");
        return h.answer(path, method);
      },
    },
  };
});
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-router", () => ({ router: { push: vi.fn() } }));
vi.mock("./ExecutionControls", () => ({ NativeProjectChoice: () => null }));
vi.mock("./StatementFileExport", () => ({ default: () => null }));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Sheet: ({ children }: any) => createElement("section", {}, children),
  Action: ({ title, onPress, disabled }: any) =>
    createElement("button", { onClick: onPress, disabled }, title),
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
  TextInput: ({ accessibilityLabel, value, editable, onChangeText }: any) =>
    createElement("input", {
      "aria-label": accessibilityLabel,
      value,
      disabled: editable === false,
      onInput: (e: any) => onChangeText(e.target.value),
    }),
  FlatList: ({ data, renderItem, ListHeaderComponent, ListFooterComponent }: any) =>
    createElement(
      "div",
      {},
      ListHeaderComponent,
      data.map((item: any, index: number) =>
        createElement("div", { key: index }, renderItem({ item })),
      ),
      ListFooterComponent,
    ),
}));
let node: HTMLDivElement, root: Root;
const wait = () => new Promise((resolve) => setTimeout(resolve, 0));
const show = (page: ReactNode) =>
  act(async () => {
    root.render(page);
    await wait();
  });
/** The app reads the open record again, and the server answers with this status. */
const readAgain = (page: ReactNode, status: number) => {
  h.fail = status;
  h.w.recordEpoch++;
  return show(page);
};
const button = (title: string) =>
  [...node.querySelectorAll("button")].find((b) => b.textContent === title)!;
const press = (title: string) =>
  act(async () => {
    button(title).click();
    await wait();
  });
const fill = (label: string, value: string) =>
  act(async () => {
    const input = node.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  clearAllDrafts();
  clearAllBusinessAttempts();
  h.fail = 0;
  h.sent.mockReset();
  h.w = {
    company: "co",
    foreground: true,
    policyEpoch: 0,
    recordEpoch: 0,
    session: { user: { id: "actor" } },
    refresh: vi.fn(async () => {}),
    setError: vi.fn(),
    work: {
      readBasis: "basis",
      me: { id: "actor", role: "finance", departmentId: "d" },
      company: { currency: "INR", timezone: "Asia/Kolkata" },
      departments: [{ id: "d", name: "Finance" }],
      expenseCategories: [{ id: "cat", name: "Paper", active: true }],
      people: [{ id: "reader", name: "Fictional reader" }],
      expenses: [],
      tasks: [],
      projects: [],
    },
  };
  node = document.createElement("div");
  root = createRoot(node);
});
afterEach(() => act(async () => root.unmount()));

const receipt = {
  job: { id: "job", status: "completed", sourceKind: "intake", sourceId: "s", destinationDepartmentId: "d" },
  result: {
    revision: 1, engine: "local", engineVersion: "1", language: "en",
    candidates: { fields: { vendor: ["Fictional vendor"] }, unresolved: [] },
  },
};
async function reviewReceipt(page: ReactNode) {
  h.answer = (path) =>
    path.endsWith("/accept-preview")
      ? { audienceUserIds: ["reader"], evidenceNotice: "Fictional notice" }
      : path.endsWith("/accept")
        ? { id: "created" }
        : receipt;
  await show(page);
  expect(h.typed).toBe(false);
  await press("Use vendor: Fictional vendor");
  await fill("Reviewed title", "Fictional supplies");
  await fill("Reviewed expenseDate", "2026-10-10");
  await fill("Reviewed amount", "13.50");
  await press("Finance");
  await press("Paper");
  await press("Review exact draft and evidence audience");
  expect(node.textContent).toContain("Fictional reader");
  expect(h.typed).toBe(true);
}

it("drops the reviewed receipt, its audience and the typed fields when the receipt is refused", async () => {
  const page = () => <FinanceReceiptReview jobId="job" onClose={() => {}} onCreated={() => {}} />;
  await reviewReceipt(page());
  await readAgain(page(), 403);
  expect(node.textContent).not.toContain("Fictional");
  expect(node.textContent).toContain(gone);
  expect(node.textContent).not.toContain("Server words");
  expect(node.querySelector<HTMLInputElement>('[aria-label="Reviewed title"]')!.value).toBe("");
  // The reviewed copy does not come back by itself
  await readAgain(page(), 0);
  expect(node.textContent).not.toContain("Fictional reader");
  expect(node.textContent).not.toContain(gone);
});

it("keeps the typed receipt fields when the server is away, and lets go after the draft was created", async () => {
  const created = vi.fn();
  const page = () => <FinanceReceiptReview jobId="job" onClose={() => {}} onCreated={created} />;
  await reviewReceipt(page());
  await readAgain(page(), 503);
  expect(node.querySelector<HTMLInputElement>('[aria-label="Reviewed title"]')!.value).toBe("Fictional supplies");
  expect(node.textContent).not.toContain(gone);
  await readAgain(page(), 0);
  await press("I confirm this reviewed draft and audience");
  await press("Create reviewed draft");
  expect(created).toHaveBeenCalledWith("created");
  expect(h.sent.mock.invocationCallOrder[0]).toBeLessThan(created.mock.invocationCallOrder[0]);
  expect(h.typed).toBe(false);
});

it("closes the receipt review when its expense is refused", async () => {
  const page = () => <ExpenseReceiptAssistance expenseId="e" receiptId="r" />;
  h.answer = (path) =>
    path.endsWith("/expenses/e")
      ? { expense: { id: "e", version: 1, receipts: [{ id: "r" }] } }
      : path.endsWith("/finance/receipt-extractions")
        ? { id: "job" }
        : receipt;
  await show(page());
  await press("Finance");
  await press("Use local extraction and review all candidates");
  await press("Extract assessed receipt");
  expect(node.textContent).toContain("Fictional vendor");
  await readAgain(page(), 404);
  expect(node.querySelector("section")).toBeNull();
  expect(node.textContent).toContain(gone);
});

it("drops the statement mapping when the intake is refused", async () => {
  const page = () => <FinanceStatementReview intakeId="intake" onClose={() => {}} onImported={() => {}} />;
  h.answer = () => ({ id: "intake", state: "clean", version: 1 });
  await show(page());
  expect(h.typed).toBe(false);
  await fill("Date column (file column 1–32)", "4");
  expect(h.typed).toBe(true);
  await readAgain(page(), 404);
  expect(h.typed).toBe(false);
  expect(node.textContent).toContain(gone);
});

it("drops the bank records and the open decision when the reconciliation is refused", async () => {
  const page = () => <FinanceReconciliation onClose={() => {}} />;
  h.answer = (path) =>
    path.endsWith("/statement-imports")
      ? { items: [] }
      : path.includes("/finance/reconciliation?")
        ? {
            items: [
              {
                row: { id: "row", importId: "i", version: 1, recordOrdinal: 7, bookedDate: "2026-10-10",
                  signedAmountMinor: -130050, currency: "INR", reference: "Fictional reference" },
                suggestions: [], suggestionBasis: "b", history: [],
              },
            ],
            unallocatedExpenses: [],
            allocations: [],
          }
        : {};
  await show(page());
  await press("Review record");
  expect(h.typed).toBe(false);
  expect(node.textContent).toContain("Fictional reference");
  await fill("Accounting review reason", "Checked with the bank");
  expect(h.typed).toBe(true);
  await readAgain(page(), 404);
  expect(node.textContent).not.toContain("Fictional reference");
  expect(node.textContent).not.toContain("1,300.50");
  expect(node.textContent).toContain(gone);
  await readAgain(page(), 0);
  await press("Record discrepancy / dismiss suggestion");
  expect(h.sent).toHaveBeenCalledOnce();
  expect(node.textContent).not.toContain("Fictional reference");
});

it("drops the suggestions and the typed reason when the duplicate is refused", async () => {
  const page = () => <FinanceDuplicateReview initialCandidate="c" onClose={() => {}} />;
  const duplicate = { id: "c", sourceId: "x", comparedExpenseId: "y", reason: "same_fictional_vendor", version: 1 };
  h.answer = (path) => (path.endsWith("/duplicate-candidates") ? { items: [duplicate] } : duplicate);
  await show(page());
  expect(h.typed).toBe(false);
  await fill("Duplicate dismissal reason", "Two different deliveries");
  expect(h.typed).toBe(true);
  await readAgain(page(), 404);
  expect(node.textContent).not.toContain("same fictional vendor");
  expect(node.textContent).toContain(gone);
  await readAgain(page(), 0);
  expect(node.querySelector<HTMLInputElement>('[aria-label="Duplicate dismissal reason"]')!.value).toBe("");
  await fill("Duplicate dismissal reason", "Two different deliveries");
  await press("Dismiss reviewed false positive");
  expect(h.sent).toHaveBeenCalledOnce();
});
