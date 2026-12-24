// M5-T05.2 and .3, M5-T06: the page of one expense, for the sender, the approver, finance and everybody who may read it.
// The strip has the one next step. The three dots have the rest: a receipt, the explanation, cancel.
import { router } from "expo-router";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { StyleSheet, Text, View } from "react-native";
import { formatExactMoney } from "../../../../shared/finance/money";
import { backOrReplace } from "../../backNavigation";
import { captureOwner, type CaptureScope } from "../../capture";
import { client } from "../../client";
import { useRamInput } from "../../ramInput";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { FactRow, type FactRowProps } from "../../ui/FactRow";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { ReasonSheet } from "../../ui/ReasonSheet";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { StatusWord } from "../../ui/StatusWord";
import { border, color, space, text } from "../../ui/theme";
import { Tick } from "../../ui/Tick";
import { companyDate, formatWorkDate } from "../../workDates";
import {
  allowedDepartments,
  draftOf,
  expenseLimits,
  paymentMethods,
  type DecisionInput,
  type ExpenseAction,
  type Payment,
} from "../expenses/expenseRules";
import { budgetWords, expenseStatusName, refusalWords, type RefusalField } from "../expenses/expenseWords";
import { useExpense, type ExpenseDetail } from "../expenses/useExpense";
import { useExpenseAction, type ExpenseResult } from "../expenses/useExpenseAction";
import { useExplainOffered } from "../goals/useGoal";
import { firstName } from "../home/homeParts";
import { isRefused, notAvailableText } from "../shell/accessRule";
import { keptForms } from "../shell/keepForm";
import type { AppMessage } from "../shell/messages";
import { isOffline, PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { NativeExpense, WorkData } from "../shell/workspaceTypes";
import { instantDay } from "../tasks/taskDetailWords";
import { ApproveSheet } from "./ApproveSheet";
import { budgetEffect, type BudgetEffect } from "./budgetEffect";
import { CheckExpenseSheet } from "./CheckExpenseSheet";
import { ExpenseHistory } from "./ExpenseHistory";
import { ExpenseMoreSheet, type ExpenseMore } from "./ExpenseMoreSheet";
import { RecordPaymentSheet } from "./RecordPaymentSheet";
import { RejectSheet } from "./RejectSheet";
import { draftProblems } from "./useExpenseDraft";

/** What the server sends on top of the shared type. */
type FullExpense = NativeExpense & { submittedAt?: string; paidAt?: string };
type OpenSheet = ExpenseAction | ExpenseMore;

const PAGE = "/expense/[id]";
const WORDS: Record<ExpenseAction, { offline: string; nothing: string; failed: string; done: string }> = {
  submit: { offline: "Sending needs internet", nothing: "Nothing was sent.", failed: "Expense not sent", done: "sent" },
  withdraw: { offline: "Taking back needs internet", nothing: "Nothing was changed.", failed: "Could not take it back", done: "taken back" },
  approve: { offline: "Approving needs internet", nothing: "Nothing was approved.", failed: "Could not approve", done: "approved" },
  reject: { offline: "Rejecting needs internet", nothing: "Nothing was rejected.", failed: "Could not reject", done: "rejected" },
  pay: { offline: "Saving needs internet", nothing: "Nothing was saved.", failed: "Payment not saved", done: "saved" },
  void: { offline: "Cancelling needs internet", nothing: "Nothing was cancelled.", failed: "Could not cancel", done: "cancelled" },
};
// The fields that a sheet has. A refusal about one of them is shown there and not as a message
const FIELDS: Partial<Record<ExpenseAction, readonly RefusalField[]>> = {
  approve: ["note", "overrideReason"],
  reject: ["note"],
  pay: ["paidDate", "paymentReference"],
  void: ["note"],
};
const MORE: readonly OpenSheet[] = ["list", "receipt", "read", "explain", "void"] satisfies ExpenseMore[];
const isMore = (sheet: OpenSheet | null): sheet is ExpenseMore => !!sheet && MORE.includes(sheet);
const NO_PAYMENT: Payment = { paidDate: "", paymentMethod: "", paymentReference: "" };

/** The name of the typed words in the list of unsaved forms. */
export const decisionForm = (company: string, id: string) => `expense/decide:${company}:${id}`;

/** True only when the phone itself has no internet, not when the server does not answer. */
export function useOffline(): boolean {
  const { strip } = useConnection();
  return isOffline(strip) && !strip?.server;
}

/**
 * The app reads an expense again with every new list. The page keeps the last answer meanwhile, else a tick and an
 * open sheet would go away each time. When the server refuses it, nothing of it stays.
 */
export function useShownExpense(id: string) {
  const page = useExpense(id);
  const gone = page.error === notAvailableText;
  const [shown, setShown] = useState<ExpenseDetail | null>(null);
  if (page.detail && page.detail !== shown) setShown(page.detail);
  if (gone && shown) setShown(null);
  return { ...page, gone, detail: gone ? null : (page.detail ?? shown) };
}

export type ExpenseStateProps = { page: Pick<ReturnType<typeof useShownExpense>, "loading" | "gone" | "reload"> };

/** In place of an expense: it loads, it is not for this person, or it did not load. */
export function ExpenseState({ page }: ExpenseStateProps) {
  const { company } = useWorkspace();
  const offline = useOffline();
  if (page.loading) return <Loading label="Loading the expense" />;
  if (page.gone)
    return (
      <ScreenState
        icon={icons.lock}
        title="You cannot open this expense"
        detail="It was removed, or you have no access to it."
        action={{
          label: "Back to Inbox",
          onPress: () => router.dismissTo({ pathname: "/(tabs)/inbox", params: { company } }),
        }}
      />
    );
  return (
    <ScreenState
      icon={offline ? icons.offline : icons.failed}
      title="The expense did not load"
      detail={offline ? "Check your connection." : "Try again in a moment."}
      action={{ label: "Try again", icon: icons.retry, onPress: page.reload }}
    />
  );
}

export type ExpenseScreenProps = { id: string };

export function ExpenseScreen({ id }: ExpenseScreenProps) {
  const { company, work } = useWorkspace();
  const page = useShownExpense(id);
  const { detail, gone } = page;
  useEffect(() => {
    // useExpense has thrown away the typed words. They must not count as unsaved any more
    if (gone) keptForms.drop(decisionForm(company, id));
  }, [gone, company, id]);

  if (!work) return null; // the check of the access stands in front of this page
  if (!detail)
    return (
      <PageFrame page={PAGE} id={id} title="Expense" offlineTitle="This expense needs internet">
        <ExpenseState page={page} />
      </PageFrame>
    );
  // A new receipt or any other change gives a new version: then the tick and an open sheet are old (G-FIN-D05)
  return <OpenExpense key={detail.expense.version} work={work} detail={detail} page={page} />;
}

type OpenExpenseProps = { work: WorkData; detail: ExpenseDetail; page: ReturnType<typeof useShownExpense> };

function OpenExpense({ work, detail, page }: OpenExpenseProps) {
  const w = useWorkspace();
  const say = useMessage();
  const offline = useOffline();
  const expense: FullExpense = detail.expense;
  const { rights, busy, decide } = useExpenseAction(expense);
  const explainOffered = useExplainOffered();
  const [ticked, setTicked] = useState(false);
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const [asked, setAsked] = useState<{ field: RefusalField; text: string } | null>(null); // by the server
  const [unsure, setUnsure] = useState<ExpenseAction | null>(null); // sent, but no answer came
  const [finished, setFinished] = useState(false); // saved, and the new version is not read yet
  const [pulled, setPulled] = useState(false);
  if (pulled && !page.loading) setPulled(false);
  const [now] = useState(() => new Date());

  // Typed words stay while the app runs, also when a call or another page comes over this one
  const draft = "$expense:" + expense.id;
  const [rejectReason, setRejectReason, dropRejectReason] = useRamInput(draft, "rejectReason", "");
  const [budgetReason, setBudgetReason, dropBudgetReason] = useRamInput(draft, "overBudgetReason", "");
  const [receiptReason, setReceiptReason, dropReceiptReason] = useRamInput(draft, "noReceiptReason", "");
  const [payment, setPayment, dropPayment] = useRamInput<Payment>(draft, "payment", NO_PAYMENT);
  const [cancelReason, setCancelReason, dropCancelReason] = useRamInput(draft, "cancelReason", "");
  const { company } = w;
  const form = decisionForm(company, expense.id);
  const typedReview = !!(rejectReason || budgetReason || receiptReason);
  const typedPayment = Object.values(payment).some(Boolean);
  const typed = typedReview || typedPayment || !!cancelReason;
  useEffect(() => {
    // The question before a company switch counts them as typed text
    if (typed) keptForms.keep(form, true);
    else keptForms.drop(form);
  }, [typed, form]);
  function forget() {
    dropRejectReason();
    dropBudgetReason();
    dropReceiptReason();
    dropPayment();
    dropCancelReason();
    keptForms.drop(form);
  }
  const { canReview, canPay, canVoid } = rights;
  const forgetOld = useEffectEvent(() => {
    if (!canReview && typedReview) {
      dropRejectReason();
      dropBudgetReason();
      dropReceiptReason();
    }
    if (!canPay && typedPayment) dropPayment();
    if (!canVoid && cancelReason) dropCancelReason();
  });
  // Somebody else decided: the words have no use any more
  useEffect(() => {
    forgetOld();
  }, [canReview, canPay, canVoid]);

  // A new receipt waits in the memory of the app. The camera closes this page, so the photo opens its sheet again
  const receiptScope: CaptureScope = {
    serverOrigin: client.endpoint,
    companyId: company,
    userId: w.session?.user.id ?? "",
    targetKind: "expense",
    targetId: expense.id,
  };
  const owner = captureOwner(receiptScope);
  const waiting = useSyncExternalStore(owner.subscribe, () => owner.state.file);
  const [seen, setSeen] = useState<typeof waiting>(null);
  if (waiting !== seen) {
    setSeen(waiting);
    if (waiting && rights.canManageReceipts) setSheet("receipt");
  }

  // What a button of a message may do. Empty as soon as the page is closed or shows another version
  const steps = useRef<{ ask: (action: ExpenseAction) => void; send: (action: ExpenseAction) => Promise<void> } | null>(
    null,
  );

  const zone = work.company.timezone || "Asia/Kolkata";
  const nameOf = (person?: string) =>
    [...(detail.people ?? []), ...work.people].find((one) => one.id === person)?.name ?? "";
  const amount = formatExactMoney(expense.amountMinor, expense.currency);
  const department = work.departments.find((one) => one.id === expense.departmentId)?.name;
  const about = department ? `${expense.vendor}, for ${department}` : expense.vendor;
  const sender = firstName(nameOf(expense.createdBy));

  const budget = rights.canReview ? budgetEffect(expense, work) : null;
  const overBudget = budget && budget.kind !== "left" ? budgetWords[budget.kind] : undefined;
  const mayApprove = rights.canReview && (!overBudget || rights.canOverrideBudget);
  // The lists of the phone can be a little older than the server. Then the server asks
  const budgetProblem = overBudget ?? (asked?.field === "overrideReason" ? budgetWords.over : undefined);
  const receiptQuestion =
    expense.receiptExceptionReason || asked?.field === "note"
      ? expense.receipts.length
        ? "A receipt is missing. Why is this all right?"
        : "There is no receipt. Why is this all right?"
      : undefined;

  /** The button of a red card. Nothing is sent after the person left this page or the expense changed. */
  const later = (step: (open: NonNullable<typeof steps.current>) => void) => () => {
    if (steps.current) return step(steps.current);
    say({ kind: "info", title: "Not sent again yet", detail: "Look at the expense, then try again." });
    router.dismissTo({ pathname: PAGE, params: { id: expense.id, company } });
  };
  function sayOffline(action: ExpenseAction) {
    say({
      kind: "failed",
      title: WORDS[action].offline,
      detail: WORDS[action].nothing,
      action: { label: "Try again", onPress: later((open) => open.ask(action)) },
    });
  }

  const today = companyDate(now, zone);
  /** The first thing that the server would refuse, before the sheet "Check and send" opens. */
  const missingToSend = () =>
    draftProblems(
      draftOf(expense),
      {
        departments: allowedDepartments(work.departments, work.me),
        categories: work.expenseCategories,
        today: companyDate(new Date(), zone),
        zone,
      },
      { hasReceipt: expense.receipts.length > 0, noReceipt: !!expense.receiptExceptionReason },
      "send",
    )[0];

  function ask(action: ExpenseAction) {
    if (busy) return;
    if (offline) return sayOffline(action);
    if (action === "approve" && !ticked)
      return say({ kind: "missing", title: "Tick the box to say you reviewed it" });
    const missing = action === "submit" ? missingToSend() : undefined;
    if (missing) return say({ kind: "missing", title: missing.text, detail: "Tap Correct to change it." });
    setAsked(null);
    setSheet(action);
  }

  function inputOf(action: ExpenseAction): DecisionInput {
    if (action === "reject") return { note: rejectReason.trim() };
    if (action === "void") return { note: cancelReason.trim() };
    if (action === "pay") return { ...payment, paymentReference: payment.paymentReference.trim() };
    if (action !== "approve") return {};
    return {
      note: receiptQuestion ? receiptReason.trim() : "",
      overrideReason: budgetProblem ? budgetReason.trim() : "",
    };
  }

  async function send(action: ExpenseAction) {
    if (offline && !unsure) {
      setSheet(null);
      return sayOffline(action);
    }
    // After a lost answer the next press only looks what happened to the first one
    const sent = unsure ?? action;
    const result = await decide(sent, inputOf(sent), () => saved(sent));
    if (result.kind === "nothing") return;
    setUnsure(result.kind === "unknown" ? sent : null);
    if (result.kind !== "done") tell(sent, result);
  }

  /** The server said yes. */
  function saved(action: ExpenseAction) {
    forget();
    setSheet(null);
    setFinished(true);
    say(savedMessage(action, sender));
    if (!steps.current) return;
    // The approver goes on with the next thing. The others look at what they did
    if (action === "approve" || action === "reject") backOrReplace({ pathname: "/(tabs)/inbox", params: { company } });
    else page.reload();
  }

  function tell(action: ExpenseAction, result: Exclude<ExpenseResult, { kind: "nothing" | "done" }>) {
    const words = WORDS[action];
    if (result.kind === "refused") {
      const refusal = refusalWords(result.error);
      const field = refusal?.field;
      if (refusal && field && FIELDS[action]?.includes(field)) {
        setAsked({ field, text: refusal.text });
        setSheet(action); // it is closed when the decision was sent again from a message
        return;
      }
      setSheet(null);
      say({ kind: "failed", title: words.failed, detail: refusal?.text ?? "Nothing was changed." });
      if (isRefused(result.error)) page.reload();
      else void w.refresh("finance").catch(() => undefined); // the budget of this phone was old
      return;
    }
    setSheet(null);
    if (result.kind === "conflict" || result.kind === "changed") {
      say({ kind: "info", title: "Someone changed this expense", detail: "Look at it again." });
      if (result.detail) page.show(result.detail);
      else page.reload();
      return;
    }
    const again = later((open) => void open.send(action));
    if (result.kind === "unknown") {
      say({
        kind: "failed",
        title: `We do not know yet if it was ${words.done}`,
        detail: "Check again. Nothing is sent twice.",
        action: { label: "Check again", onPress: again },
      });
      return;
    }
    page.show(result.detail);
    const noAnswer = (result.error as { status?: unknown } | null)?.status === 0;
    const reviewing = action === "approve" || action === "reject";
    say({
      kind: "failed",
      title: words.failed,
      detail: `Nothing was changed. ${noAnswer ? "Check your connection." : "Try again in a moment."}`,
      // Sending, paying and cancelling show their sheet again, so that the person sees what is sent
      action: { label: "Try again", onPress: reviewing ? again : later((open) => open.ask(action)) },
    });
  }

  useLayoutEffect(() => {
    steps.current = { ask, send };
    return () => {
      steps.current = null;
    };
  });

  function refresh() {
    setPulled(true);
    page.reload();
    void w.refresh("finance").catch(() => undefined); // the budget. The strip tells a failure
  }

  const status = expenseStatusName(expense.status);
  const project = work.projects?.find((one) => one.id === expense.projectId);
  const task = work.tasks.find((one) => one.id === expense.taskId);
  const reviewed = !!expense.reviewedBy && ["approved", "paid", "rejected"].includes(expense.status);
  const withDay = (name: string, instant?: string) =>
    [name || "Unknown person", instant && instantDay(instant, zone, now)].filter(Boolean).join(", ");
  const facts: (FactRowProps | false)[] = [
    {
      icon: icons.person,
      label: expense.submittedAt ? "Sent by" : "Written by", // empty again after taking it back
      value: withDay(nameOf(expense.createdBy), expense.submittedAt),
    },
    { icon: icons.vendor, label: "Vendor", value: expense.vendor },
    { icon: icons.document, label: "Invoice", value: expense.invoiceNumber || "No number" },
    // Not in the drawing. The person says with the tick that the date is right, so it must be here
    { icon: icons.date, label: "Date", value: formatWorkDate(expense.expenseDate) },
    !!department && { icon: icons.factory, label: "For", value: department },
    {
      icon: icons.tag,
      label: "Category",
      value: work.expenseCategories.find((one) => one.id === expense.categoryId)?.name ?? "None",
    },
    !!budget && { icon: icons.finance, label: "Budget", value: budgetText(budget, expense.currency) },
    !!expense.description.trim() && { icon: icons.description, label: "Purpose", value: expense.description.trim() },
    !!project && {
      icon: icons.projects,
      label: "Project",
      value: project.name,
      action: "Open",
      onPress: () => router.push({ pathname: "/project/[id]", params: { id: project.id, company } }),
    },
    !!task && {
      icon: icons.tasks,
      label: "Task",
      value: task.title,
      action: "Open",
      onPress: () => router.push({ pathname: "/task/[id]", params: { id: task.id, company } }),
    },
    reviewed && {
      icon: icons.reviewer,
      label: expense.status === "rejected" ? "Rejected by" : "Approved by",
      value: withDay(nameOf(expense.reviewedBy), expense.reviewedAt),
    },
    reviewed &&
      expense.status !== "rejected" &&
      !!expense.reviewNote && { icon: icons.message, label: "Note", value: expense.reviewNote },
    reviewed &&
      !!expense.budgetOverrideReason && {
        icon: icons.missing,
        label: "Over budget",
        value: expense.budgetOverrideReason,
      },
  ];

  const paymentFacts: (FactRowProps | false)[] =
    expense.status === "paid"
      ? [
          !!expense.paidDate && { icon: icons.date, label: "Paid on", value: formatWorkDate(expense.paidDate) },
          !!expense.paymentMethod && {
            icon: icons.finance,
            label: "How",
            value:
              paymentMethods.find((one) => one.value === expense.paymentMethod)?.label ??
              expense.paymentMethod.replaceAll("_", " "),
          },
          !!expense.paymentReference && {
            icon: icons.document,
            label: "Reference",
            value: expense.paymentReference,
          },
          !!expense.paidBy && {
            icon: icons.person,
            label: "Written down by",
            value: withDay(nameOf(expense.paidBy), expense.paidAt),
          },
        ]
      : [];

  const mayExplain = explainOffered && work.me.role !== "viewer";
  const mayRead = work.me.role !== "viewer" && expense.receipts.length > 0;
  const hasMore = !unsure && !finished && (rights.canManageReceipts || mayRead || mayExplain || canVoid);

  const strip = finished ? undefined : unsure ? (
    <ActionStrip aboveTabs note="We do not know yet if it was saved" noteIcon={icons.question}>
      <Button
        kind="primary"
        label="Check again"
        icon={icons.retry}
        busy={busy}
        busyLabel="Checking…"
        testID="expense-check-again"
        onPress={() => void send(unsure)}
      />
    </ActionStrip>
  ) : rights.canReview ? (
    <ActionStrip
      aboveTabs
      note={mayApprove ? undefined : "Ask finance to approve it."}
      noteIcon={mayApprove ? undefined : icons.info}
    >
      <Button label="Reject" icon={icons.close} testID="expense-reject" onPress={() => ask("reject")} />
      {mayApprove ? (
        <Button
          kind="primary"
          label="Approve"
          icon={icons.check}
          busy={busy && !sheet}
          busyLabel="Sending…"
          testID="expense-approve"
          onPress={() => ask("approve")}
        />
      ) : null}
    </ActionStrip>
  ) : rights.canSubmit ? (
    <ActionStrip aboveTabs>
      <Button
        label="Correct"
        icon={icons.edit}
        testID="expense-correct"
        onPress={() => router.push({ pathname: "/expense/new", params: { id: expense.id, company } })}
      />
      <Button
        kind="primary"
        label="Send for approval"
        icon={icons.send}
        busy={busy}
        busyLabel="Sending…"
        testID="expense-submit"
        onPress={() => ask("submit")}
      />
    </ActionStrip>
  ) : rights.canWithdraw ? (
    <ActionStrip aboveTabs note="Waiting for approval" noteIcon={icons.info}>
      <Button label="Take back" icon={icons.undo} testID="expense-take-back" onPress={() => ask("withdraw")} />
    </ActionStrip>
  ) : canPay ? (
    <ActionStrip aboveTabs>
      <Button kind="primary" label="Pay" icon={icons.finance} testID="expense-pay" onPress={() => ask("pay")} />
    </ActionStrip>
  ) : undefined;

  return (
    <PageFrame
      page={PAGE}
      id={expense.id}
      title={expense.title}
      subtitle={expense.code ? `Expense, ${expense.code}` : "Expense"}
      offlineTitle="This expense needs internet"
      actions={
        hasMore
          ? [
              {
                icon: icons.moreActions,
                label: "More for this expense",
                testID: "expense-more",
                onPress: () => setSheet("list"),
              },
            ]
          : undefined
      }
      onRefresh={refresh}
      refreshing={pulled}
      strip={strip}
      contentStyle={styles.page}
    >
      <View testID="expense-page" style={styles.card}>
        <View style={styles.top}>
          {status ? (
            <StatusWord of={status} withIcon large />
          ) : (
            <Text style={styles.status}>{expense.status.replaceAll("_", " ")}</Text>
          )}
          {/* D-FIN-05: one word for it, and this line */}
          {expense.status === "rejected" && rights.mine ? (
            <Text style={styles.under}>Correct it and send it again.</Text>
          ) : null}
          <Text style={styles.amount}>{amount}</Text>
        </View>

        {expense.status === "rejected" && expense.reviewNote ? (
          <View style={styles.notice}>
            <Notice kind="red" icon={icons.refused} text={expense.reviewNote} />
          </View>
        ) : null}

        <View style={styles.receipts}>
          {expense.receipts.map((receipt, at) => {
            const title = expense.receipts.length === 1 ? "Receipt" : `Receipt ${at + 1} of ${expense.receipts.length}`;
            return (
              <ListRow
                key={receipt.id}
                title={title}
                second={expense.receipts.length === 1 ? undefined : receipt.fileName}
                lead={<IconBox icon={icons.expense} />}
                trail="View"
                spokenLabel={`${title}, ${receipt.fileName}, view`}
                testID="expense-receipt"
                onPress={() =>
                  router.push({ pathname: "/expense/receipt", params: { id: expense.id, company, receipt: receipt.id } })
                }
              />
            );
          })}
          {expense.receipts.length === 0 || expense.receiptExceptionReason ? (
            <ListRow
              title={expense.receipts.length ? "Why a receipt is missing" : "No receipt"}
              second={expense.receiptExceptionReason || undefined}
              lead={<IconBox icon={icons.notAllowed} />}
              testID="expense-no-receipt"
            />
          ) : null}
        </View>
        {facts.map((fact) => (fact ? <FactRow key={fact.label} {...fact} /> : null))}
      </View>

      {rights.mine && expense.status === "submitted" ? (
        <View style={styles.notice}>
          <Notice text="This is your own expense. Someone else must approve it." />
        </View>
      ) : null}
      {overBudget ? (
        <View style={styles.notice}>
          <Notice kind="red" text={overBudget} />
        </View>
      ) : null}

      {mayApprove && !unsure ? (
        <View style={styles.block}>
          <Tick label="I reviewed this amount, date and evidence" on={ticked} onChange={setTicked} />
        </View>
      ) : null}

      {paymentFacts.length ? (
        <View testID="expense-payment">
          <SectionTitle title="Payment" />
          {paymentFacts.map((fact) => (fact ? <FactRow key={fact.label} {...fact} /> : null))}
        </View>
      ) : null}

      <View testID="expense-history" style={styles.notice}>
        <ExpenseHistory
          events={detail.financeEvents ?? []}
          expenseTitle={expense.title}
          currency={expense.currency}
          nameOf={nameOf}
          zone={zone}
          now={now}
        />
      </View>

      <ApproveSheet
        open={sheet === "approve" && mayApprove}
        amount={amount}
        about={about}
        budgetProblem={budgetProblem}
        budgetReason={budgetReason}
        onBudgetReason={setBudgetReason}
        receiptQuestion={receiptQuestion}
        receiptReason={receiptReason}
        onReceiptReason={setReceiptReason}
        busy={busy}
        error={asked?.text}
        onApprove={() => void send("approve")}
        onClose={() => setSheet(null)}
      />
      <RejectSheet
        open={sheet === "reject" && rights.canReview}
        amount={amount}
        about={about}
        sender={sender || "the sender"}
        reason={rejectReason}
        onReason={setRejectReason}
        busy={busy}
        error={asked?.text}
        onReject={() => void send("reject")}
        onClose={() => setSheet(null)}
      />
      <CheckExpenseSheet
        open={sheet === "submit" && rights.canSubmit}
        draft={draftOf(expense)}
        currency={expense.currency}
        department={department ?? ""}
        category={work.expenseCategories.find((one) => one.id === expense.categoryId)?.name ?? "None"}
        today={today}
        onSend={() => {
          setSheet(null); // the button of the page shows that it is sending
          void send("submit");
        }}
        onClose={() => setSheet(null)}
      />
      <ConfirmSheet
        open={sheet === "withdraw" && rights.canWithdraw}
        title="Take this expense back?"
        detail="It is a draft again. Nobody can approve it until you send it again."
        detailIcon={icons.undo}
        confirmLabel="Take back"
        confirmIcon={icons.undo}
        busy={busy}
        busyLabel="Taking back…"
        onConfirm={() => void send("withdraw")}
        onClose={() => setSheet(null)}
      />
      <RecordPaymentSheet
        open={sheet === "pay" && canPay}
        amount={amount}
        about={about}
        expenseDate={expense.expenseDate}
        zone={zone}
        payment={payment}
        onPayment={(part) => {
          setAsked(null);
          setPayment({ ...payment, ...part });
        }}
        busy={busy}
        refused={{
          paidDate: asked?.field === "paidDate" ? asked.text : undefined,
          paymentReference: asked?.field === "paymentReference" ? asked.text : undefined,
        }}
        onSave={() => void send("pay")}
        onClose={() => setSheet(null)}
      />
      <ExpenseMoreSheet
        shown={isMore(sheet) && hasMore ? sheet : null}
        onShow={setSheet}
        expense={expense}
        scope={receiptScope}
        canAddReceipt={rights.canManageReceipts}
        canRead={mayRead}
        canExplain={mayExplain}
        canCancel={canVoid}
        onReceiptAdded={async () => {
          setTicked(false);
          page.reload();
          await w.refresh("finance");
        }}
        onCancel={() => ask("void")}
      >
        <ReasonSheet
          open={sheet === "void" && canVoid}
          title="Cancel this expense?"
          label="Why do you cancel it?"
          detail="You cannot undo this. The expense stays in the list as cancelled."
          help={`Write at least ${expenseLimits.reasonMin} letters.`}
          minLength={expenseLimits.reasonMin}
          maxLength={expenseLimits.reasonMax}
          confirmLabel="Cancel expense"
          confirmIcon={icons.close}
          busy={busy}
          busyLabel="Cancelling…"
          error={asked?.text}
          draft={cancelReason}
          onDraft={setCancelReason}
          onConfirm={() => void send("void")}
          onClose={() => setSheet("list")}
        >
          <View>
            <Text style={styles.sheetAmount}>{amount}</Text>
            <Text style={styles.about}>{about}</Text>
          </View>
        </ReasonSheet>
      </ExpenseMoreSheet>
    </PageFrame>
  );
}

function savedMessage(action: ExpenseAction, sender: string): AppMessage {
  switch (action) {
    case "submit":
      return { kind: "done", title: "Expense sent", detail: "It is waiting for approval." };
    case "withdraw":
      return { kind: "done", title: "Expense taken back", detail: "It is a draft again." };
    case "approve":
      return { kind: "done", title: "Expense approved", detail: "Finance can pay it now." };
    case "reject":
      return { kind: "refused", title: "Expense rejected", detail: `${sender || "The sender"} can see your reason.` };
    case "pay":
      return { kind: "done", title: "Payment saved" };
    case "void":
      return { kind: "done", title: "Expense cancelled" };
  }
}

function budgetText(budget: BudgetEffect, currency: string): string {
  if (budget.kind === "none") return "None for this day";
  if (budget.kind === "notOpen") return "Not open";
  const amount = formatExactMoney(budget.minor, currency);
  return budget.kind === "left" ? `${amount} left after this` : `${amount} too much`;
}

const styles = StyleSheet.create({
  page: { paddingBottom: space.xl },
  card: { backgroundColor: color.card, borderBottomWidth: border.line, borderBottomColor: color.line },
  top: { paddingVertical: space.md, paddingHorizontal: space.lg, gap: space.snug },
  status: { ...text.rowTitle, color: color.ink },
  under: { ...text.note, color: color.sub },
  amount: { ...text.amount, color: color.ink },
  sheetAmount: { ...text.amountSmall, color: color.ink },
  about: { ...text.longText, color: color.sub },
  notice: { paddingVertical: space.md, paddingHorizontal: space.lg },
  // The last line of a row and the first line of the facts are one line
  receipts: { borderTopWidth: border.line, borderTopColor: color.line, marginBottom: -border.line },
  block: { marginTop: space.md, borderTopWidth: border.line, borderTopColor: color.line },
});
