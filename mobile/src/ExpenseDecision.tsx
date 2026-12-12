import IntelligenceLauncher from "./IntelligenceLauncher";
import ExpenseReceiptAssistance from "./ExpenseReceiptAssistance";
import { formatExactMoney } from "../../shared/finance/money";
import CaptureControl from "./CaptureControl";
import DeadlinePicker from "./DeadlinePicker";
import { useRamInput } from "./ramInput";
import { useEffect, useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { Action, ui } from "./ConnectUI";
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
    expense: NativeExpense;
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
    readNativeDetail<{ expense: NativeExpense }>(
      (path) => client.request(path),
      `/companies/${w.company}/expenses/${props.expense.id}`,
      "expense",
    )
      .then((v) => {
        if (active && generation === client.generation)
          setLoaded({ scope, expense: v.expense });
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [w.company, scope, props.expense.id]);
  const detail = loaded?.scope === scope ? loaded.expense : null;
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
          <Action title="Close" onPress={props.onClose} />
        </Surface>
      ) : (
        <ExpenseDecisionBody
          key={scope}
          expense={detail}
          onClose={props.onClose}
          onEvidenceAdded={() => setEvidenceEpoch((e) => e + 1)}
        />
      )}
    </>
  );
}
function ExpenseDecisionBody({
  expense,
  onClose,
  onEvidenceAdded,
}: {
  expense: NativeExpense;
  onClose: () => void;
  onEvidenceAdded: () => void;
}) {
  const w = useWorkspace();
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
  const pending = useRef(false);
  const me = w.work?.me;
  const authority = ["founder", "ceo", "admin", "finance"].includes(
    me?.role ?? "",
  );
  const mine = expense.createdBy === me?.id;
  const reviewer =
    !mine &&
    (authority ||
      (me?.role === "head" && me.departmentId === expense.departmentId));
  const writable = !!me && me.role !== "viewer";
  const canSubmit =
    writable && mine && ["draft", "rejected"].includes(expense.status);
  const canWithdraw = writable && mine && expense.status === "submitted";
  const canReview = writable && reviewer && expense.status === "submitted";
  const canPay = writable && authority && !mine && expense.status === "approved";
  const needsConfirmation = canSubmit || canReview || canPay;
  async function decide(action: string) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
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
      onClose();
      await w.refresh("finance");
    } catch (e) {
      w.setError((e as Error).message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <View style={copyStyle.stack}>
      <Action disabled={busy} title="‹ Back" onPress={onClose} />
      <ScreenHeading title={expense.title} />
      <Surface>
        <Text style={mobileUI.eyebrow}>
          {expense.status.replaceAll("_", " ")}
        </Text>
        <Text style={mobileUI.amount}>
          {formatExactMoney(expense.amountMinor, expense.currency)}
        </Text>
        <Text style={ui.subtitle}>Expense version {expense.version}</Text>
        <Text style={copyStyle.text}>{expense.vendor} · {expense.expenseDate}</Text>
        <Text style={copyStyle.text}>
          Invoice {expense.invoiceNumber || "unavailable"}
        </Text>
        {!!expense.description && <Text style={ui.body}>{expense.description}</Text>}
      </Surface>
      <Surface>
        <SectionHeading title="Receipts and evidence" />
        {!!expense.receiptExceptionReason && (
          <Text style={copyStyle.text}>
            Receipt exception · {expense.receiptExceptionReason}
          </Text>
        )}
        {expense.receipts.length === 0 && (
          <Text style={ui.subtitle}>No receipt attached.</Text>
        )}
        {expense.receipts.map((r) => (
          <View key={r.id} style={copyStyle.stack}>
            <Action
              title={`Inspect receipt: ${r.fileName}`}
              onPress={() =>
                void NativeMedia.downloadPath(
                  `/companies/${w.company}/expense-receipts/${r.id}`,
                  r.id,
                ).catch((e) => w.setError(e.message))
              }
            />
            <ExpenseReceiptAssistance expenseId={expense.id} receiptId={r.id} />
          </View>
        ))}
        {writable && (mine || authority) && (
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
      {(needsConfirmation || canWithdraw) && (
        <Surface>
          <SectionHeading title={canPay ? "Record payment" : "Expense decision"} />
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
              canReview ? "Explain the decision or request a correction" : "Optional"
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
    </View>
  );
}
