import { Text, TextInput, Box } from "./GluestackUI";
import { useState } from "react";
import DeadlinePicker from "./DeadlinePicker";
import { NativeProjectChoice } from "./ExecutionControls";
import { Sheet, Action, ui } from "./ConnectUI";
import { SectionHeading, StatusNotice } from "./MobileUI";
import { useRamInput } from "./ramInput";
import { useExecutionMutation } from "./execution";
import { useWorkspace, type NativeExpense } from "./Workspace";
import { useFeedback } from "./feedback";
import { parseExactMoney } from "../../shared/finance/money";
import { copy as copyStyle } from "./copy";
import { colors } from "./mobileTheme";
export default function FinanceDraftForm({
  onClose,
  onCreated,
  expense,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
  expense?: NativeExpense;
}) {
  const w = useWorkspace();
  const feedback = useFeedback();
  const form = "$finance-draft:" + (expense?.id ?? "new");
  const savedMinor = expense ? String(expense.amountMinor).padStart(3, "0") : "";
  const baseline = {
    title: expense?.title ?? "",
    vendor: expense?.vendor ?? "",
    invoiceNumber: expense?.invoiceNumber ?? "",
    expenseDate: expense?.expenseDate ?? "",
    amount: savedMinor ? savedMinor.slice(0, -2) + "." + savedMinor.slice(-2) : "",
    departmentId: expense?.departmentId ?? w.work?.me.departmentId ?? "",
    categoryId: expense?.categoryId ?? "",
    description: expense?.description ?? "",
    receiptExceptionReason: expense?.receiptExceptionReason ?? "",
    projectId: expense?.projectId ?? "",
    taskId: expense?.taskId ?? "",
    version: expense?.version ?? 0,
  };
  const [draft, setDraft, retire] = useRamInput(form, "draft", baseline);
  const m = useExecutionMutation(form);
  const [error, setError] = useState("");
  const [linking, setLinking] = useState(false);
  const editable = !expense || (expense.createdBy === w.session?.user.id &&
    ["draft", "rejected"].includes(expense.status) && w.work?.me.role !== "viewer");
  const ready = w.foreground && !!w.work && editable;
  const stale = !!expense && draft.version !== expense.version;
  const frozen = !!m.attempt || m.busy;
  const authority = ["founder", "ceo", "admin", "finance"].includes(
    w.work?.me.role ?? "",
  );
  const departments = (w.work?.departments ?? []).filter(
    (d) => authority || d.id === w.work?.me.departmentId,
  );
  const categories = (w.work?.expenseCategories ?? []).filter((c) => c.active || c.id === expense?.categoryId);
  async function submit() {
    if (!ready || stale) return;
    try {
      const authored = draft;
      const { amount, version, ...fields } = draft;
      const payload = m.attempt?.payload ?? {
        ...fields,
        ...(expense ? { version } : {}),
        amountMinor: parseExactMoney(amount),
      };
      const path = expense ? "/expenses/" + encodeURIComponent(expense.id) : "/expenses";
      await m.execute<{ id: string }>(path, payload, expense ? "PATCH" : "POST", (r) => {
        retire(authored);
        feedback(expense ? "Expense corrections saved." : "Expense draft saved.");
        onCreated(r.id);
      });
    } catch (e) {
      if (!expense || !m.error) setError((e as Error).message);
    }
  }
  const set = (key: Exclude<keyof typeof draft, "version">, value: string) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const amountLabel = ready ? `Amount (${w.work?.company.currency})` : "Amount";
  const fields = [
    { key: "title", label: "Expense title", placeholder: "What was purchased?" },
    { key: "vendor", label: "Vendor", placeholder: "Supplier or payee" },
    {
      key: "invoiceNumber",
      label: "Invoice number",
      placeholder: "Optional",
    },
    { key: "amount", label: amountLabel, placeholder: "0.00" },
  ] as const;
  return (
    <Sheet
      title={expense ? "Correct expense" : "New expense draft"}
      onClose={onClose}
      busy={m.busy}
    >
      <SectionHeading
        title="Purchase details"
        description={expense ? "Review the saved details and correct the claim before submitting it again." : "Save the details now and review your draft before submission."}
      />
      {!ready && (
        <Text style={ui.subtitle} accessibilityRole="progressbar">
          Checking current finance access…
        </Text>
      )}
      {fields.map(({ key, label, placeholder }) => (
        <Box key={key}>
          <Text style={copyStyle.text}>{label}</Text>
          <TextInput
            style={ui.input}
            accessibilityLabel={label}
            placeholder={placeholder}
            placeholderTextColor={colors.secondary}
            keyboardType={key === "amount" ? "decimal-pad" : "default"}
            value={draft[key]}
            editable={!frozen}
            onChangeText={(value) => set(key, value)}
          />
        </Box>
      ))}
      <DeadlinePicker
        calendarOnly
        date={draft.expenseDate}
        time=""
        timezone={w.work?.company.timezone ?? "UTC"}
        label="Expense date"
        dateLabel="Expense date"
        disabled={frozen}
        onChange={({ date }) => set("expenseDate", date)}
      />
      {ready && (
        <Box style={copyStyle.stack}>
          <SectionHeading title="Expense department" />
          {departments.map((d) => (
            <Action
              key={d.id}
              title={d.name}
              selected={draft.departmentId === d.id}
              disabled={frozen}
              onPress={() => setDraft((old) => ({
                ...old, departmentId: d.id,
                ...(old.departmentId !== d.id ? { projectId: "", taskId: "" } : {}),
              }))}
            />
          ))}
          <SectionHeading title="Expense category" />
          {categories.map((c) => (
            <Action
              key={c.id}
              title={c.name}
              selected={draft.categoryId === c.id}
              disabled={frozen}
              onPress={() => set("categoryId", c.id)}
            />
          ))}
          {categories.length === 0 && (
            <Text style={ui.subtitle}>
              Ask your finance team to enable a category before saving.
            </Text>
          )}
        </Box>
      )}
      <SectionHeading title="Review context" />
      <Box>
        <Text style={copyStyle.text}>Business purpose</Text>
        <TextInput
          accessibilityLabel="Business purpose"
          placeholder="Explain what this expense was for"
          placeholderTextColor={colors.secondary}
          value={draft.description}
          editable={!frozen}
          onChangeText={(value) => set("description", value)}
          multiline
          textAlignVertical="top"
          style={ui.input}
        />
      </Box>
      <Box>
        <Text style={copyStyle.text}>Receipt exception reason</Text>
        <Text style={ui.subtitle}>
          Explain why a required receipt is unavailable.
        </Text>
        <TextInput
          accessibilityLabel="Receipt exception reason"
          placeholder="Enter a reason"
          placeholderTextColor={colors.secondary}
          value={draft.receiptExceptionReason}
          editable={!frozen}
          onChangeText={(value) => set("receiptExceptionReason", value)}
          multiline
          textAlignVertical="top"
          style={ui.input}
        />
      </Box>
      {ready && (
        <>
          <Action
            title={
              linking
                ? "Hide linked work"
                : draft.projectId || draft.taskId
                  ? "Review linked work"
                  : "Link a project or task"
            }
            expanded={linking}
            onPress={() => setLinking((value) => !value)}
          />
          {linking && (
            <Box style={copyStyle.stack}>
              <NativeProjectChoice
                value={draft.projectId}
                disabled={frozen}
                onSelect={(p) => {
                  if (!p || p.departmentId === draft.departmentId)
                    setDraft((old) => ({
                      ...old, projectId: p?.id ?? "",
                      ...(old.projectId !== (p?.id ?? "") ? { taskId: "" } : {}),
                    }));
                }}
              />
              <SectionHeading title="Linked task" />
              <Action
                title="No task"
                selected={!draft.taskId}
                disabled={frozen}
                onPress={() => set("taskId", "")}
              />
              {w.work?.tasks
                ?.filter(
                  (t) =>
                    t.departmentId === draft.departmentId &&
                    (!draft.projectId || t.projectId === draft.projectId),
                )
                .map((t) => (
                  <Action
                    key={t.id}
                    title={t.title}
                    selected={t.id === draft.taskId}
                    disabled={frozen}
                    onPress={() => set("taskId", t.id)}
                  />
                ))}
            </Box>
          )}
        </>
      )}
      {!!(m.error || error) && <StatusNotice tone="error">{m.error || error}</StatusNotice>}
      {stale && (
        <StatusNotice tone="error" action={<Action title="Load saved values" onPress={() => setDraft(baseline)} />}>
          This expense changed since you opened it. Load the latest values before saving.
        </StatusNotice>
      )}
      {m.attempt && (
        <StatusNotice tone="error">
          Result unknown. Retry the same frozen draft. Before abandoning,
          inspect the ledger: prior work may already exist.
        </StatusNotice>
      )}
      <Action
        primary
        busy={m.busy}
        title={
          m.busy ? "Saving draft…" : m.attempt ? "Retry same draft" : expense ? "Save corrections" : "Save expense draft"
        }
        disabled={
          !ready ||
          stale ||
          m.busy ||
          !draft.title ||
          !draft.vendor ||
          !draft.expenseDate ||
          !draft.categoryId ||
          !draft.departmentId
        }
        onPress={() => void submit()}
      />
    </Sheet>
  );
}
