import { useRef, useState } from "react";
import { Text, Box } from "./GluestackUI";
import { client, NativeApiError } from "./client";
import { Action, Sheet } from "./ConnectUI";
import DeadlinePicker from "./DeadlinePicker";
import { ExecutionField } from "./ExecutionControls";
import { EmptyState, FilterBar, RecordCard, SectionHeading, StatusNotice } from "./MobileUI";
import {
  useWorkspace,
  type NativeBudget,
  type NativeExpenseCategory,
} from "./Workspace";
import { formatExactMoney, parseExactMoney } from "../../shared/finance/money";
import { fiscalYearStart } from "../../shared/finance/summary";
import { copy } from "./copy";
import { useUnsavedForm } from "./features/shell/unsavedForm";

export function canManageFinance(role: string) {
  return ["founder", "ceo", "admin", "finance"].includes(role);
}

type Editor =
  | { kind: "budget"; record?: NativeBudget }
  | {
      kind: "category";
      record?: NativeExpenseCategory;
    };

export default function FinanceManagement({
  onClose,
}: {
  onClose: () => void;
}) {
  const w = useWorkspace();
  const [editor, setEditor] = useState<Editor>();
  const [tab, setTab] = useState("budgets");
  const budgets = w.work?.budgets ?? [];
  const categories = w.work?.expenseCategories ?? [];
  if (editor)
    return (
      <FinanceEditor editor={editor} onClose={() => setEditor(undefined)} />
    );

  return (
    <Sheet title="Manage finance" onClose={onClose}>
      <FilterBar
        label="Manage finance"
        value={tab}
        onChange={setTab}
        options={[
          { value: "budgets", label: "Budgets" },
          { value: "categories", label: "Categories" },
        ]}
      />
      {tab === "budgets" ? (
        <>
          <Action
            title="Set budget"
            primary
            onPress={() => setEditor({ kind: "budget" })}
          />
          {budgets.length === 0 && (
            <EmptyState
              title="No department budgets"
              description="Set a budget to define a spending amount and period."
            />
          )}
          {budgets.map((record) => (
            <RecordCard
              key={record.id}
              title={record.name}
              label={"Edit budget: " + record.name}
              status={record.status}
              detail={`${record.startDate} to ${record.endDate}`}
              trailing={formatExactMoney(record.amountMinor, record.currency)}
              onPress={() => setEditor({ kind: "budget", record })}
            />
          ))}
        </>
      ) : (
        <>
          <Action
            title="New expense category"
            primary
            onPress={() => setEditor({ kind: "category" })}
          />
          {categories.length === 0 && (
            <EmptyState
              title="No expense categories"
              description="Add a category so people can classify their expenses."
            />
          )}
          {categories.map((record) => (
            <RecordCard
              key={record.id}
              title={record.name}
              label={"Edit category: " + record.name}
              status={record.active ? "active" : "archived"}
              onPress={() => setEditor({ kind: "category", record })}
            />
          ))}
        </>
      )}
    </Sheet>
  );
}

function FinanceEditor({
  editor,
  onClose,
}: {
  editor: Editor;
  onClose: () => void;
}) {
  const w = useWorkspace();
  const work = w.work!;
  const budget = editor.kind === "budget" ? editor.record : undefined;
  const category = editor.kind === "category" ? editor.record : undefined;
  const [name, setName] = useState(editor.record?.name ?? "");
  const [color, setColor] = useState(category?.color ?? "#64748B");
  const [active, setActive] = useState(category?.active ?? true);
  const [receiptRequired, setReceiptRequired] = useState(
    category?.receiptRequired ?? true,
  );
  const [departmentId, setDepartment] = useState(
    budget?.departmentId ?? work.me.departmentId,
  );
  const [startDate, setStart] = useState(budget?.startDate ?? "");
  const [endDate, setEnd] = useState(budget?.endDate ?? "");
  const [amount, setAmount] = useState(
    budget ? (budget.amountMinor / 100).toFixed(2) : "",
  );
  const [status, setStatus] = useState(budget?.status ?? "active");
  const [notes, setNotes] = useState(budget?.notes ?? "");
  const [reason, setReason] = useState("");
  const values = JSON.stringify([
    name,
    color,
    active,
    receiptRequired,
    departmentId,
    startDate,
    endDate,
    amount,
    status,
    notes,
    reason,
  ]);
  const [opened] = useState(values);
  const sent = useUnsavedForm(values !== opened);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reconcile, setReconcile] = useState(false);
  const pending = useRef(false);
  const fixedPeriod = !!budget && budget.status !== "draft";
  const statusOptions =
    budget?.status === "closed" || budget?.status === "active"
      ? ["active", "closed"]
      : ["draft", "active"];
  const prefix = editor.kind === "budget" ? "/budgets" : "/expense-categories";

  async function save() {
    if (
      pending.current ||
      reconcile ||
      !w.foreground ||
      !canManageFinance(work.me.role)
    )
      return;
    setError("");
    let fields: Record<string, unknown>;
    try {
      if (editor.kind === "budget") {
        if (startDate > endDate || startDate < "1900-01-01" || endDate > "2200-12-31")
          throw Error("Choose valid dates with the end on or after the budget start date.");
        const month = work.company.fiscalYearStartMonth;
        if (fiscalYearStart(startDate, month) !== fiscalYearStart(endDate, month))
          throw Error("A budget period must fit within one company financial year.");
        if (Array.from(name.trim()).length > 160 || Array.from(notes.trim()).length > 4000)
          throw Error("Use up to 160 characters for the budget name and 4,000 for notes.");
      }
      fields =
        editor.kind === "category"
          ? { name: name.trim(), color, active, receiptRequired }
          : {
              name: name.trim(),
              departmentId,
              startDate,
              endDate,
              amountMinor: parseExactMoney(amount, true),
              status,
              notes,
              ...(budget && reason.trim() ? { reason: reason.trim() } : {}),
            };
      if (fixedPeriod && (fields.amountMinor !== budget.amountMinor || status !== budget.status)) {
        const length = Array.from(reason.trim()).length;
        if (length < 12 || length > 4000) throw Error("Explain the budget change in 12 to 4,000 characters.");
      }
      if (editor.record) fields.version = editor.record.version;
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    pending.current = true;
    setBusy(true);
    const generation = client.generation;
    try {
      await client.request(
        `/companies/${w.company}${prefix}${editor.record ? "/" + editor.record.id : ""}`,
        editor.record ? "PATCH" : "POST",
        fields,
      );
      if (generation !== client.generation) return;
      sent();
      await w
        .refresh("finance")
        .catch(() =>
          w.setError("Saved. Refresh Finance to see the current record."),
        );
      if (generation === client.generation) onClose();
    } catch (e) {
      if (generation !== client.generation) return;
      if (
        !(e instanceof NativeApiError) ||
        e.status === 0 ||
        e.status === 409 ||
        e.status >= 500
      ) {
        setReconcile(true);
        setError(
          "Refresh the records and check the current result before trying again.",
        );
      } else setError(e.message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const locked = busy || reconcile;
  return (
    <Sheet
      keyboard
      busy={busy}
      title={
        editor.kind === "budget" ? "Department budget" : "Expense category"
      }
      onClose={onClose}
    >
      <SectionHeading
        title={editor.kind === "budget" ? "Budget details" : "Category details"}
      />
      <ExecutionField
        label="Name"
        value={name}
        onChange={setName}
        disabled={locked}
      />
      {editor.kind === "category" ? (
        <Box style={copy.stack}>
          <ExecutionField
            label="Colour (hex)"
            value={color}
            onChange={setColor}
            disabled={locked}
          />
          <Action
            title="Category is active"
            selected={active}
            disabled={locked}
            onPress={() => setActive(!active)}
          />
          <Action
            title="Receipt required"
            selected={receiptRequired}
            disabled={locked}
            onPress={() => setReceiptRequired(!receiptRequired)}
          />
        </Box>
      ) : (
        <Box style={copy.stack}>
          <SectionHeading title="Budget period" />
          {fixedPeriod ? (
            <Text style={copy.text}>
              {work.departments.find((d) => d.id === departmentId)?.name} ·{" "}
              {startDate} to {endDate}
            </Text>
          ) : (
            <>
              <FilterBar
                label="Department"
                value={departmentId}
                disabled={locked}
                options={work.departments.map((d) => ({
                  value: d.id,
                  label: d.name,
                }))}
                onChange={(value) => {
                  if (!locked) setDepartment(value);
                }}
              />
              <DeadlinePicker
                calendarOnly
                date={startDate}
                time=""
                timezone={work.company.timezone}
                label="Budget starts"
                dateLabel="Budget start date"
                disabled={locked}
                onChange={({ date }) => setStart(date)}
              />
              <DeadlinePicker
                calendarOnly
                date={endDate}
                time=""
                timezone={work.company.timezone}
                label="Budget ends"
                dateLabel="Budget end date"
                disabled={locked}
                onChange={({ date }) => setEnd(date)}
              />
            </>
          )}
          <ExecutionField
            label={`Budget amount (${work.company.currency})`}
            value={amount}
            onChange={setAmount}
            disabled={locked}
          />
          <FilterBar
            label="Budget status"
            value={status}
            disabled={locked}
            options={statusOptions.map((value) => ({
              value,
              label: value[0].toUpperCase() + value.slice(1),
            }))}
            onChange={(value) => {
              if (!locked) setStatus(value);
            }}
          />
          <ExecutionField
            label="Budget notes"
            value={notes}
            onChange={setNotes}
            disabled={locked}
            multiline
          />
          {fixedPeriod && (
            <ExecutionField
              label="Reason for controlled change"
              value={reason}
              onChange={setReason}
              disabled={locked}
              multiline
            />
          )}
        </Box>
      )}
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
      {reconcile ? (
        <Action
          title="Refresh finance records"
          onPress={() => {
            void w
              .refresh("finance")
              .then(onClose)
              .catch(() => setError("Finance could not be refreshed."));
          }}
        />
      ) : (
        <Action
          title={editor.record ? "Save changes" : "Create record"}
          primary
          busy={busy}
          disabled={
            busy ||
            !name.trim() ||
            (editor.kind === "budget" &&
              (!departmentId || !startDate || !endDate || !amount))
          }
          onPress={() => void save()}
        />
      )}
    </Sheet>
  );
}
