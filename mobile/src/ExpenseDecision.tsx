import IntelligenceLauncher from "./IntelligenceLauncher";
import ExpenseReceiptAssistance from "./ExpenseReceiptAssistance";
import FinanceDraftForm from "./FinanceDraftForm";
import { formatExactMoney } from "../../shared/finance/money";
import CaptureControl from "./CaptureControl";
import DeadlinePicker from "./DeadlinePicker";
import { useRamInput } from "./ramInput";
import { useState } from "react";
import { Text, TextInput, Box } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { useFeedback } from "./feedback";
import {
  FilterBar,
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
import { client } from "./client";
import NativeMedia from "./Media";
import { useWorkspace, type NativeExpense } from "./Workspace";
import { copy as copyStyle } from "./copy";
import { colors } from "./mobileTheme";
import { formatWorkDate } from "./workDates";
import { confirmAction } from "./confirmAction";
import type { TaskPerson } from "./TaskFacts";
import {
  missingForDecision,
  paymentMethods,
  type ExpenseAction,
} from "./features/expenses/expenseRules";
import { lostAnswerWords } from "./features/expenses/expenseWords";
import {
  useExpense,
  type ExpenseDetail,
  type ExpenseEvent,
} from "./features/expenses/useExpense";
import { useExpenseAction } from "./features/expenses/useExpenseAction";
import { isRefused } from "./features/shell/accessRule";
import { useUnsavedForm } from "./features/shell/unsavedForm";

export default function ExpenseDecision(props: {
  expense: NativeExpense;
  onClose: () => void;
}) {
  const w = useWorkspace();
  const [editing, setEditing] = useState("");
  const editScope = JSON.stringify([w.company, props.expense.id, w.session?.user.id, w.policyEpoch]);
  if (editing && (!w.foreground || editing !== editScope)) setEditing("");
  const { detail, error, key, reload, show } = useExpense(
    props.expense.id,
    props.expense.version,
  );
  return (
    <>
      {!detail ? (
        <Surface>
          <SectionHeading title="Expense details" />
          {error ? (
            <StatusNotice
              tone="error"
              action={
                <Action
                  title="Check expense access again"
                  onPress={reload}
                />
              }
            >
              {error}
            </StatusNotice>
          ) : (
            <Text style={ui.subtitle} accessibilityRole="progressbar">
              Loading current finance record…
            </Text>
          )}
          <Action variant="tertiary" title="Close" onPress={props.onClose} />
        </Surface>
      ) : (
        <ExpenseDecisionBody
          key={key}
          expense={detail.expense}
          people={detail.people ?? []}
          financeEvents={detail.financeEvents ?? []}
          onClose={props.onClose}
          onEvidenceAdded={reload}
          onReadAgain={show}
          onEdit={() => setEditing(editScope)}
        />
      )}
      {detail && editing === editScope && (
        <FinanceDraftForm expense={detail.expense} onClose={() => setEditing("")}
          onCreated={() => {
            setEditing("");
            reload();
          }} />
      )}
    </>
  );
}
function ExpenseDecisionBody({
  expense,
  people,
  financeEvents,
  onClose,
  onEvidenceAdded,
  onReadAgain,
  onEdit,
}: {
  expense: NativeExpense;
  people: TaskPerson[];
  financeEvents: ExpenseEvent[];
  onClose: () => void;
  onEvidenceAdded: () => void;
  onReadAgain: (detail: ExpenseDetail) => void;
  onEdit: () => void;
}) {
  const w = useWorkspace();
  const feedback = useFeedback();
  const [note, setNote] = useRamInput("$expense:" + expense.id, "note", "");
  const [overrideReason, setOverride] = useRamInput(
    "$expense:" + expense.id,
    "overrideReason",
    "",
  );
  const [paidDate, setDate] = useRamInput(
    "$expense:" + expense.id,
    "paidDate",
    "",
  );
  const [method, setMethod] = useRamInput(
    "$expense:" + expense.id,
    "method",
    "bank_transfer",
  );
  const [reference, setReference] = useRamInput(
    "$expense:" + expense.id,
    "reference",
    "",
  );
  const [confirm, setConfirm] = useState(false);
  const [history, setHistory] = useState(false);
  const [receiptError, setReceiptError] = useState("");
  const { rights, busy, decide: sendDecision, removeReceipt: takeReceiptAway } =
    useExpenseAction(expense);
  const {
    canManageReceipts,
    canRemoveReceipts,
    canSubmit,
    canWithdraw,
    canReview,
    canOverrideBudget,
    canPay,
    canVoid,
  } = rights;
  const needsConfirmation = canSubmit || canReview || canPay || canVoid;
  // Only the fields that this person can see now
  const sent = useUnsavedForm(
    ((needsConfirmation || canWithdraw) && !!note) ||
      (canOverrideBudget && !!overrideReason) ||
      (canPay && (!!paidDate || method !== "bank_transfer" || !!reference)),
  );
  const saved = () => {
    // The page reads the expense again under a new key: sent text must not come back as typed text
    setNote("");
    setOverride("");
    setDate("");
    setMethod("bank_transfer");
    setReference("");
    sent();
    onClose();
  };
  const input = {
    note,
    overrideReason,
    paidDate,
    paymentMethod: method,
    paymentReference: reference,
  };
  const ready = (action: ExpenseAction) =>
    !busy &&
    (action === "withdraw" || confirm) &&
    !missingForDecision(action, input);
  const zone = w.work?.company.timezone;
  const personName = (id?: string) =>
    people.find((person) => person.id === id)?.name ??
    w.work?.people?.find((person) => person.id === id)?.name ??
    "Unknown person";
  const project = w.work?.projects?.find(
    (entry) => entry.id === expense.projectId,
  );
  const task = w.work?.tasks?.find((entry) => entry.id === expense.taskId);
  const department = w.work?.departments?.find(
    (entry) => entry.id === expense.departmentId,
  )?.name;
  const category = w.work?.expenseCategories?.find(
    (entry) => entry.id === expense.categoryId,
  )?.name;

  async function removeReceipt(receipt: NativeExpense["receipts"][number]) {
    setReceiptError("");
    const failure = await takeReceiptAway(
      receipt.id,
      () =>
        confirmAction({
          title: "Remove this receipt?",
          description: `${receipt.fileName} will be removed from this expense draft.`,
          confirmLabel: "Remove receipt",
        }),
      onEvidenceAdded,
    );
    setReceiptError(failure);
  }
  async function decide(action: ExpenseAction) {
    if (!ready(action)) return;
    const result = await sendDecision(action, input, saved);
    if (result.kind === "nothing") return;
    if (result.kind === "done" && result.refreshed) {
      feedback(
        {
          submit: "Expense submitted for approval.",
          withdraw: "Expense withdrawn.",
          approve: "Expense approved.",
          reject: "Expense rejected.",
          pay: "Payment recorded.",
          void: "Expense voided.",
        }[result.action],
      );
      return;
    }
    const message =
      result.kind === "unknown" ||
      result.kind === "unchanged" ||
      result.kind === "changed"
        ? lostAnswerWords[result.kind]
        : (result.error as Error).message;
    w.setError(message);
    if (result.kind === "done") {
      feedback("Expense updated. Refresh to see the latest details.", "warning");
      return;
    }
    if ("detail" in result && result.detail) onReadAgain(result.detail);
    feedback(message, "error");
    // Perhaps the expense itself is gone for this person: only a new read may show it again
    if (result.kind === "refused" && isRefused(result.error)) onEvidenceAdded();
  }
  return (
    <Box style={copyStyle.stack}>
      <ScreenHeading title={expense.title} eyebrow={expense.code} />
      <Surface>
        <Text style={mobileUI.eyebrow}>
          {expense.status.replaceAll("_", " ")}
        </Text>
        <Text style={mobileUI.amount}>
          {formatExactMoney(expense.amountMinor, expense.currency)}
        </Text>
        <Text style={ui.subtitle}>Expense version {expense.version}</Text>
        <Text style={copyStyle.text}>
          {expense.vendor} · {formatWorkDate(expense.expenseDate, zone)}
        </Text>
        <Text style={copyStyle.text}>
          Invoice {expense.invoiceNumber || "unavailable"}
        </Text>
        {!!expense.description && (
          <Text style={ui.body}>{expense.description}</Text>
        )}
        {!!department && (
          <Text style={mobileUI.secondary}>Department · {department}</Text>
        )}
        {!!category && (
          <Text style={mobileUI.secondary}>Category · {category}</Text>
        )}
        {!!project && (
          <Text style={mobileUI.secondary}>Project · {project.name}</Text>
        )}
        {!!task && (
          <Text style={mobileUI.secondary}>
            Task · {task.code} {task.title}
          </Text>
        )}
      </Surface>
      {!!expense.reviewedBy &&
        ["approved", "paid", "rejected"].includes(expense.status) && (
          <Surface>
            <SectionHeading
              title={
                expense.status === "rejected"
                  ? "Review record"
                  : "Approval record"
              }
            />
            <Text style={copyStyle.text}>
              {expense.status === "rejected" ? "Reviewed by" : "Approved by"}{" "}
              {personName(expense.reviewedBy)}
              {expense.reviewedAt
                ? ` · ${formatWorkDate(expense.reviewedAt, zone)}`
                : ""}
            </Text>
            {!!expense.reviewNote && (
              <Text style={copyStyle.text}>{expense.reviewNote}</Text>
            )}
            {!!expense.budgetOverrideReason && (
              <StatusNotice>
                Budget override recorded. {expense.budgetOverrideReason}
              </StatusNotice>
            )}
          </Surface>
        )}
      {expense.status === "paid" && (
        <Surface>
          <SectionHeading title="Recorded payment" />
          {!!expense.paidDate && (
            <Text style={copyStyle.text}>
              Payment date · {formatWorkDate(expense.paidDate, zone)}
            </Text>
          )}
          {!!expense.paymentMethod && (
            <Text style={copyStyle.text}>
              Method ·{" "}
              {paymentMethods.find(
                (method) => method.value === expense.paymentMethod,
              )?.label ?? expense.paymentMethod}
            </Text>
          )}
          {!!expense.paymentReference && (
            <Text style={copyStyle.text}>
              Reference · {expense.paymentReference}
            </Text>
          )}
          {!!expense.paidBy && (
            <Text style={copyStyle.text}>
              Recorded by {personName(expense.paidBy)}
            </Text>
          )}
        </Surface>
      )}
      <Surface>
        <SectionHeading title="Receipts and evidence" />
        {!!receiptError && (
          <StatusNotice tone="error">{receiptError}</StatusNotice>
        )}
        {!!expense.receiptExceptionReason && (
          <Text style={copyStyle.text}>
            Receipt exception · {expense.receiptExceptionReason}
          </Text>
        )}
        {expense.receipts.length === 0 && (
          <Text style={ui.subtitle}>No receipt attached.</Text>
        )}
        {expense.receipts.map((r) => (
          <Box key={r.id} style={copyStyle.stack}>
            <Action
              title={`Inspect receipt: ${r.fileName}`}
              onPress={() =>
                void NativeMedia.downloadPath(
                  `/companies/${w.company}/expense-receipts/${r.id}`,
                  r.id,
                ).catch((e) => w.setError(e.message))
              }
            />
            {canRemoveReceipts && (
              <Action
                title="Remove receipt"
                accessibilityLabel={`Remove ${r.fileName}`}
                disabled={busy}
                onPress={() => void removeReceipt(r)}
              />
            )}
            <ExpenseReceiptAssistance expenseId={expense.id} receiptId={r.id} />
          </Box>
        ))}
        {canManageReceipts && (
          <CaptureControl
            scope={{
              serverOrigin: client.endpoint,
              companyId: w.company,
              userId: w.session?.user.id ?? "",
              targetKind: "expense",
              targetId: expense.id,
            }}
            label={"Receipt: " + expense.title}
            onUploaded={async () => {
              setConfirm(false);
              await w.refresh("finance");
              onEvidenceAdded();
            }}
          />
        )}
      </Surface>
      <Action
        title={history ? "Hide expense history" : "Show expense history"}
        accessibilityLabel="Expense history"
        expanded={history}
        onPress={() => setHistory((value) => !value)}
      />
      {history && (
        <Surface>
          <SectionHeading title="Expense history" />
          {!financeEvents.length && (
            <Text style={mobileUI.secondary}>
              No events recorded for this expense.
            </Text>
          )}
          {financeEvents.map((event) => (
            <Box key={event.id}>
              <Text style={mobileUI.recordTitle}>
                {event.action
                  .replace(/[_-]/g, " ")
                  .replace(/^./, (value) => value.toUpperCase())}
              </Text>
              <Text style={copyStyle.text}>{event.detail}</Text>
              <Text style={mobileUI.secondary}>
                {personName(event.userId)} ·{" "}
                {formatWorkDate(event.createdAt, zone)}
              </Text>
            </Box>
          ))}
        </Surface>
      )}
      {(needsConfirmation || canWithdraw) && (
        <Surface>
          <SectionHeading
            title={canPay ? "Record payment" : "Expense decision"}
          />
          {canSubmit && <Action title="Correct expense details" disabled={busy} onPress={onEdit} />}
          {canPay && (
            <Text style={ui.subtitle}>
              Record a payment that has already been made outside Workspace.
            </Text>
          )}
          <Text style={copyStyle.text}>Decision note</Text>
          <TextInput
            accessibilityLabel="Financial decision note"
            style={ui.input}
            placeholderTextColor={colors.secondary}
            placeholder={
              canReview
                ? "Explain the decision or request a correction"
                : "Optional"
            }
            value={note}
            editable={!busy}
            multiline
            textAlignVertical="top"
            onChangeText={setNote}
          />
          {canOverrideBudget && (
            <>
              <Text style={copyStyle.text}>Budget override reason</Text>
              <TextInput
                accessibilityLabel="Explicit budget override reason"
                style={ui.input}
                placeholderTextColor={colors.secondary}
                placeholder="Add a reason when overriding the budget"
                value={overrideReason}
                editable={!busy}
                multiline
                textAlignVertical="top"
                onChangeText={setOverride}
              />
            </>
          )}
          {canPay && (
            <>
              <DeadlinePicker
                calendarOnly
                label="Paid date"
                dateLabel="Paid date"
                date={paidDate}
                time=""
                timezone={w.work?.company.timezone ?? "UTC"}
                disabled={busy}
                onChange={({ date }) => setDate(date)}
              />
              <FilterBar
                label="Payment method"
                options={paymentMethods}
                value={method}
                disabled={busy}
                onChange={setMethod}
              />
              <Text style={copyStyle.text}>Payment reference</Text>
              <TextInput
                accessibilityLabel="Payment reference"
                style={ui.input}
                placeholderTextColor={colors.secondary}
                placeholder="Bank reference or payment record"
                value={reference}
                editable={!busy}
                onChangeText={setReference}
              />
            </>
          )}
          {needsConfirmation && (
            <Action
              title={
                confirm
                  ? "Reviewed this expense"
                  : "I reviewed this amount, date and evidence"
              }
              selected={confirm}
              disabled={busy}
              onPress={() => setConfirm((v) => !v)}
            />
          )}
          {canSubmit && (
            <Action
              primary
              disabled={!ready("submit")}
              title="Submit this draft"
              onPress={() => void decide("submit")}
            />
          )}
          {canWithdraw && (
            <Action
              disabled={busy}
              title="Withdraw to draft"
              onPress={() => void decide("withdraw")}
            />
          )}
          {canReview && (
            <>
              <Text style={ui.subtitle}>
                Enter at least 12 characters in the note to reject this expense.
              </Text>
              <Action
                primary
                disabled={!ready("approve")}
                title="Independently approve this version"
                onPress={() => void decide("approve")}
              />
              <Action
                disabled={!ready("reject")}
                title="Reject with correction reason"
                onPress={() => void decide("reject")}
              />
            </>
          )}
          {canPay && (
            <Action
              primary
              disabled={!ready("pay")}
              title="Record external payment"
              onPress={() => void decide("pay")}
            />
          )}
          {canVoid && (
            <>
              <Text style={ui.subtitle}>
                Voiding is final and keeps this expense in the audit history. Enter a decision note of 12 to 4,000 characters.
              </Text>
              <Action
                title="Void this expense"
                disabled={!ready("void")}
                onPress={() => void decide("void")}
              />
            </>
          )}
          {busy && (
            <Text style={ui.subtitle} accessibilityRole="progressbar">
              Saving expense decision…
            </Text>
          )}
        </Surface>
      )}
      <IntelligenceLauncher
        operation="report_explanation"
        choices={[
          {
            label: "Selected expense facts",
            source: {
              kind: "expense_fields",
              id: expense.id,
              expectedVersion: expense.version,
              selectedFieldSet: "economics",
            },
          },
        ]}
      />
    </Box>
  );
}
