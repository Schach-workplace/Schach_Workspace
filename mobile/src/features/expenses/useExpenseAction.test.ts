// @vitest-environment happy-dom
// U-FIN-06: conflict and unknown result. The expense is read again before any text, and nothing is sent twice.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { readDraft, writeDraft } from "../../conversationDrafts";
import type { NativeExpense } from "../shell/workspaceTypes";
import { useExpense } from "./useExpense";
import { useExpenseAction, type ExpenseResult } from "./useExpenseAction";

const env = vi.hoisted(() => ({
  client: { generation: 1, request: vi.fn() },
  w: {
    company: "co",
    foreground: true,
    session: { user: { id: "boss" } },
    work: { me: { id: "boss", role: "founder", departmentId: "x" } },
    recordEpoch: 0,
    refresh: vi.fn(async (_what?: string) => {}),
  },
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../client", () => ({
  client: env.client,
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));

const waiting: NativeExpense = {
  id: "e",
  version: 3,
  title: "Gloves",
  description: "",
  status: "submitted",
  amountMinor: 130050,
  currency: "INR",
  createdBy: "owner",
  departmentId: "d",
  vendor: "Demo",
  invoiceNumber: "",
  expenseDate: "2026-10-10",
  receiptExceptionReason: "",
  receipts: [{ id: "r", fileName: "a.png" }],
};
const noAnswer = () => new NativeApiError(0, "network", "Cannot reach the server.");

// What the server has, and what it answers to the next decisions
let saved: NativeExpense;
let events: object[];
let answers: (() => unknown)[];
let readable: boolean;
let refused: boolean;
type Hooks = { page: ReturnType<typeof useExpense>; action: ReturnType<typeof useExpenseAction> };
let hooks: Hooks;
const capture = (value: Hooks) => { hooks = value; };
function Probe({ onHooks }: { onHooks: (value: Hooks) => void }) {
  const page = useExpense("e");
  const action = useExpenseAction(page.detail?.expense ?? waiting);
  useEffect(() => onHooks({ page, action }));
  return null;
}
let root: Root;
const render = () => act(async () => root.render(createElement(Probe, { onHooks: capture })));
const sent = (method = "POST") => env.client.request.mock.calls.filter((call) => call[1] === method);
async function decide(...args: Parameters<Hooks["action"]["decide"]>) {
  let result = { kind: "nothing" } as ExpenseResult;
  await act(async () => { result = await hooks.action.decide(...args); });
  return result;
}

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  saved = waiting;
  events = [];
  answers = [];
  readable = true;
  refused = false;
  env.client.generation = 1;
  env.w.recordEpoch = 0;
  env.w.refresh.mockReset().mockResolvedValue(undefined);
  env.client.request.mockReset().mockImplementation(async (_path: string, method = "GET") => {
    if (method !== "GET") return answers.shift()?.() ?? {};
    if (refused) throw new NativeApiError(404, "not_found", "expense not found");
    if (!readable) throw noAnswer();
    return { expense: saved, financeEvents: events };
  });
  root = createRoot(document.createElement("div"));
  await render();
});
afterEach(() => act(async () => root.unmount()));

it("sends one decision with the version, closes the page and then reads the lists again", async () => {
  const order: string[] = [];
  env.w.refresh.mockImplementation(async () => void order.push("lists"));
  const result = await decide("approve", { note: "Fine", overrideReason: "Urgent safety need" }, () => order.push("saved"));
  expect(result).toEqual({ kind: "done", action: "approve", refreshed: true });
  expect(sent()).toEqual([
    [
      "/companies/co/expenses/e/transition",
      "POST",
      { version: 3, action: "approve", note: "Fine", overrideReason: "Urgent safety need" },
    ],
  ]);
  expect(order).toEqual(["saved", "lists"]);
  expect(env.w.refresh).toHaveBeenCalledWith("finance");
});

it("says that it is saved also when only the lists could not be read", async () => {
  env.w.refresh.mockRejectedValue(Error("Offline"));
  expect(await decide("approve", {})).toMatchObject({ kind: "done", refreshed: false });
});

it("sends nothing without the right or the reason, and only once for a double tap", async () => {
  expect((await decide("pay", { paidDate: "2026-10-11", paymentReference: "1" })).kind).toBe("nothing");
  expect((await decide("reject", { note: "short" })).kind).toBe("nothing");
  expect(sent()).toHaveLength(0);
  await act(async () => {
    await Promise.all([hooks.action.decide("approve", {}), hooks.action.decide("approve", {})]);
  });
  expect(sent()).toHaveLength(1);
});

it("a refusal changes nothing and needs no second look", async () => {
  answers = [() => { throw new NativeApiError(422, "validation", "This approval exceeds the remaining department budget."); }];
  env.client.request.mockClear();
  expect(await decide("approve", {})).toMatchObject({ kind: "refused" });
  expect(env.client.request).toHaveBeenCalledOnce();
});

it("reads the expense again when somebody else was faster, and shows it", async () => {
  answers = [() => {
    saved = { ...waiting, version: 4, status: "approved", reviewedBy: "ceo" };
    throw new NativeApiError(409, "version_conflict", "This financial record changed.");
  }];
  const result = await decide("approve", {});
  expect(result).toMatchObject({ kind: "conflict", detail: { expense: { status: "approved", reviewedBy: "ceo" } } });
  const before = hooks.page.key;
  await act(async () => { if (result.kind === "conflict" && result.detail) hooks.page.show(result.detail); });
  expect(hooks.page.detail?.expense.version).toBe(4);
  expect(hooks.page.key).not.toBe(before); // a tick for the old version is gone
  expect(sent()).toHaveLength(1);
});

it.each([
  ["no answer", () => noAnswer()],
  ["a broken server", () => new NativeApiError(500, "", "Company access is unavailable.")],
])("after %s it looks first: nothing was changed", async (_name, failure) => {
  answers = [() => { throw failure(); }];
  expect(await decide("approve", {})).toMatchObject({ kind: "unchanged", detail: { expense: { version: 3 } } });
  expect(sent()).toHaveLength(1);
  // The person decides to try again
  expect(await decide("approve", {})).toMatchObject({ kind: "done" });
  expect(sent()).toHaveLength(2);
});

it("finds out that the decision was saved although the answer got lost", async () => {
  answers = [() => {
    saved = { ...waiting, version: 4, status: "approved", reviewedBy: "boss" };
    throw noAnswer();
  }];
  const onSaved = vi.fn();
  expect(await decide("approve", {}, onSaved)).toMatchObject({ kind: "done", action: "approve" });
  expect(onSaved).toHaveBeenCalledOnce();
  expect(sent()).toHaveLength(1);
});

it("does not call the decision of somebody else its own", async () => {
  answers = [() => {
    saved = { ...waiting, version: 4, status: "approved", reviewedBy: "ceo" };
    throw noAnswer();
  }];
  expect(await decide("approve", {})).toMatchObject({ kind: "changed" });
});

it("says that it does not know, and the next press looks and sends no second payment", async () => {
  saved = { ...waiting, status: "approved", version: 4 };
  env.w.recordEpoch = 1;
  await render();
  const payment = { paidDate: "2026-10-11", paymentMethod: "upi", paymentReference: "UTR 1" };
  answers = [() => {
    saved = { ...saved, version: 5, status: "paid", paidBy: "boss" };
    readable = false;
    throw noAnswer();
  }];
  expect(await decide("pay", payment)).toMatchObject({ kind: "unknown" });
  expect(await decide("pay", payment)).toMatchObject({ kind: "unknown" });
  readable = true;
  expect(await decide("pay", payment)).toMatchObject({ kind: "done", action: "pay" });
  expect(sent()).toHaveLength(1);
});

it("drops an expense that is gone for this person, with what was typed about it", async () => {
  const typed = { serverOrigin: "https://test", companyId: "co", userId: "boss", conversationId: "$expense:e", threadRootId: "note" };
  writeDraft(typed, { body: "Too expensive" });
  refused = true;
  answers = [() => { throw noAnswer(); }];
  expect(await decide("approve", {})).toMatchObject({
    kind: "refused",
    error: { status: 404, message: "This is not available any more." },
  });
  expect(readDraft(typed).body).toBe("Too expensive");
  await act(async () => hooks.page.reload());
  expect(hooks.page).toMatchObject({ detail: null, loading: false, error: "This is not available any more." });
  expect(readDraft(typed).body).toBe("");
  expect(sent()).toHaveLength(1);
});

it("takes a cancelled expense as its own only when the history says so", async () => {
  saved = { ...waiting, status: "approved", version: 4 };
  env.w.recordEpoch = 1;
  await render();
  const cancel = (userId: string) => () => {
    saved = { ...saved, version: 5, status: "void" };
    events = [{ id: "1", userId, action: "expense_voided", detail: "", createdAt: "" }];
    throw noAnswer();
  };
  answers = [cancel("ceo")];
  expect(await decide("void", { note: "Duplicate supplier invoice" })).toMatchObject({ kind: "changed" });
  saved = { ...saved, status: "approved", version: 4 };
  answers = [cancel("boss")];
  expect(await decide("void", { note: "Duplicate supplier invoice" })).toMatchObject({ kind: "done" });
});

it("says nothing when the company changed while it waited", async () => {
  answers = [() => {
    env.client.generation += 1;
    throw Error("Account or company changed. Refresh current access.");
  }];
  expect(await decide("approve", {})).toEqual({ kind: "nothing" });
  expect(env.w.refresh).not.toHaveBeenCalled();
});

it("removes a receipt only from a draft and only after yes", async () => {
  const removed = vi.fn();
  const remove = (yes: boolean) =>
    act(async () => void (await hooks.action.removeReceipt("r", async () => yes, removed)));
  await remove(true);
  expect(sent("DELETE")).toHaveLength(0);
  saved = { ...waiting, status: "draft", version: 4 };
  env.w.recordEpoch = 1;
  await render();
  await remove(false);
  expect(sent("DELETE")).toHaveLength(0);
  await remove(true);
  expect(sent("DELETE")).toEqual([["/companies/co/expenses/e/receipts/r", "DELETE"]]);
  expect(removed).toHaveBeenCalledOnce();
});

it("shows only the newest reading of an expense, and a failure with a way to try again", async () => {
  readable = false;
  env.w.recordEpoch = 1;
  await render();
  expect(hooks.page).toMatchObject({ detail: null, loading: false, error: "Cannot reach the server." });
  readable = true;
  await act(async () => hooks.page.reload());
  expect(hooks.page.detail?.expense.version).toBe(3);

  // The answer of an old company comes late
  let late: (value: object) => void = () => {};
  env.client.request.mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }));
  await act(async () => hooks.page.reload());
  expect(hooks.page).toMatchObject({ detail: null, loading: true });
  env.client.generation += 1;
  await act(async () => late({ expense: { ...waiting, title: "Old company" } }));
  expect(hooks.page.detail).toBeNull();
});
