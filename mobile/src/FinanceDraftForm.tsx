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
import { copy as copyStyle } from "./copy";
import { companyDate } from "./workDates";
import { colors } from "./mobileTheme";
import { useUnsavedForm } from "./features/shell/unsavedForm";
import {
  activeCategories,
  allowedDepartments,
  canWriteExpense,
  draftOf,
  prepareExpense,
  tasksForExpense,
  withDepartment,
  withProject,
  withTask,
  type ExpenseDraft,
} from "./features/expenses/expenseRules";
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
  const baseline = draftOf(expense, w.work?.me.departmentId);
  const [draft, setDraft, retire] = useRamInput(form, "draft", baseline);
  // The saved expense can change while the form is open. That is not typing.
  const [opened] = useState(baseline);
  const sent = useUnsavedForm(
    ![opened, baseline].some((saved) => JSON.stringify(saved) === JSON.stringify(draft)),
  );
  const m = useExecutionMutation(form);
  const [error, setError] = useState("");
  const [linking, setLinking] = useState(false);
  const editable = canWriteExpense({
    role: w.work?.me.role,
    financeScope: w.work?.financeScope,
    userId: w.session?.user.id,
    expense,
  });
  const ready = w.foreground && !!w.work && editable;
  const stale = !!expense && draft.version !== expense.version;
  const frozen = !!m.attempt || m.busy;
  const departments = allowedDepartments(w.work?.departments ?? [], w.work?.me);
  const categories = activeCategories(w.work?.expenseCategories ?? []);
  const category = w.work?.expenseCategories?.find((c) => c.id === draft.categoryId);
  const needsReplacement = !m.attempt && !!draft.categoryId && !category?.active;
  const zone = w.work?.company.timezone || "UTC";
  const today = companyDate(new Date(), zone);
  const prepareDraft = () =>
    prepareExpense(
      draft,
      {
        departments,
        categories: w.work?.expenseCategories ?? [],
        // Midnight may have passed since the form was drawn
        today: companyDate(new Date(), zone),
        zone,
      },
      !!expense,
    );
  async function submit() {
    if (!ready || stale || m.busy) return;
    setError("");
    try {
      const authored = draft;
      const payload = m.attempt?.payload ?? prepareDraft();
      const path = expense ? "/expenses/" + encodeURIComponent(expense.id) : "/expenses";
      await m.execute<{ id: string }>(path, payload, expense ? "PATCH" : "POST", (r) => {
        retire(authored);
        sent();
        feedback(expense ? "Expense corrections saved." : "Expense draft saved.");
        onCreated(r.id);
      });
    } catch (e) {
      if (!expense || !m.error) setError((e as Error).message);
    }
  }
  const set = (key: Exclude<keyof ExpenseDraft, "version">, value: string) =>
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
      keyboard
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
        timezone={zone}
        label="Expense date"
        dateLabel="Expense date"
        disabled={frozen}
        onChange={({ date }) => set("expenseDate", date)}
      />
      <Text style={ui.subtitle}>Last allowed date is {today} in {zone}.</Text>
      {ready && (
        <Box style={copyStyle.stack}>
          <SectionHeading title="Expense department" />
          {departments.map((d) => (
            <Action
              key={d.id}
              title={d.name}
              selected={draft.departmentId === d.id}
              disabled={frozen}
              onPress={() => setDraft((old) => withDepartment(old, d.id))}
            />
          ))}
          <SectionHeading title="Expense category" />
          {needsReplacement && (
            <StatusNotice tone="error">
              {category ? `${category.name} (archived)` : "Category unavailable"}. Choose an active category before saving.
            </StatusNotice>
          )}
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
          Leave blank to save a draft. If a receipt is required, attach it before submission or explain its absence in 12 to 4,000 characters. An exception also requires an approval note.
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
                key={draft.departmentId}
                departmentId={draft.departmentId}
                value={draft.projectId}
                disabled={frozen}
                onSelect={(p) => {
                  if (!p || p.departmentId === draft.departmentId)
                    setDraft((old) => withProject(old, p?.id ?? ""));
                }}
              />
              <SectionHeading title="Linked task" />
              <Action
                title="No task"
                selected={!draft.taskId}
                disabled={frozen}
                onPress={() => set("taskId", "")}
              />
              {tasksForExpense(w.work?.tasks ?? [], draft).map((t) => (
                <Action
                  key={t.id}
                  title={t.code ? `${t.code} · ${t.title}` : t.title}
                  selected={t.id === draft.taskId}
                  disabled={frozen}
                  onPress={() => setDraft((old) => withTask(old, t, w.work?.projects))}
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
          (!m.attempt && (!draft.title || !draft.vendor || !draft.expenseDate || !category?.active || !draft.departmentId))
        }
        onPress={() => void submit()}
      />
    </Sheet>
  );
}
