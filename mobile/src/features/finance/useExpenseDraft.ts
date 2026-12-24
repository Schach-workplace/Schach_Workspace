// M5-T04.1: the typed values of the expense form, and what is missing or wrong in them. No request and no look.
// The rules are in expenseRules; here they get the order of the page and simple words. The values live only in the
// memory of the app (keptForms), never in the saved data of the phone.
import { useEffect, useMemo, useState } from "react";
import { companyDate } from "../../workDates";
import {
  activeCategories,
  allowedDepartments,
  draftOf,
  expenseLimits,
  expenseProblems,
  prepareExpense,
  type ExpenseDraft,
  type ExpenseProblem,
} from "../expenses/expenseRules";
import type { RefusalWords } from "../expenses/expenseWords";
import { keptForms } from "../shell/keepForm";
import type { NativeExpense, NativeExpenseCategory, WorkData } from "../shell/workspaceTypes";

/** The name of this form among the kept forms. */
export const expenseForm = (expenseId?: string) => (expenseId ? `expense/edit:${expenseId}` : "expense/new");

export type SendGoal = "draft" | "send";

// The order of the page: the first problem is the first one that the eye meets
const ORDER = [
  "receipt",
  "receiptExceptionReason",
  "amount",
  "title",
  "vendor",
  "expenseDate",
  "departmentId",
  "categoryId",
  "invoiceNumber",
  "description",
  "projectId",
  "taskId",
] as const;
export type ExpenseField = (typeof ORDER)[number];
export type ExpenseErrors = Partial<Record<ExpenseField, string>>;

const NAMES: Record<ExpenseField, string> = {
  receipt: "Receipt",
  receiptExceptionReason: "Reason",
  amount: "Amount",
  title: "What was purchased",
  vendor: "Vendor",
  expenseDate: "Expense date",
  departmentId: "Department",
  categoryId: "Category",
  invoiceNumber: "Invoice number",
  description: "Purpose",
  projectId: "Project",
  taskId: "Task",
};

export interface DraftProblem {
  field: ExpenseField;
  text: string; // what to do
  missing: boolean; // nothing or not enough is there yet. false: something wrong was entered
}

export const NO_DEPARTMENT = "You are not in a department. Ask an admin.";
export const NO_CATEGORY = "Ask your finance team to add a category.";

export interface DraftChoices {
  departments: readonly { id: string; name: string }[]; // only the allowed ones
  categories: readonly NativeExpenseCategory[]; // all, also the archived ones
  today: string;
  zone: string;
}
export interface ReceiptState {
  hasReceipt: boolean; // on the phone or on the server
  noReceipt: boolean; // "I have no receipt" was pressed
}

const tooLong = (limit: number) => `Use at most ${limit.toLocaleString("en-US")} characters.`;

function wordsFor(field: ExpenseProblem["field"], draft: ExpenseDraft, choices: DraftChoices): DraftProblem {
  const missing = !draft[field].trim();
  const say = (text: string, isMissing = missing): DraftProblem => ({ field, text, missing: isMissing });
  switch (field) {
    case "amount":
      if (missing) return say("Enter the amount.");
      // Not said while somebody still types 0.50
      if (/^[0.]+$/.test(draft.amount)) return say("Enter an amount above 0.", true);
      return say("Enter a smaller amount, with at most two decimals.");
    case "title":
      return say(missing ? "Write what was purchased." : tooLong(expenseLimits.title));
    case "vendor":
      return say(missing ? "Write the vendor." : tooLong(expenseLimits.vendor));
    case "expenseDate":
      return say(missing ? "Choose the day of the expense." : "Choose today or an earlier day.");
    case "departmentId":
      return say(choices.departments.length ? "Choose a department." : NO_DEPARTMENT);
    case "categoryId":
      if (!activeCategories(choices.categories).length) return say(NO_CATEGORY, true);
      return say(missing ? "Choose a category." : "This category is not used any more. Choose another one.");
    case "receiptExceptionReason":
      return Array.from(draft.receiptExceptionReason.trim()).length < expenseLimits.reasonMin
        ? say(`Write at least ${expenseLimits.reasonMin} letters.`, true) // not yet: somebody still types
        : say(tooLong(expenseLimits.reasonMax));
    case "invoiceNumber":
      return say(tooLong(expenseLimits.invoiceNumber));
    case "description":
      return say(tooLong(expenseLimits.description));
  }
}

/** Everything that is missing or wrong, in the order of the page. A receipt is needed only for sending. */
export function draftProblems(
  draft: ExpenseDraft,
  choices: DraftChoices,
  { hasReceipt, noReceipt }: ReceiptState,
  goal: SendGoal,
): DraftProblem[] {
  const problems = expenseProblems(draft, choices).map(({ field }) => wordsFor(field, draft, choices));
  const category = choices.categories.find((one) => one.id === draft.categoryId);
  if (goal === "send" && category?.receiptRequired && !hasReceipt && !draft.receiptExceptionReason.trim())
    problems.push(
      noReceipt
        ? { field: "receiptExceptionReason", text: "Say why there is no receipt.", missing: true }
        : {
            field: "receipt",
            text: "This category needs a receipt. Add one, or say why there is none.",
            missing: true,
          },
    );
  return problems.sort((a, b) => ORDER.indexOf(a.field) - ORDER.indexOf(b.field));
}

/** The note in the strip: "Amount is missing". */
export function draftNote(problems: readonly DraftProblem[]): string {
  if (!problems.length) return "Ready to check";
  const [first] = problems;
  if (problems.some((one) => !one.missing)) return "Check the red text";
  return `${NAMES[first.field]} is missing`;
}

interface KeptExpense {
  draft: ExpenseDraft;
  noReceipt: boolean;
}
export type PreparedExpense = {
  fields: Omit<ReturnType<typeof prepareExpense>, "version">;
  version: number; // of the expense that the person saw, 0 for a new one
};

export function useExpenseDraft({ work, form, expense, round, hasReceipt, unsent, locked }: {
  work: WorkData;
  form: string; // expenseForm()
  expense?: NativeExpense; // the one that is corrected
  round: number; // of useReceiptUpload: it changes when the form was sent or thrown away
  hasReceipt: boolean;
  unsent: boolean; // there are photos on the phone, or a draft that is not finished: also something to lose
  locked: boolean;
}) {
  const zone = work.company.timezone || "Asia/Kolkata";
  const today = companyDate(new Date(), zone);
  const choices = useMemo<DraftChoices>(
    () => ({
      departments: allowedDepartments(work.departments, work.me),
      categories: work.expenseCategories ?? [],
      today,
      zone,
    }),
    [work, today, zone],
  );
  const clean = useMemo(() => {
    const { departments } = choices;
    const own = departments.find((one) => one.id === work.me.departmentId) ?? (departments.length === 1 ? departments[0] : null);
    return draftOf(expense, own?.id);
  }, [expense, choices, work.me.departmentId]);

  const [kept, setKept] = useState<KeptExpense>(
    () => keptForms.read<KeptExpense>(form) ?? { draft: clean, noReceipt: false },
  );
  // Sent or thrown away, also from a page that was closed meanwhile. Its words must not stay here: they would
  // make a second expense
  const [seenRound, setSeenRound] = useState(round);
  if (seenRound !== round) {
    setSeenRound(round);
    if (seenRound) setKept(keptForms.read<KeptExpense>(form) ?? { draft: clean, noReceipt: false });
  }
  const [refusal, setRefusal] = useState<{ field: ExpenseField; text: string } | null>(null);

  const { draft, noReceipt } = kept;
  const changed = unsent || JSON.stringify(draft) !== JSON.stringify(clean);
  useEffect(() => {
    if (locked) return;
    if (changed) keptForms.keep<KeptExpense>(form, kept);
    else keptForms.drop(form);
  }, [form, kept, changed, locked]);

  function change(next: (old: ExpenseDraft) => ExpenseDraft) {
    if (locked) return;
    setKept((old) => ({ ...old, draft: next(old.draft) }));
    if (!refusal) return;
    // What the server said about a field is old when the field changes
    const after = next(draft);
    const { field } = refusal;
    if (
      field === "receipt" ||
      after[field] !== draft[field] ||
      (field === "invoiceNumber" && after.vendor !== draft.vendor)
    )
      setRefusal(null);
  }

  return {
    draft,
    noReceipt,
    changed,
    choices,
    zone,
    today,
    problemsFor: (goal: SendGoal) => draftProblems(draft, choices, { hasReceipt, noReceipt }, goal),
    refusal,
    change,
    update: (values: Partial<ExpenseDraft>) => change((old) => ({ ...old, ...values })),
    sayNoReceipt: (on: boolean) => {
      if (!locked) setKept((old) => ({ ...old, noReceipt: on }));
    },
    /** Shows a "no" of the server at its field. false: this form has no such field. */
    refuse: ({ field, text }: RefusalWords): boolean => {
      const own = ORDER.find((one) => one === field);
      if (own) setRefusal({ field: own, text });
      return !!own;
    },
    forgetRefusal: () => setRefusal(null),
    /**
     * What is sent, or what is missing. Reads the kept values: "Try again" on a card can be pressed after its page
     * was closed and the form was changed on a new one.
     */
    prepare: (goal: SendGoal): { ready: PreparedExpense } | { problems: DraftProblem[] } => {
      const now = keptForms.read<KeptExpense>(form) ?? kept;
      const wrong = draftProblems(now.draft, choices, { hasReceipt, noReceipt: now.noReceipt }, goal);
      if (wrong.length) return { problems: wrong };
      return { ready: { fields: prepareExpense(now.draft, choices, false), version: now.draft.version } };
    },
    reset: () => {
      keptForms.drop(form);
      setKept({ draft: clean, noReceipt: false });
      setRefusal(null);
    },
  };
}

export type ExpenseDraftControl = ReturnType<typeof useExpenseDraft>;
