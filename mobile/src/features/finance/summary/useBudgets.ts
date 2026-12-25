// M5-T08.1 (G-FIN-C21, G-FIN-C22): the rules, the typed values and the saving of a budget and of a category. Moved out
// of FinanceManagement.tsx. The server has the same rules (backend/platform/finance.go) and decides. Typed values live
// only in the memory of the app (keptForms).
import { useEffect, useRef, useState } from "react";
import { parseExactMoney } from "../../../../../shared/finance/money";
import { fiscalYearRange, fiscalYearStart } from "../../../../../shared/finance/summary";
import { client } from "../../../client";
import { formatWorkDate } from "../../../workDates";
import { amountText } from "../../expenses/expenseRules";
import { keptForms, sendForm } from "../../shell/keepForm";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { NativeBudget, NativeExpenseCategory, WorkData } from "../../shell/workspaceTypes";

export interface BudgetDraft {
  name: string;
  departmentId: string;
  startDate: string;
  endDate: string;
  amount: string; // "12500.50"
  status: string;
  notes: string;
  reason: string;
}
export interface CategoryDraft {
  name: string;
  color: string;
  receiptRequired: boolean;
  active: boolean;
}
export type BudgetField = keyof BudgetDraft;

export interface FormProblem<F extends string> {
  field: F;
  text: string; // what to do
  missing: boolean; // nothing or not enough is there yet. false: something wrong was entered
}

export const budgetForm = (id?: string) => (id ? `finance/budget:${id}` : "finance/budget/new");
export const categoryForm = (id?: string) => (id ? `finance/category:${id}` : "finance/category/new");

const NAMES: Record<BudgetField, string> = {
  name: "Name",
  departmentId: "Department",
  startDate: "First day",
  endDate: "Last day",
  amount: "Amount",
  status: "Status",
  notes: "Notes",
  reason: "Reason",
};
const REASON = "Write in at least 12 letters why you change it.";
const ONE_YEAR = "Both days must be in one financial year.";
const FIRST_DAY = "1900-01-01";
const LAST_DAY = "2200-12-31";
export const budgetDays = { min: FIRST_DAY, max: LAST_DAY } as const;

const length = (words: string) => Array.from(words.trim()).length;
const tooLong = (limit: number) => `Use at most ${limit.toLocaleString("en-US")} letters.`;

export const budgetDraftOf = (budget: NativeBudget | undefined, departmentId = ""): BudgetDraft => ({
  name: budget?.name ?? "",
  departmentId: budget?.departmentId ?? departmentId,
  startDate: budget?.startDate ?? "",
  endDate: budget?.endDate ?? "",
  amount: budget ? amountText(budget.amountMinor) : "",
  status: budget?.status ?? "active",
  notes: budget?.notes ?? "",
  reason: "",
});

/** After the start the department and the days stay as they are. */
export const hasStarted = (budget: NativeBudget | undefined): budget is NativeBudget =>
  !!budget && budget.status !== "draft";

export const budgetStatuses = (budget: NativeBudget | undefined): readonly ("draft" | "active" | "closed")[] =>
  hasStarted(budget) ? ["active", "closed"] : ["draft", "active"];

function minorOf(amount: string): number | null {
  try {
    return parseExactMoney(amount, true);
  } catch {
    return null;
  }
}

/** The server wants a reason for another amount or another status of a budget that has started. */
export const needsReason = (draft: BudgetDraft, budget: NativeBudget | undefined): boolean =>
  hasStarted(budget) && (draft.status !== budget.status || minorOf(draft.amount) !== budget.amountMinor);

/** Everything that is missing or wrong, in the order of the page. */
export function budgetProblems(
  draft: BudgetDraft,
  { budget, departments, fiscalMonth = 4 }: {
    budget?: NativeBudget;
    departments: readonly { id: string }[];
    fiscalMonth?: number;
  },
): FormProblem<BudgetField>[] {
  const problems: FormProblem<BudgetField>[] = [];
  const say = (field: BudgetField, text: string, missing = false) => problems.push({ field, text, missing });

  if (!draft.name.trim()) say("name", "Give the budget a name.", true);
  else if (length(draft.name) > 160) say("name", tooLong(160));

  if (!hasStarted(budget)) {
    const { startDate, endDate } = draft;
    if (!departments.some(({ id }) => id === draft.departmentId)) say("departmentId", "Choose a department.", true);
    if (!startDate) say("startDate", "Choose the first day.", true);
    if (!endDate) say("endDate", "Choose the last day.", true);
    if (startDate && endDate) {
      if (startDate < FIRST_DAY) say("startDate", "Choose a later day.");
      if (endDate > LAST_DAY) say("endDate", "Choose an earlier day.");
      else if (startDate > endDate) say("endDate", "The last day is before the first day.");
      else {
        const year = fiscalYearStart(startDate, fiscalMonth);
        if (year !== fiscalYearStart(endDate, fiscalMonth))
          say("endDate", `${ONE_YEAR} This one ends on ${formatWorkDate(fiscalYearRange(year, fiscalMonth).endDate)}.`);
      }
    }
  }

  if (!draft.amount.trim()) say("amount", "Enter the amount.", true);
  else if (minorOf(draft.amount) === null) say("amount", "Enter an amount up to 10,000,000,000.00.");
  if (length(draft.notes) > 4000) say("notes", tooLong(4000));

  const reason = length(draft.reason);
  if (hasStarted(budget)) {
    if (reason < 12 && (reason > 0 || needsReason(draft, budget))) say("reason", REASON, true);
    else if (reason > 4000) say("reason", tooLong(4000));
  }
  return problems;
}

/** The note in the strip: "Name is missing". */
export function budgetNote(problems: readonly FormProblem<BudgetField>[]): string {
  if (!problems.length) return "Ready to save";
  if (problems.some(({ missing }) => !missing)) return "Check the red text";
  return `${NAMES[problems[0].field]} is missing`;
}

type Fields = Record<string, string | number | boolean | undefined>;

/** Only for a draft without problems. */
export const budgetFields = (draft: BudgetDraft, budget: NativeBudget | undefined): Fields => ({
  name: draft.name.trim(),
  departmentId: draft.departmentId,
  startDate: draft.startDate,
  endDate: draft.endDate,
  amountMinor: parseExactMoney(draft.amount, true),
  status: draft.status,
  notes: draft.notes,
  ...(hasStarted(budget) && draft.reason.trim() ? { reason: draft.reason.trim() } : {}),
  ...(budget ? { version: budget.version } : {}),
});

/** What the message says after saving. */
export function budgetSavedTitle(status: string, before: NativeBudget | undefined): string {
  if (!before || before.status === status) return "Budget saved";
  if (status === "closed") return "Budget closed";
  return before.status === "closed" ? "Budget opened again" : "Budget started";
}

export const categoryDraftOf = (category: NativeExpenseCategory | undefined): CategoryDraft => ({
  name: category?.name ?? "",
  color: category?.color ?? "#64748B", // check-ui-ok: a value for the server, not drawn
  receiptRequired: category?.receiptRequired ?? true,
  active: category?.active ?? true,
});

export function categoryProblem({ name }: CategoryDraft): FormProblem<"name"> | null {
  if (!name.trim()) return { field: "name", text: "Give the category a name.", missing: true };
  return length(name) > 120 ? { field: "name", text: tooLong(120), missing: false } : null;
}

export const categoryFields = (draft: CategoryDraft, category: NativeExpenseCategory | undefined): Fields => ({
  ...draft,
  name: draft.name.trim(),
  ...(category ? { version: category.version } : {}),
});

export type SaveAnswer =
  | { kind: "saved" }
  | { kind: "refused"; text: string; field?: BudgetField }
  | { kind: "changed" } // somebody else changed it: it must be loaded again
  | { kind: "lost" }; // no answer: it may be saved

// The server has one code for all of these, so the start of its sentence decides.
const refusals: readonly (readonly [start: string, text: string, field?: BudgetField])[] = [
  ["Budget name is required", "Write a name, in up to 160 letters. The notes can have up to 4,000.", "name"],
  ["Choose a budget department", "Choose a department.", "departmentId"],
  ["Budget amount must be", "Enter an amount from 0 to 10,000,000,000.00.", "amount"],
  ["Choose a valid inclusive", "Choose the first and the last day.", "endDate"],
  ["A department budget period must fit", ONE_YEAR, "endDate"],
  [
    "This department already has an overlapping",
    "This department already has a budget for these days. A draft or a closed one counts too. Choose other days.",
    "startDate",
  ],
  ["Budget reasons require", REASON, "reason"],
  ["Explain this controlled", REASON, "reason"],
  ["An activated budget keeps", "The department and the days are fixed after the start. Make a new budget instead."],
  ["Budgets move draft", "This status is not possible any more. Close the form and open it again.", "status"],
  ["A category requires a name", "Write a name, in up to 120 letters.", "name"],
  [
    "That expense category already exists",
    "There is already a category with this name. It may be one that is not used any more.",
    "name",
  ],
];

export function saveAnswer(error: unknown): SaveAnswer {
  const { status } = (error ?? {}) as { status?: unknown };
  if (typeof status !== "number" || status === 0 || status >= 500) return { kind: "lost" };
  if (status === 409 || status === 404) return { kind: "changed" };
  if (status === 403) return { kind: "refused", text: "You may not do this. Ask an admin." };
  const said = error instanceof Error ? error.message : "";
  const known = refusals.find(([start]) => said.startsWith(start));
  if (known) return { kind: "refused", text: known[1], ...(known[2] ? { field: known[2] } : {}) };
  return { kind: "refused", text: said || "This did not work. Try again." };
}

const plain = (value: unknown) => (typeof value === "string" ? value.trim().replace(/\s+/g, " ") : value);

/** After a lost answer: what the list of the server says about the values that were sent. */
export function lostResult(
  list: readonly (NativeBudget | NativeExpenseCategory)[],
  record: { id: string; version?: number } | undefined,
  fields: Fields,
): "saved" | "changed" | "notSaved" {
  const same = (one: object) =>
    Object.entries(fields).every(
      ([key, value]) =>
        key === "version" || key === "reason" || plain((one as Record<string, unknown>)[key]) === plain(value),
    );
  // Two budgets for the same days or two categories with one name are not possible, so an equal one is ours
  if (!record) return list.some(same) ? "saved" : "notSaved";
  const now = list.find(({ id }) => id === record.id);
  if (!now) return "changed";
  if (now.version === record.version) return "notSaved";
  return same(now) ? "saved" : "changed";
}

interface Kept<D> {
  draft: D;
  version: number; // of the record that the person saw, 0 for a new one
}

/**
 * The typed values of one form. They come back when the page opens again, but not for a record that somebody changed
 * meanwhile: they would overwrite that change.
 */
export function useKeptDraft<D extends object>(form: string, clean: D, version = 0) {
  const [draft, setDraft] = useState<D>(() => {
    const kept = keptForms.read<Kept<D>>(form);
    return kept?.version === version ? kept.draft : clean;
  });
  const [over, setOver] = useState(false); // sent or thrown away
  const changed = !over && JSON.stringify(draft) !== JSON.stringify(clean);
  useEffect(() => {
    if (changed) keptForms.keep<Kept<D>>(form, { draft, version });
    else keptForms.drop(form);
  }, [form, draft, version, changed]);
  return {
    draft,
    changed,
    update: (values: Partial<D>) => setDraft((old) => ({ ...old, ...values })),
    forget: () => {
      setOver(true);
      keptForms.drop(form);
    },
  };
}

type Kind = "budgets" | "expense-categories";
type Sending = {
  form: string;
  draft: object;
  record?: { id: string; version?: number };
  fields: Fields;
};

/**
 * Saves one budget or category. After a lost answer the page keeps the fields as they are, and the next try looks
 * first if the first one arrived.
 */
export function useFinanceSave(kind: Kind) {
  const { company, foreground } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [lost, setLost] = useState(false);
  const pending = useRef(false);

  /** null: nothing was sent, or another person or company is open now. */
  async function save({ form, draft, record, fields }: Sending): Promise<SaveAnswer | null> {
    if (pending.current || !foreground) return null;
    pending.current = true;
    setBusy(true);
    const generation = client.generation;
    const end = (answer: SaveAnswer) => {
      if (generation !== client.generation) return null;
      setLost(answer.kind === "lost");
      return answer;
    };
    try {
      if (lost) {
        const fresh = await client.request<WorkData>(`/companies/${company}/bootstrap`);
        if (generation !== client.generation) return null;
        const list = kind === "budgets" ? (fresh.budgets ?? []) : fresh.expenseCategories;
        const result = lostResult(list, record, fields);
        if (result !== "notSaved") return end({ kind: result });
      }
      const sent = await sendForm({
        form,
        values: { draft, version: record?.version ?? 0 },
        failedTitle: "Not saved yet",
        send: () =>
          client.request(
            `/companies/${company}/${kind}${record ? `/${record.id}` : ""}`,
            record ? "PATCH" : "POST",
            fields,
          ),
      });
      return end(sent.sent ? { kind: "saved" } : saveAnswer(sent.error));
    } catch {
      return end({ kind: "lost" }); // the look got no answer
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return { save, busy, lost, locked: busy || lost };
}
