import { Text, TextInput, View } from "react-native";
import { useState } from "react";
import DeadlinePicker from "./DeadlinePicker";
import { NativeProjectChoice } from "./ExecutionControls";
import { Sheet, Action, ui } from "./ConnectUI";
import { SectionHeading, StatusNotice } from "./MobileUI";
import { useRamInput } from "./ramInput";
import { useExecutionMutation } from "./execution";
import { useWorkspace } from "./Workspace";
import { useFeedback } from "./feedback";
import { parseExactMoney } from "../../shared/finance/money";
import { copy as copyStyle } from "./copy";
import { colors } from "./mobileTheme";
export default function FinanceDraftForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const w = useWorkspace();
  const feedback = useFeedback();
  const form = "$finance-draft:new";
  const [draft, setDraft, retire] = useRamInput(form, "draft", {
    title: "",
    vendor: "",
    invoiceNumber: "",
    expenseDate: "",
    amount: "",
    departmentId: w.work?.me.departmentId ?? "",
    categoryId: "",
    description: "",
    receiptExceptionReason: "",
    projectId: "",
    taskId: "",
  });
  const m = useExecutionMutation(form);
  const [error, setError] = useState("");
  const [linking, setLinking] = useState(false);
  const ready = w.foreground && !!w.work;
  const frozen = !!m.attempt || m.busy;
  const authority = ["founder", "ceo", "admin", "finance"].includes(
    w.work?.me.role ?? "",
  );
  const departments = (w.work?.departments ?? []).filter(
    (d) => authority || d.id === w.work?.me.departmentId,
  );
  const categories = (w.work?.expenseCategories ?? []).filter((c) => c.active);
  async function submit() {
    if (!ready) return;
    try {
      const authored = draft;
      const { amount, ...fields } = draft;
      const payload = m.attempt?.payload ?? {
        ...fields,
        amountMinor: parseExactMoney(amount),
      };
      await m.execute<{ id: string }>("/expenses", payload, "POST", (r) => {
        retire(authored);
        feedback("Expense draft saved.");
        onCreated(r.id);
      });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const set = (key: keyof typeof draft, value: string) =>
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
      title="New expense draft"
      onClose={onClose}
      busy={m.busy}
    >
      <SectionHeading
        title="Purchase details"
        description="Save the details now and review your draft before submission."
      />
      {!ready && (
        <Text style={ui.subtitle} accessibilityRole="progressbar">
          Checking current finance access…
        </Text>
      )}
      {fields.map(({ key, label, placeholder }) => (
        <View key={key}>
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
        </View>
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
        <View style={copyStyle.stack}>
          <SectionHeading title="Expense department" />
          {departments.map((d) => (
            <Action
              key={d.id}
              title={d.name}
              selected={draft.departmentId === d.id}
              disabled={frozen}
              onPress={() => set("departmentId", d.id)}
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
        </View>
      )}
      <SectionHeading title="Review context" />
      <View>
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
      </View>
      <View>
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
      </View>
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
            <View style={copyStyle.stack}>
              <NativeProjectChoice
                value={draft.projectId}
                disabled={frozen}
                onSelect={(p) => {
                  if (!p || p.departmentId === draft.departmentId)
                    set("projectId", p?.id ?? "");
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
            </View>
          )}
        </>
      )}
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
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
          m.busy ? "Saving draft…" : m.attempt ? "Retry same draft" : "Save expense draft"
        }
        disabled={
          !ready ||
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
