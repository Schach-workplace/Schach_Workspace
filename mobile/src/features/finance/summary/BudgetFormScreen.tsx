// No drawing: follows NewExpense
// M5-T08.3: create, change, start, close and open a budget again. The rules are in useBudgets.
import { router, usePreventRemove } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, View, type TextInputInstance } from "react-native";
import { formatWorkDate } from "../../../workDates";
import { ActionStrip } from "../../../ui/ActionStrip";
import { AmountField } from "../../../ui/AmountField";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { DateChoice } from "../../../ui/DateChoice";
import { Field, FieldFrame } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { RadioRow } from "../../../ui/RadioRow";
import { ScreenState } from "../../../ui/ScreenState";
import { SelectField } from "../../../ui/SelectField";
import { space } from "../../../ui/theme";
import { hasMoneyRights } from "../../expenses/expenseRules";
import { notAvailableText } from "../../shell/accessRule";
import { keptForms } from "../../shell/keepForm";
import { phoneOffline } from "../../shell/connection";
import { PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { WorkData } from "../../shell/workspaceTypes";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";
import {
  budgetDays,
  budgetDraftOf,
  budgetFields,
  budgetForm,
  budgetNote,
  budgetProblems,
  budgetSavedTitle,
  budgetStatuses,
  hasStarted,
  needsReason,
  useFinanceSave,
  useKeptDraft,
  type BudgetField,
} from "./useBudgets";

export type BudgetFormScreenProps = { budgetId?: string }; // without it: a new budget

const pageOf = (budgetId: string | undefined) => ({
  page: "/finance/budget",
  title: budgetId ? "Budget" : "New budget",
  offlineTitle: "A budget needs internet",
});

const STATUS = {
  draft: { label: "Draft", detail: "Not open yet. You can still change everything." },
  active: { label: "Active", detail: "Open. After the start the department and the days are fixed." },
  closed: { label: "Closed", detail: "Finished. You can open it again with a reason." },
} as const;

export function BudgetFormScreen({ budgetId }: BudgetFormScreenProps) {
  const w = useWorkspace();
  const say = useMessage();
  const [round, setRound] = useState(0);
  // A lost connection takes the data away for a moment: that is no other role, so the form stays
  const live = w.work?.company.id === w.company ? w.work : null;
  const [known, setKnown] = useState<WorkData | null>(live);
  if (live && live !== known) setKnown(live);
  const work = live ?? (known?.company.id === w.company ? known : null);

  if (!work)
    return (
      <PageFrame {...pageOf(budgetId)}>
        <Loading label="Loading the budget" />
      </PageFrame>
    );
  if (!hasMoneyRights(work.me.role))
    return (
      <PageFrame {...pageOf(budgetId)}>
        <ScreenState
          icon={icons.lock}
          title="You cannot change budgets"
          detail="Only your finance team and admins can do this."
        />
      </PageFrame>
    );

  async function loadAgain() {
    try {
      await w.refresh("finance");
      keptForms.drop(budgetForm(budgetId));
      setRound((old) => old + 1);
    } catch {
      say({
        kind: "failed",
        title: "The budget did not load",
        detail: "Check your internet, then try again.",
        action: { label: "Try again", onPress: () => void loadAgain() },
      });
    }
  }
  const key = [w.company, w.session?.user.id, w.policyEpoch, work.me.role, budgetId, round].join(":");
  return <BudgetPage key={key} work={work} budgetId={budgetId} onLoadAgain={() => void loadAgain()} />;
}

function BudgetPage({ work, budgetId, onLoadAgain }: { work: WorkData; budgetId?: string; onLoadAgain: () => void }) {
  const { company, refresh } = useWorkspace();
  const { strip } = useConnection();
  const say = useMessage();
  // Read once: a newer version must not change the fields while somebody types. The server says when it is old
  const [budget] = useState(() => work.budgets?.find(({ id }) => id === budgetId));
  const form = budgetForm(budgetId);
  const [clean] = useState(() => budgetDraftOf(budget, work.me.departmentId));
  const { draft, changed, update, forget } = useKeptDraft(form, clean, budget?.version);
  const { save, busy, lost, locked } = useFinanceSave("budgets");

  const [tried, setTried] = useState(false); // the button was pressed: now also show what is missing
  const [refusal, setRefusal] = useState<{ field?: BudgetField; text: string } | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [leaving, setLeaving] = useState<{ repeat: () => void } | null>(null);
  const inputs = useRef(new Map<BudgetField, TextInputInstance>());

  const freePage = usePreventRemove(changed && !locked, ({ repeat }) => {
    if (keptForms.has(form)) setLeaving({ repeat });
    else repeat();
  });

  if (budgetId && !budget)
    return (
      <PageFrame {...pageOf(budgetId)}>
        <ScreenState
          icon={icons.finance}
          title="Budget not available"
          detail={notAvailableText}
          action={{ label: "Load again", icon: icons.retry, onPress: onLoadAgain }}
        />
      </PageFrame>
    );

  const started = hasStarted(budget);
  const problems = budgetProblems(draft, {
    budget,
    departments: work.departments,
    fiscalMonth: work.company.fiscalYearStartMonth,
  });
  const errors: Partial<Record<BudgetField, string>> = {};
  if (!locked) {
    if (refusal?.field) errors[refusal.field] = refusal.text;
    for (const { field, text, missing } of problems) if (tried || !missing) errors[field] ??= text;
  }
  const set = (values: Partial<typeof draft>) => {
    if (locked) return;
    setRefusal(null);
    update(values);
  };
  function onInput(field: BudgetField, view: TextInputInstance | null) {
    if (view) inputs.current.set(field, view);
    else inputs.current.delete(field);
  }

  function leave() {
    freePage();
    if (router.canGoBack()) router.back();
    else router.dismissTo({ pathname: "/finance/summary", params: { company } });
  }

  async function submit() {
    const [first] = problems;
    if (first) {
      setTried(true);
      inputs.current.get(first.field)?.focus();
      say({ kind: "missing", title: budgetNote(problems), detail: first.text });
      return;
    }
    if (phoneOffline(strip)) {
      say({ kind: "failed", title: "Not saved yet", detail: "You are offline. Try again when you have internet." });
      return;
    }
    const answer = await save({ form, draft, record: budget, fields: budgetFields(draft, budget) });
    if (!answer) return;
    switch (answer.kind) {
      case "saved":
        forget();
        say({ kind: "done", title: budgetSavedTitle(draft.status, budget), detail: draft.name.trim() });
        leave();
        try {
          await refresh("finance");
        } catch {
          // The list reads itself again later. The budget is saved
        }
        return;
      case "refused":
        setRefusal(answer);
        if (answer.field) inputs.current.get(answer.field)?.focus();
        say({ kind: "refused", title: "Not saved yet", detail: answer.text });
        return;
      case "changed":
        say({
          kind: "failed",
          title: "Someone changed this budget",
          detail: "Load it again. What you changed here is not saved.",
          action: { label: "Load it again", onPress: onLoadAgain },
        });
        return;
      case "lost":
        say({
          kind: "failed",
          title: "We do not know if the budget was saved",
          detail: "Try again is safe. The app looks first.",
        });
    }
  }

  const department = work.departments.find(({ id }) => id === draft.departmentId)?.name;
  const currency = work.company.currency || "INR";
  return (
    <PageFrame
      {...pageOf(budgetId)}
      testID="budget-form"
      strip={
        <ActionStrip
          note={busy ? "Saving the budget" : lost ? "No answer yet" : budgetNote(problems)}
          noteIcon={icons.record}
        >
          <Button
            label={lost ? "Try again" : "Save budget"}
            kind="primary"
            icon={lost ? icons.retry : icons.check}
            busy={busy}
            busyLabel="Saving…"
            testID="budget-save"
            onPress={() => void submit()}
          />
        </ActionStrip>
      }
    >
      <View style={styles.all}>
        {lost ? (
          <Notice
            kind="red"
            icon={icons.lock}
            text="We do not know if the budget was saved. The form is locked. Try again is safe."
          />
        ) : null}
        <View pointerEvents={locked ? "none" : "auto"} style={styles.fields}>
          <Field
            ref={(view) => onInput("name", view)}
            label="Name"
            required
            value={draft.name}
            onChangeText={(name) => set({ name })}
            error={errors.name}
            testID="budget-name"
          />
          {started ? (
            <>
              <Field label="Department" value={department ?? "Not in the list any more"} editable={false} />
              <Field
                label="Days"
                value={`${formatWorkDate(draft.startDate)} to ${formatWorkDate(draft.endDate)}`}
                editable={false}
                multiline
                help="The department and the days are fixed after the start."
              />
            </>
          ) : (
            <>
              <SelectField
                label="Department"
                required
                value={department}
                error={errors.departmentId}
                onPress={() => setChoosing(true)}
              />
              <DateChoice
                label="Starts"
                required
                value={draft.startDate}
                onChange={(startDate) => set({ startDate })}
                timeZone={work.company.timezone || "UTC"}
                min={budgetDays.min}
                max={budgetDays.max}
                sheetTitle="Pick the first day"
                error={errors.startDate}
              />
              <DateChoice
                label="Ends"
                required
                value={draft.endDate}
                onChange={(endDate) => set({ endDate })}
                timeZone={work.company.timezone || "UTC"}
                min={draft.startDate || budgetDays.min}
                max={budgetDays.max}
                sheetTitle="Pick the last day"
                error={errors.endDate}
              />
            </>
          )}
          <AmountField
            ref={(view) => onInput("amount", view)}
            label={currency === "INR" ? "Amount in rupees" : `Amount in ${currency}`}
            required
            currency={currency}
            value={draft.amount}
            onChange={(amount) => set({ amount })}
            error={errors.amount}
          />
          <FieldFrame label="Status" error={errors.status} loose>
            <Card flush>
              <View accessibilityRole="radiogroup" accessibilityLabel="Status">
                {budgetStatuses(budget).map((status) => (
                  <RadioRow
                    key={status}
                    {...STATUS[status]}
                    selected={draft.status === status}
                    onPress={() => set({ status })}
                  />
                ))}
              </View>
            </Card>
          </FieldFrame>
          <Field
            ref={(view) => onInput("notes", view)}
            label="Notes"
            multiline
            value={draft.notes}
            onChangeText={(notes) => set({ notes })}
            error={errors.notes}
            testID="budget-notes"
          />
          {started ? (
            <Field
              ref={(view) => onInput("reason", view)}
              label="Why do you change it?"
              required={needsReason(draft, budget)}
              multiline
              help="Needed for another amount or status. At least 12 letters."
              value={draft.reason}
              onChangeText={(reason) => set({ reason })}
              error={errors.reason}
              testID="budget-reason"
            />
          ) : null}
        </View>
      </View>

      <TaskChoiceSheet
        open={choosing}
        title="Department"
        search="Find a department"
        choices={work.departments.map(({ id, name }) => ({ id, label: name }))}
        value={draft.departmentId ? [draft.departmentId] : []}
        onChange={([departmentId = ""]) => set({ departmentId })}
        onClose={() => setChoosing(false)}
      />
      <ConfirmSheet
        open={!!leaving}
        title="Leave this form?"
        detail="What you typed is not saved yet. It will be lost."
        confirmLabel="Leave"
        cancelLabel="Keep writing"
        onConfirm={() => {
          forget();
          setLeaving(null);
          leaving?.repeat();
        }}
        onClose={() => setLeaving(null)}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  all: { paddingTop: space.lg, paddingHorizontal: space.lg, paddingBottom: space.xxl, gap: space.lg },
  fields: { gap: space.fields },
});
