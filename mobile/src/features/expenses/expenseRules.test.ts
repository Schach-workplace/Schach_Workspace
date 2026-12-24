// U-FIN-01 and U-FIN-05: limits, rights and words of an expense, and amounts in all eight currencies.
import { describe, expect, it, vi } from "vitest";
import { FINANCE_CURRENCIES, formatExactMoney, parseExactMoney } from "../../../../shared/finance/money";
import { statusLook } from "../../ui/StatusBox";
import type { NativeExpense } from "../shell/workspaceTypes";
import {
  activeCategories,
  allowedDepartments,
  amountText,
  canWriteExpense,
  draftOf,
  expenseProblems,
  expenseRights,
  mayDo,
  missingForDecision,
  paymentProblems,
  prepareExpense,
  tasksForExpense,
  withDepartment,
  withoutCommas,
  withProject,
  withTask,
  type ExpenseAction,
  type ExpenseDraft,
} from "./expenseRules";
import { expenseStatus, expenseStatusName, refusalWords } from "./expenseWords";

// Every icon is its own name
vi.mock("../../ui/icons", () => ({ icons: new Proxy({}, { get: (_target, name) => String(name) }) }));

const expense: NativeExpense = {
  id: "e",
  version: 7,
  title: "Gloves",
  description: "",
  status: "rejected",
  amountMinor: 931,
  currency: "INR",
  createdBy: "owner",
  departmentId: "d",
  categoryId: "cat",
  vendor: "Demo",
  invoiceNumber: "",
  expenseDate: "2026-10-10",
  receiptExceptionReason: "",
  receipts: [],
};
const choices = {
  departments: [{ id: "d" }],
  categories: [
    { id: "cat", active: true },
    { id: "old", active: false },
  ],
  today: "2026-10-11",
  zone: "Asia/Kolkata",
};
const good: ExpenseDraft = {
  ...draftOf(undefined, "d"),
  title: "Gloves",
  vendor: "Demo",
  expenseDate: "2026-10-11",
  amount: "0.01",
  categoryId: "cat",
};

const actions: ExpenseAction[] = ["submit", "withdraw", "approve", "reject", "pay", "void"];
const allowed = (role: string, status: string, { mine = false, departmentId = "d" } = {}) => {
  const rights = expenseRights({ ...expense, status }, { id: mine ? "owner" : "other", role, departmentId });
  return actions.filter((action) => mayDo(action, rights)).join(" ");
};

describe("who may do what", () => {
  it.each(["founder", "ceo", "admin", "finance"])("%s decides and pays for every department", (role) => {
    expect(allowed(role, "submitted", { departmentId: "other" })).toBe("approve reject");
    expect(allowed(role, "approved", { departmentId: "other" })).toBe("pay void");
    for (const status of ["draft", "rejected", "paid", "void"]) expect(allowed(role, status)).toBe("");
  });
  it("a head decides only for the own department and never pays", () => {
    expect(allowed("head", "submitted")).toBe("approve reject");
    expect(allowed("head", "approved")).toBe("void");
    expect(allowed("head", "submitted", { departmentId: "other" })).toBe("");
    expect(allowed("head", "approved", { departmentId: "other" })).toBe("");
    const rights = expenseRights({ ...expense, status: "submitted" }, { id: "h", role: "head", departmentId: "d" });
    expect(rights.canOverrideBudget).toBe(false);
    // A head without a department is not the head of an expense without a department
    const none = expenseRights(
      { ...expense, status: "submitted", departmentId: "" },
      { id: "h", role: "head", departmentId: "" },
    );
    expect(none.canReview).toBe(false);
  });
  it.each(["manager", "member", "viewer"])("%s decides about nothing of others", (role) => {
    for (const status of Object.keys(expenseStatus)) expect(allowed(role, status)).toBe("");
  });
  it.each(["founder", "ceo", "admin", "finance", "head", "manager", "member"])(
    "%s sends, takes back and cancels the own expense, but never approves or pays it",
    (role) => {
      expect(allowed(role, "draft", { mine: true })).toBe("submit void");
      expect(allowed(role, "rejected", { mine: true })).toBe("submit void");
      expect(allowed(role, "submitted", { mine: true })).toBe("withdraw void");
      for (const status of ["approved", "paid", "void"]) expect(allowed(role, status, { mine: true })).toBe("");
    },
  );
  it("a viewer changes nothing, and nobody does before the access is known", () => {
    for (const status of Object.keys(expenseStatus)) expect(allowed("viewer", status, { mine: true })).toBe("");
    expect(Object.values(expenseRights(expense, undefined)).some(Boolean)).toBe(false);
  });
  it("receipts are added by the sender and finance people, and removed only from a draft", () => {
    const rights = (role: string, id: string, status: string) =>
      expenseRights({ ...expense, status }, { id, role, departmentId: "d" });
    expect(rights("member", "owner", "paid")).toMatchObject({ canManageReceipts: true, canRemoveReceipts: false });
    expect(rights("finance", "other", "draft")).toMatchObject({ canManageReceipts: true, canRemoveReceipts: true });
    expect(rights("head", "other", "draft")).toMatchObject({ canManageReceipts: false, canRemoveReceipts: false });
    expect(rights("viewer", "owner", "draft").canManageReceipts).toBe(false);
  });
  it("only the sender corrects, and only a draft or a rejected expense", () => {
    const may = (over: Partial<Parameters<typeof canWriteExpense>[0]>) =>
      canWriteExpense({ role: "member", financeScope: "personal", userId: "owner", ...over });
    expect(may({})).toBe(true);
    expect(may({ role: "viewer" })).toBe(false);
    expect(may({ financeScope: "none" })).toBe(false);
    expect(may({ expense })).toBe(true);
    expect(may({ expense: { ...expense, status: "submitted" } })).toBe(false);
    expect(may({ expense, userId: "other", role: "founder" })).toBe(false);
  });
  it("offers all departments to money people, the own one to others, and only active categories", () => {
    const all = [{ id: "d" }, { id: "o" }];
    for (const role of ["founder", "ceo", "admin", "finance"])
      expect(allowedDepartments(all, { role, departmentId: "d" })).toHaveLength(2);
    for (const role of ["head", "manager", "member", "viewer"])
      expect(allowedDepartments(all, { role, departmentId: "d" })).toEqual([{ id: "d" }]);
    expect(allowedDepartments(all, { role: "member", departmentId: "" })).toEqual([]);
    expect(activeCategories(choices.categories).map((one) => one.id)).toEqual(["cat"]);
  });
});

describe("what is missing", () => {
  const fields = (over: Partial<ExpenseDraft>) =>
    expenseProblems({ ...good, ...over }, choices).map((one) => one.field);

  it("names every field, the first missing thing first", () => {
    expect(expenseProblems(good, choices)).toEqual([]);
    expect(expenseProblems(draftOf(undefined), choices).map((one) => one.field)).toEqual([
      "title",
      "vendor",
      "departmentId",
      "categoryId",
      "expenseDate",
      "amount",
    ]);
    expect(fields({ title: "  ", vendor: " " })).toEqual(["title", "vendor"]);
  });
  it("counts characters like the server", () => {
    expect(fields({ title: "😀".repeat(240), vendor: "क".repeat(240) })).toEqual([]);
    expect(fields({ title: "😀".repeat(241) })).toEqual(["title"]);
    expect(expenseProblems({ ...good, vendor: "क".repeat(241) }, choices)[0].text).toContain("Vendor allows up to 240");
    expect(fields({ invoiceNumber: "1".repeat(161) })).toEqual(["invoiceNumber"]);
    expect(fields({ description: "a".repeat(8001) })).toEqual(["description"]);
    expect(fields({ receiptExceptionReason: "😀".repeat(11) })).toEqual(["receiptExceptionReason"]);
    expect(fields({ receiptExceptionReason: "😀".repeat(12) })).toEqual([]);
    expect(fields({ receiptExceptionReason: "a".repeat(4001) })).toEqual(["receiptExceptionReason"]);
  });
  it("refuses a future day, a day before 1900, an archived category and another department", () => {
    expect(fields({ expenseDate: "2026-10-12" })).toEqual(["expenseDate"]);
    expect(fields({ expenseDate: "1899-12-31" })).toEqual(["expenseDate"]);
    expect(fields({ expenseDate: "2026-02-30" })).toEqual(["expenseDate"]);
    expect(fields({ categoryId: "old" })).toEqual(["categoryId"]);
    expect(fields({ departmentId: "o" })).toEqual(["departmentId"]);
  });
  it("makes clean fields and sends the version only with a correction", () => {
    const draft = { ...good, title: " Gloves ", vendor: "  Demo   Shop ", version: 7 };
    expect(prepareExpense(draft, choices, false)).toEqual({
      title: "Gloves",
      vendor: "Demo Shop",
      invoiceNumber: "",
      expenseDate: "2026-10-11",
      departmentId: "d",
      categoryId: "cat",
      description: "",
      receiptExceptionReason: "",
      projectId: "",
      taskId: "",
      amountMinor: 1,
    });
    expect(prepareExpense(draft, choices, true)).toMatchObject({ version: 7 });
    expect(() => prepareExpense({ ...good, amount: "0.00" }, choices, false)).toThrow("positive amount");
  });
  it("asks for a reason, a day and a reference before a decision", () => {
    expect(missingForDecision("approve", {})).toBeNull();
    expect(missingForDecision("submit", {})).toBeNull();
    expect(missingForDecision("withdraw", {})).toBeNull();
    expect(missingForDecision("reject", { note: " too short " })).toBe("note");
    expect(missingForDecision("reject", { note: "Wrong invoice number" })).toBeNull();
    expect(missingForDecision("void", { note: "😀".repeat(11) })).toBe("note");
    expect(missingForDecision("void", { note: "😀".repeat(12) })).toBeNull();
    expect(missingForDecision("void", { note: "a".repeat(4001) })).toBe("noteTooLong");
    expect(missingForDecision("pay", { paymentReference: "UTR 1" })).toBe("paidDate");
    expect(missingForDecision("pay", { paidDate: "2026-10-11" })).toBe("paymentReference");
    expect(missingForDecision("pay", { paidDate: "2026-10-11", paymentReference: "UTR 1" })).toBeNull();
  });
  it("says at each field of a payment what is missing", () => {
    const days = { expenseDate: "2026-10-10", today: "2026-10-12" };
    const paid = { paidDate: "2026-10-10", paymentMethod: "upi", paymentReference: "UTR 1" };
    expect(paymentProblems(paid, days)).toEqual({});
    expect(paymentProblems({ ...paid, paidDate: "2026-10-12" }, days)).toEqual({});
    expect(paymentProblems({ paidDate: "", paymentMethod: "", paymentReference: "  " }, days)).toEqual({
      paidDate: "Choose the day of the payment.",
      paymentMethod: "Choose how it was paid.",
      paymentReference: "Write the reference of the payment.",
    });
    for (const paidDate of ["2026-10-09", "2026-10-13"])
      expect(paymentProblems({ ...paid, paidDate }, days)).toEqual({
        paidDate: "Choose a day from the day of the expense to today.",
      });
    expect(paymentProblems({ ...paid, paymentReference: "😀".repeat(240) }, days)).toEqual({});
    expect(paymentProblems({ ...paid, paymentReference: "a".repeat(241) }, days)).toEqual({
      paymentReference: "Use at most 240 characters.",
    });
  });
});

it("keeps project and task inside the department", () => {
  const linked = { ...good, projectId: "p", taskId: "t" };
  expect(withDepartment(linked, "d")).toEqual(linked);
  expect(withDepartment(linked, "o")).toMatchObject({ departmentId: "o", projectId: "", taskId: "" });
  expect(withProject(linked, "p").taskId).toBe("t");
  expect(withProject(linked, "q")).toMatchObject({ projectId: "q", taskId: "" });
  const projects = [
    { id: "p", departmentId: "d" },
    { id: "ops", departmentId: "o" },
  ];
  expect(withTask(good, { id: "t", projectId: "p" }, projects)).toMatchObject({ taskId: "t", projectId: "p" });
  for (const projectId of ["hidden", "ops"])
    expect(withTask(linked, { id: "t", projectId }, projects)).toMatchObject({ taskId: "t", projectId: "" });
  const tasks = [
    { id: "1", departmentId: "d", projectId: "p" },
    { id: "2", departmentId: "d", projectId: "q" },
    { id: "3", departmentId: "o", projectId: "p" },
  ];
  expect(tasksForExpense(tasks, good).map((one) => one.id)).toEqual(["1", "2"]);
  expect(tasksForExpense(tasks, linked).map((one) => one.id)).toEqual(["1"]);
});

describe("amounts", () => {
  it.each(FINANCE_CURRENCIES)("%s goes from text to paise and back without a change", (currency) => {
    for (const [typed, minor] of [
      ["0.01", 1],
      ["9.31", 931],
      ["1.1", 110],
      ["12,34,567.89", 123456789],
      ["1,234,567.89", 123456789],
      ["10000000000", 1000000000000],
    ] as const) {
      expect(parseExactMoney(withoutCommas(typed))).toBe(minor);
      expect(parseExactMoney(amountText(minor))).toBe(minor);
    }
    const shown = formatExactMoney(123456789, currency);
    expect(shown.endsWith(currency === "INR" ? "12,34,567.89" : "1,234,567.89")).toBe(true);
  });
  it.each(["1.005", "1,300.505", "12,50", "1,23,45", "0", "-5", "10000000000.01", "1e3", ""])("refuses %s", (typed) => {
    expect(() => parseExactMoney(withoutCommas(typed))).toThrow();
  });
  it("fills the form of a correction with the exact saved amount", () => {
    expect(draftOf(expense)).toMatchObject({ amount: "9.31", version: 7 });
    expect(draftOf({ ...expense, amountMinor: 5 }).amount).toBe("0.05");
    expect(draftOf(undefined, "d")).toMatchObject({ amount: "", departmentId: "d", version: 0 });
  });
});

describe("words", () => {
  it("gives each of the six statuses a word, an icon and a colour", () => {
    const look = (status: string) => {
      const name = expenseStatusName(status);
      return name && [statusLook[name].label, statusLook[name].icon, statusLook[name].tone];
    };
    expect(look("draft")).toEqual(["Draft", "document", "grey"]);
    expect(look("submitted")).toEqual(["Waiting for approval", "approval", "blue"]);
    expect(look("approved")).toEqual(["Approved, not paid yet", "done", "green"]);
    expect(look("paid")).toEqual(["Paid", "finance", "green"]);
    expect(look("rejected")).toEqual(["Rejected", "refused", "red"]);
    expect(look("void")).toEqual(["Cancelled", "notAllowed", "grey"]);
    expect(look("new_status")).toBeUndefined();
  });
  it("says a refusal of the server in one simple sentence, at the right field", () => {
    const refused = (message: string, status = 422, code = "validation") =>
      refusalWords(Object.assign(Error(message), { status, code }));
    expect(refused("This vendor and invoice number already belong to a non-void expense in this company.")).toEqual({
      text: "This invoice number was already used for this vendor.",
      field: "invoiceNumber",
    });
    expect(refused("This financial record changed since you opened it.", 409, "version_conflict")).toEqual({
      text: "Someone changed this expense. Load it again.",
    });
    expect(
      refused("No budget covers the expense date. Record an explicit override reason of at least 12 characters."),
    ).toEqual({
      text: "There is no budget for this day. Write in at least 12 letters why you approve it.",
      field: "overrideReason",
    });
    expect(
      refused("This approval exceeds the remaining department budget. Ask a company finance authority to approve with an explicit override."),
    ).toEqual({ text: "This is more than what is left in the budget. Ask a person in finance to approve it." });
    expect(refused("Something new.")).toEqual({ text: "Something new." });
  });
  it("never calls a lost answer a refusal", () => {
    for (const status of [0, 500, 503]) expect(refusalWords(Object.assign(Error("No"), { status }))).toBeNull();
    expect(refusalWords(Error("Aborted"))).toBeNull();
  });
});
