// @vitest-environment happy-dom
// C-FIN-08: the sheet and the content of both files. Has the cases of src/FinanceFileParity.test.tsx for the full list.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { detailedLedgerCsv } from "../../../../../shared/finance/ledgerCsv";
import { filterLedger, type LedgerFilters } from "../../../ledgerFilters";
import type { AppMessage } from "../../shell/messages";
import type { NativeExpense } from "../../shell/workspaceTypes";
import { ExportExpensesSheet } from "./ExportExpensesSheet";

const env = vi.hoisted(() => ({
  client: { generation: 1, request: vi.fn() },
  w: {} as any,
  say: vi.fn(),
  share: vi.fn(),
  permitted: true,
  close: vi.fn(),
}));
vi.mock("../../../client", () => ({ client: env.client }));
vi.mock("../../../execution", () => ({ useExecutionGuard: () => () => () => env.permitted }));
vi.mock("../../../shareDocument", () => ({ shareDocument: env.share }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../../ui/icons", () => {
  const Icon = () => null;
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ open, children, actions, error }: {
    open: boolean; children?: ReactNode; actions?: ReactNode; error?: string;
  }) =>
    open ? (
      <section role="dialog">
        {children}
        {error}
        {actions}
      </section>
    ) : null,
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return { ...web, Platform: { ...web.Platform, OS: "android" } };
});

const expense: NativeExpense = {
  id: "one", code: "EXP-1", version: 1, title: "=QA formula",
  description: "Verified synthetic work", status: "approved", amountMinor: 121099,
  currency: "INR", createdBy: "member", departmentId: "eng", receipts: [],
  vendor: 'Local "fixture"', invoiceNumber: "INV-7", expenseDate: "2026-12-15",
  receiptExceptionReason: "Reviewed fixture", reviewNote: "Independent approval",
  paymentReference: "SYNTHETIC-REF",
};
const many = (rows: number) => Array.from({ length: rows }, (_, at) => ({ ...expense, id: `e${at}` }));
const filters: LedgerFilters = {
  personal: false, status: "all", year: "2026", category: "", project: "", creator: "member", search: "verified",
};
const work = {
  readBasis: "basis",
  me: { id: "approver", role: "finance", departmentId: "eng", managerId: "", memberAccessEpoch: 1 },
  company: { id: "test", currency: "INR", fiscalYearStartMonth: 4, timezone: "UTC" },
  financeScope: "company",
  departments: [{ id: "eng", name: "Engineering" }],
  people: [{ id: "member", name: "Fictional employee" }],
  expenseCategories: [],
  expenses: [expense],
  tasks: [],
};
const shortRow = ({ id, version, code, title, expenseDate, currency, amountMinor, status }: NativeExpense) => ({
  id, version, code, title, expenseDate, currency, status, amountMinor: String(amountMinor),
});
const HEAD = '"Expense code","Title","Expense date","Currency","Amount (minor units)","Status"\r\n';
const TICK = "I checked who will get this";

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T06:00:00Z") });
  vi.clearAllMocks();
  env.client.generation = 1;
  env.client.request.mockReset();
  env.share.mockReset().mockResolvedValue(undefined);
  env.permitted = true;
  env.w = { company: "test", work, session: { user: { id: "approver" } }, refresh: vi.fn(async () => {}) };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = (rows: NativeExpense[]) =>
  act(async () => root.render(<ExportExpensesSheet open onClose={env.close} rows={rows} filters={filters} />));
const find = (label: string) => {
  const all = [...host.querySelectorAll<HTMLElement>("[aria-label]")];
  return (
    all.find((one) => one.getAttribute("aria-label") === label) ??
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
const said = () => env.say.mock.calls.at(-1)?.[0] as AppMessage;
const ledger = (expenses: NativeExpense[], change: object = {}) =>
  env.client.request.mockImplementation(async (path: string) =>
    path.endsWith("/bootstrap") ? { ...work, ...change } : { expenses, hasMore: false },
  );

it("shares the short list only after the tick", async () => {
  env.client.request.mockResolvedValue({ rows: [shortRow(expense)] });
  await show([expense]);
  expect(host.textContent).toContain("1 expense matches your filter");
  await press("Share file");
  expect(said()).toMatchObject({ kind: "missing", title: "Tick the box first" });
  expect(env.client.request).not.toHaveBeenCalled();
  await press(TICK);
  await press("Share file");
  expect(env.client.request).toHaveBeenCalledExactlyOnceWith(
    "/companies/test/finance/expense-export",
    "POST",
    { expenses: [{ id: "one", expectedVersion: 1 }] },
    expect.any(AbortSignal),
  );
  const [name, csv, , options] = env.share.mock.calls[0];
  expect(name).toBe("workspace-expenses.csv");
  expect(csv).toBe(`${HEAD}"EXP-1","'=QA formula","2026-12-15","INR","121099","approved"\r\n`);
  expect(options).toMatchObject({ mimeType: "text/csv" });
  expect(env.close).toHaveBeenCalledOnce();
  expect(said()).toMatchObject({ kind: "done", title: "File is ready" });
});

// Android: the share page is another app. The app gives up its access meanwhile, so the client is a new one afterwards
it("says that the file is ready, also when the access was given up behind the share page", async () => {
  env.client.request.mockResolvedValue({ rows: [shortRow(expense)] });
  env.share.mockImplementation(async () => {
    env.client.generation++;
  });
  await show([expense]);
  await press(TICK);
  await press("Share file");
  expect(env.close).toHaveBeenCalledOnce();
  expect(said()).toMatchObject({ kind: "done", title: "File is ready" });
});

it("says that the short list can take only 100", async () => {
  await show(many(101));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("The short list can take only 100 expenses.");
  expect(find(TICK)).toBeUndefined();
  await press("Share file");
  expect(said()).toMatchObject({ kind: "missing", title: "The short list can take only 100" });
  expect(env.client.request).not.toHaveBeenCalled();
  await press("Full list");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await show(many(100));
  await press("Short list");
  expect(find(TICK)).toBeTruthy();
});

it("shares the full list with all notes, and only the expenses of the filter", async () => {
  const matching = [expense, ...many(100)];
  const outside = { ...expense, id: "outside", createdBy: "another", paymentReference: "EXCLUDED" };
  expect(filterLedger([...matching, outside], filters, "approver", 4)).toEqual(matching);
  env.client.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/bootstrap")) return work;
    if (path.includes("cursor=next")) return { expenses: [matching[100], outside], hasMore: false };
    return { expenses: matching.slice(0, 100), hasMore: true, cursor: "next" };
  });
  await show(matching);
  await press("Full list");
  await press(TICK);
  await press("Share file");
  const [name, csv] = env.share.mock.calls[0];
  expect(name).toBe("workspace-expense-ledger.csv");
  // Letter by letter the file of before
  expect(csv).toBe(detailedLedgerCsv(matching, work));
  expect(csv).toContain('"SYNTHETIC-REF"');
  expect(csv).toContain('"1210.99"');
  expect(csv).not.toContain("EXCLUDED");
  expect(csv.split("\r\n")).toHaveLength(102);
});

it("asks to check again when an expense changed", async () => {
  const newer = { ...expense, version: 2 };
  ledger([newer]);
  await show([expense]);
  await press("Full list");
  await press(TICK);
  await press("Share file");
  expect(env.share).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Check again before you share.");
  await press("Share file");
  expect(said()).toMatchObject({ kind: "missing", detail: "Tap Check again first." });
  await press("Check again");
  expect(env.w.refresh).toHaveBeenCalledWith("finance");
  await show([newer]);
  expect(find(TICK)?.getAttribute("aria-checked")).toBe("false");
  await press(TICK);
  await press("Share file");
  expect(env.share).toHaveBeenCalledOnce();
});

it("shares nothing after the rights changed", async () => {
  ledger([expense], { financeScope: "personal" });
  await show([expense]);
  await press("Full list");
  await press(TICK);
  await press("Share file");
  expect(env.share).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Check again before you share.");
});

it("shares nothing when another person or company is open", async () => {
  env.client.request.mockImplementation(async () => {
    env.permitted = false;
    return { rows: [shortRow(expense)] };
  });
  await show([expense]);
  await press(TICK);
  await press("Share file");
  expect(env.share).not.toHaveBeenCalled();
  expect(env.close).not.toHaveBeenCalled();
});

it("takes the tick away when the content changes", async () => {
  await show([expense]);
  await press(TICK);
  expect(find(TICK)?.getAttribute("aria-checked")).toBe("true");
  await press("Full list");
  expect(find(TICK)?.getAttribute("aria-checked")).toBe("false");
});

it("stays open with one sentence when there is no internet, or when nothing matches", async () => {
  env.client.request.mockRejectedValue(Object.assign(new Error("Server words"), { status: 0 }));
  await show([expense]);
  await press(TICK);
  await press("Share file");
  expect(host.textContent).toContain("The file needs internet.");
  expect(host.textContent).not.toContain("Server words");
  await show([]);
  expect(host.textContent).toContain("there is nothing to share");
  expect(find("Share file")).toBeUndefined();
});
