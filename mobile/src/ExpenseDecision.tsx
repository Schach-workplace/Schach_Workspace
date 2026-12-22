import IntelligenceLauncher from "./IntelligenceLauncher";
import ExpenseReceiptAssistance from "./ExpenseReceiptAssistance";
import FinanceDraftForm from "./FinanceDraftForm";
import { formatExactMoney } from "../../shared/finance/money";
import CaptureControl from "./CaptureControl";
import DeadlinePicker from "./DeadlinePicker";
import { useRamInput } from "./ramInput";
import { useEffect, useRef, useState } from "react";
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
import { readNativeDetail } from "./readScopes";
import NativeMedia from "./Media";
import { useWorkspace, type NativeExpense } from "./Workspace";
import { copy as copyStyle } from "./copy";
import { colors } from "./mobileTheme";
import { formatWorkDate } from "./workDates";
import { confirmAction } from "./confirmAction";
import type { TaskPerson } from "./TaskFacts";

type ExpenseHistory = {
  id: string;
  userId: string;
  action: string;
  detail: string;
  createdAt: string;
};
type ExpenseDetail = {
  expense: NativeExpense;
  people?: TaskPerson[];
  financeEvents?: ExpenseHistory[];
};

// These values match the accepted methods in the expense transition API.
const paymentMethods = [
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "cash", label: "Cash" },
  { value: "other", label: "Other" },
] as const;

export default function ExpenseDecision(props: {
  expense: NativeExpense;
  onClose: () => void;
}) {
  const w = useWorkspace();
  const [evidenceEpoch, setEvidenceEpoch] = useState(0);
  const [readAttempt, setReadAttempt] = useState(0);
  const [editing, setEditing] = useState("");
  const editScope = JSON.stringify([w.company, props.expense.id, w.session?.user.id, w.policyEpoch]);
  if (editing && (!w.foreground || editing !== editScope)) setEditing("");
  const scope = [
    evidenceEpoch,
    readAttempt,
    w.company,
    w.session?.user.id,
    w.recordEpoch,
    w.attentionEpoch,
    w.foreground,
    client.generation,
    w.work?.readBasis,
    w.work?.me.role,
    props.expense.id,
    props.expense.version,
  ].join(":");
  const [loaded, setLoaded] = useState<{
    scope: string;
    detail: ExpenseDetail;
  } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const generation = client.generation;
    void Promise.resolve().then(() => {
      if (active) {
        setLoaded(null);
        setError("");
      }
    });
    readNativeDetail<ExpenseDetail>(
      (path) => client.request(path),
      `/companies/${w.company}/expenses/${props.expense.id}`,
      "expense",
    )
      .then((v) => {
        if (active && generation === client.generation)
          setLoaded({ scope, detail: v });
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [w.company, scope, props.expense.id]);
  const detail = loaded?.scope === scope ? loaded.detail : null;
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
                  onPress={() => setReadAttempt((value) => value + 1)}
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
          key={scope}
          expense={detail.expense}
          people={detail.people ?? []}
          financeEvents={detail.financeEvents ?? []}
          onClose={props.onClose}
          onEvidenceAdded={() => setEvidenceEpoch((e) => e + 1)}
          onEdit={() => setEditing(editScope)}
        />
      )}
      {detail && editing === editScope && (
        <FinanceDraftForm expense={detail.expense} onClose={() => setEditing("")}
          onCreated={() => {
            setEditing("");
            setReadAttempt((value) => value + 1);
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
  onEdit,
}: {
  expense: NativeExpense;
  people: TaskPerson[];
  financeEvents: ExpenseHistory[];
  onClose: () => void;
  onEvidenceAdded: () => void;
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
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(false);
  const [receiptError, setReceiptError] = useState("");
  const pending = useRef(false);
  const me = w.work?.me;
  const authority = ["founder", "ceo", "admin", "finance"].includes(
    me?.role ?? "",
  );
  const mine = expense.createdBy === me?.id;
  const reviewer =
    !mine &&
    (authority ||
      (me?.role === "head" && !!me.departmentId && me.departmentId === expense.departmentId));
  const writable = !!me && me.role !== "viewer";
  const canManageReceipts = writable && (mine || authority);
  const canSubmit =
    writable && mine && ["draft", "rejected"].includes(expense.status);
  const canWithdraw = writable && mine && expense.status === "submitted";
  const canReview = writable && reviewer && expense.status === "submitted";
  const canPay =
    writable && authority && !mine && expense.status === "approved";
  const canVoid = writable && (expense.status === "approved"
    ? reviewer
    : mine && ["draft", "rejected", "submitted"].includes(expense.status));
  const needsConfirmation = canSubmit || canReview || canPay || canVoid;
  const voidNoteLength = [...note.trim()].length;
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
    if (pending.current || !canManageReceipts || expense.status !== "draft")
      return;
    const generation = client.generation;
    if (
      !(await confirmAction({
        title: "Remove this receipt?",
        description: `${receipt.fileName} will be removed from this expense draft.`,
        confirmLabel: "Remove receipt",
      }))
    )
      return;
    if (pending.current || client.generation !== generation) return;
    pending.current = true;
    setBusy(true);
    setReceiptError("");
    try {
      await client.request(
        `/companies/${w.company}/expenses/${expense.id}/receipts/${receipt.id}`,
        "DELETE",
      );
      if (client.generation !== generation) return;
      onEvidenceAdded();
      await w.refresh("finance");
    } catch (failure) {
      if (client.generation === generation)
        setReceiptError(
          failure instanceof Error
            ? failure.message
            : "Unable to remove this receipt.",
        );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  async function decide(action: "submit" | "withdraw" | "approve" | "reject" | "pay" | "void") {
    if (pending.current) return;
    if (action === "void" && (!canVoid || !confirm || voidNoteLength < 12 || voidNoteLength > 4000)) return;
    pending.current = true;
    setBusy(true);
    let committed = false;
    try {
      await client.request(
        `/companies/${w.company}/expenses/${expense.id}/transition`,
        "POST",
        {
          version: expense.version,
          action,
          note,
          overrideReason: action === "approve" ? overrideReason : "",
          ...(action === "pay"
            ? { paidDate, paymentMethod: method, paymentReference: reference }
            : {}),
        },
      );
      committed = true;
      onClose();
      await w.refresh("finance");
      const message = {
        submit: "Expense submitted for approval.",
        withdraw: "Expense withdrawn.",
        approve: "Expense approved.",
        reject: "Expense rejected.",
        pay: "Payment recorded.",
        void: "Expense voided.",
      }[action];
      feedback(message);
    } catch (e) {
      const message = (e as Error).message;
      w.setError(message);
      if (committed) feedback("Expense updated. Refresh to see the latest details.", "warning");
      else feedback(message, "error");
    } finally {
      pending.current = false;
      setBusy(false);
    }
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
            {canManageReceipts && expense.status === "draft" && (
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
          {authority && canReview && (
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
              disabled={busy || !confirm}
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
                disabled={busy || !confirm}
                title="Independently approve this version"
                onPress={() => void decide("approve")}
              />
              <Action
                disabled={busy || !confirm || note.trim().length < 12}
                title="Reject with correction reason"
                onPress={() => void decide("reject")}
              />
            </>
          )}
          {canPay && (
            <Action
              primary
              disabled={busy || !confirm || !paidDate || !reference}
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
                disabled={busy || !confirm || voidNoteLength < 12 || voidNoteLength > 4000}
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
