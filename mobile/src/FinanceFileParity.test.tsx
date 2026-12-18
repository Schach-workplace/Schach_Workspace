// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import FilteredLedgerExport from "./FilteredLedgerExport";
import { filterLedger, type LedgerFilters } from "./ledgerFilters";
import StatementFileExport from "./StatementFileExport";
import type { NativeExpense, Person, WorkData } from "./Workspace";

const state = vi.hoisted(() => ({
  read: vi.fn(),
  share: vi.fn(),
  statement: vi.fn(),
  permitted: true,
}));
vi.mock("./execution", () => ({ useExecutionGuard: () => () => () => state.permitted }));
vi.mock("./client", () => ({
  client: { generation: 1, request: state.read, requestStatementCsv: state.statement },
}));
vi.mock("./shareDocument", () => ({ shareDocument: state.share }));
vi.mock("./GluestackUI", () => ({
  Box: ({ children }: { children: React.ReactNode }) => createElement("div", {}, children),
  Text: ({ children }: { children: React.ReactNode }) => createElement("span", {}, children),
}));
vi.mock("./MobileUI", () => ({
  StatusNotice: ({ children }: { children: React.ReactNode }) => createElement("p", {}, children),
  SectionHeading: ({ title, description }: { title: string; description?: string }) =>
    createElement("h2", {}, title, description),
  Surface: ({ children }: { children: React.ReactNode }) => createElement("section", {}, children),
  mobileUI: {},
}));
vi.mock("./ConnectUI", () => ({
  Sheet: ({ children }: { children: React.ReactNode }) => createElement("section", {}, children),
  ui: {},
  Action: ({ title, onPress, disabled, busy }: {
    title: string; onPress: () => void; disabled?: boolean; busy?: boolean;
  }) => createElement("button", { onClick: onPress, disabled: disabled || busy }, title),
}));

const expense: NativeExpense = {
  id: "one", code: "EXP-1", version: 1, title: "=QA formula",
  description: "Verified synthetic work", status: "approved", amountMinor: 121099,
  currency: "INR", createdBy: "member", departmentId: "eng", receipts: [],
  vendor: 'Local "fixture"', invoiceNumber: "INV-7", expenseDate: "2026-12-15",
  receiptExceptionReason: "Reviewed fixture", reviewNote: "Independent approval",
  paymentReference: "SYNTHETIC-REF",
};
const filters: LedgerFilters = {
  personal: false, status: "all", year: "2026", category: "", project: "",
  creator: "member", search: "verified",
};
const member: Person = {
  id: "member", name: "Fictional employee", email: "member@example.invalid",
  title: "", role: "member", departmentId: "eng", managerId: "", capacityHours: 40,
  membershipId: "membership", membershipVersion: 1, memberAccessEpoch: 1,
  companyPermissionEpoch: 1, active: true,
};
const work: WorkData = {
  readBasis: "basis",
  me: { ...member, id: "approver", role: "finance" },
  company: { id: "test", currency: "INR", fiscalYearStartMonth: 4, timezone: "UTC" },
  financeScope: "company",
  departments: [{ id: "eng", name: "Engineering" }],
  people: [member],
  expenseCategories: [],
  expenses: [expense],
  tasks: [],
};

async function harness(run: (api: {
  render: (child: React.ReactNode) => Promise<void>;
  press: (title: string) => Promise<void>;
  button: (title: string) => HTMLButtonElement;
  node: HTMLElement;
}) => Promise<void>) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div");
  const root = createRoot(node);
  const button = (title: string) => [...node.querySelectorAll("button")]
    .find((element) => element.textContent === title)!;
  state.share.mockReset();
  state.read.mockReset();
  state.statement.mockReset();
  state.permitted = true;
  try {
    await run({
      render: async (child) => { await act(async () => root.render(child)); },
      press: async (title) => { await act(async () => button(title).click()); },
      button,
      node,
    });
  } finally {
    await act(async () => root.unmount());
  }
}

it("shares all reviewed filtered ledger fields after current authorized pages are checked", async () => {
  await harness(async ({ render, press, button, node }) => {
    let newer = true;
    const matching = [expense, ...Array.from({ length: 100 }, (_, index) => ({
      ...expense, id: `expense-${index + 2}`, paymentReference: `SYNTHETIC-REF-${index + 2}`,
    }))];
    const excluded = { ...expense, id: "outside", createdBy: "another", paymentReference: "EXCLUDED" };
    state.read.mockImplementation(async (path: string) => {
      if (path.endsWith("/bootstrap")) return work;
      if (path.includes("cursor=continuation")) return { expenses: [matching[100], excluded], hasMore: false };
      return { expenses: [{ ...expense, version: newer ? 2 : 1 }, ...matching.slice(1, 100)],
        hasMore: true, cursor: "continuation" };
    });
    expect(filterLedger([...matching, excluded], filters, "approver", 4)).toEqual(matching);
    await render(<FilteredLedgerExport work={work} rows={matching} filters={filters}
      userId="approver" onClose={vi.fn()} />);
    expect(node.textContent).toContain("1–5 of 101");
    expect(node.textContent).toContain("Independent approval");
    expect(node.textContent).not.toContain("SYNTHETIC-REF-6");
    await press("Next expenses");
    expect(node.textContent).toContain("6–10 of 101");
    expect(node.textContent).toContain("SYNTHETIC-REF-6");
    expect(node.textContent).not.toContain("EXCLUDED");
    expect(button("Share detailed ledger CSV").disabled).toBe(true);
    await press("I reviewed the matching expenses and sharing audience");
    await press("Share detailed ledger CSV");
    expect(node.textContent).toContain("The ledger changed");
    expect(state.share).not.toHaveBeenCalled();
    newer = false;
    await press("I reviewed the matching expenses and sharing audience");
    await press("Share detailed ledger CSV");
    const [name, csv] = state.share.mock.calls[0];
    expect(name).toBe("workspace-expense-ledger.csv");
    expect(csv).toContain('"SYNTHETIC-REF"');
    expect(csv).toContain('"SYNTHETIC-REF-101"');
    expect(csv).toContain('"Independent approval"');
    expect(csv).toContain(`"'=QA formula"`);
    expect(csv).toContain('"1210.99"');
    expect(csv).not.toContain("EXCLUDED");
    expect(csv.split("\r\n")).toHaveLength(102);
  });
});

it("withholds a previously reviewed detailed ledger after the finance scope changes", async () => {
  await harness(async ({ render, press, node }) => {
    state.read.mockResolvedValueOnce({ ...work, financeScope: "personal" });
    await render(<FilteredLedgerExport work={work} rows={[expense]} filters={filters}
      userId="approver" onClose={vi.fn()} />);
    await press("I reviewed the matching expenses and sharing audience");
    await press("Share detailed ledger CSV");
    expect(node.textContent).toContain("Finance access changed");
    expect(state.share).not.toHaveBeenCalled();
  });
});

it("hands off an imported statement only after review and current access checks", async () => {
  await harness(async ({ render, press, button }) => {
    const statement = { id: "stmt", version: 2, rowCount: 3, createdAt: "",
      totals: { debit: "5", credit: "0", net: "-5" } };
    const bytes = new Uint8Array([65, 44, 66, 10]);
    state.statement.mockResolvedValue(bytes);
    await render(<StatementFileExport company="test" statement={statement} />);
    expect(button("Share statement CSV").disabled).toBe(true);
    await press("I reviewed the statement and its sharing audience");
    await press("Share statement CSV");
    expect(state.statement).toHaveBeenCalledWith("test", "stmt");
    expect(state.share).toHaveBeenCalledWith("statement.csv", bytes, expect.any(Function),
      expect.objectContaining({ mimeType: "text/csv" }));
    state.share.mockClear();
    state.statement.mockImplementationOnce(async () => {
      state.permitted = false;
      return bytes;
    });
    await press("I reviewed the statement and its sharing audience");
    await press("Share statement CSV");
    expect(state.share).not.toHaveBeenCalled();
  });
});
