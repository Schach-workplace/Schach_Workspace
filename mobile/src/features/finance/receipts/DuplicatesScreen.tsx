// No drawing: follows Tasks for the list, and ExpenseDetail with RejectSheet for one pair
// M5-T10.3: expenses that may be the same. It is only a suggestion: "Not a duplicate" takes it off the list with a
// reason and changes no expense.
import { router } from "expo-router";
import { useState } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import type { FinanceDuplicate } from "../../../../../shared/finance/assistanceIntent";
import { formatExactMoney } from "../../../../../shared/finance/money";
import { useExecutionMutation, useExecutionRead } from "../../../execution";
import { useRamInput } from "../../../ramInput";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ReasonSheet } from "../../../ui/ReasonSheet";
import { ScreenState } from "../../../ui/ScreenState";
import { TextButton } from "../../../ui/TextButton";
import { color, size, space, text } from "../../../ui/theme";
import { formatWorkDate } from "../../../workDates";
import { expenseLimits } from "../../expenses/expenseRules";
import { notAvailableText } from "../../shell/accessRule";
import { PageFrame } from "../../shell/PageFrame";
import { useUnsavedForm } from "../../shell/unsavedForm";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { NativeExpense, WorkData } from "../../shell/workspaceTypes";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";
import { fileProblem } from "./useFileIntake";
import { useKept } from "./useKept";

const PAGE = { page: "/finance/assistance", title: "Possible duplicates", offlineTitle: "Duplicates need internet" };
const LIST = "/finance/duplicate-candidates";

const REASON: Record<string, string> = {
  exact_vendor_invoice: "Same vendor and invoice number",
  same_receipt_content: "The same receipt file",
  near_invoice: "Almost the same invoice number",
  same_vendor_amount_date: "Same vendor, amount and date",
};
export const duplicateReason = (reason: string) => REASON[reason] ?? "They look the same";

export type DuplicatesScreenProps = {
  work: WorkData;
  candidateId?: string; // from the Inbox
};

export function DuplicatesScreen({ work, candidateId = "" }: DuplicatesScreenProps) {
  const [opened, setOpened] = useState(candidateId);
  if (opened)
    return (
      <Pair
        key={opened}
        id={opened}
        work={work}
        onBack={opened === candidateId ? undefined : () => setOpened("")}
        onList={() => setOpened("")}
      />
    );
  return <DuplicateList work={work} onOpen={setOpened} />;
}

type Comparison = { sourceId: string; version: number; cursor: string };
const NOT_COMPARED: Comparison = { sourceId: "", version: 0, cursor: "" };
const titleOf = (work: WorkData, kind: FinanceDuplicate["sourceKind"], id: string) =>
  kind === "extraction" ? "A receipt that was read" : (work.expenses.find((one) => one.id === id)?.title ?? "An expense");

/** Looks for expenses that are like this one. A large company needs more than one round. */
function useCompare(work: WorkData, onDone: (more: boolean) => void) {
  const review = useExecutionMutation("$duplicates-review");
  const [comparison, setComparison] = useRamInput("$duplicates-review", "comparison", NOT_COMPARED);
  const [error, setError] = useState("");

  async function send(payload: Record<string, unknown>) {
    if (review.busy) return;
    setError("");
    try {
      const { nextComparisonCursor: cursor = "" } = await review.execute<{ nextComparisonCursor?: string }>(
        LIST + "/review",
        payload,
      );
      setComparison({ sourceId: String(payload.sourceId), version: Number(payload.expectedVersion), cursor });
      onDone(!!cursor);
    } catch (failure) {
      const status = (failure as { status?: unknown } | null)?.status;
      if (typeof status === "number" && status >= 400 && status < 500) review.abandon();
      setError(
        status === 409 ? "Somebody changed this expense. Check it again." : fileProblem(failure).text,
      );
    }
  }
  const { attempt } = review;
  return {
    busy: review.busy,
    error,
    unsure: !!attempt && !review.busy,
    more: !!comparison.cursor && !attempt,
    check: (expenseId: string) => {
      const expense = work.expenses.find(({ id }) => id === expenseId);
      if (expense) void send({ sourceKind: "expense", sourceId: expense.id, expectedVersion: expense.version || 1 });
    },
    goOn: () =>
      void send({
        sourceKind: "expense",
        sourceId: comparison.sourceId,
        expectedVersion: comparison.version,
        comparisonCursor: comparison.cursor,
      }),
    tryAgain: () => {
      if (attempt) void send(attempt.payload);
    },
  };
}

function DuplicateList({ work, onOpen }: { work: WorkData; onOpen: (id: string) => void }) {
  const say = useMessage();
  const read = useExecutionRead<{ items: FinanceDuplicate[] }>(LIST);
  const list = useKept(read);
  const [choosing, setChoosing] = useState(false);
  const compare = useCompare(work, (more) => {
    read.retry();
    say({
      kind: "done",
      title: "Check finished",
      detail: more ? "There are more expenses to compare." : "What we found stands in the list.",
    });
  });

  function empty() {
    if (read.denied)
      return <ScreenState icon={icons.lock} title="You cannot open duplicates" detail={notAvailableText} />;
    if (read.error)
      return (
        <ScreenState
          icon={icons.failed}
          title="The list did not load"
          detail="Check your connection, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: read.retry }}
        />
      );
    if (!list) return <Loading label="Loading possible duplicates" />;
    return (
      <ScreenState
        icon={icons.done}
        title="Nothing found"
        detail="No two expenses look the same now. You can check one expense yourself."
      />
    );
  }

  const canCheck = work.expenses.length > 0 && !read.denied;
  return (
    <PageFrame
      {...PAGE}
      scroll={false}
      strip={
        canCheck ? (
          <ActionStrip aboveTabs note={compare.unsure ? "No answer yet" : undefined} noteIcon={icons.record}>
            {compare.unsure ? (
              <Button kind="primary" label="Try again" icon={icons.retry} onPress={compare.tryAgain} />
            ) : (
              <>
                {compare.more && !compare.busy ? <Button label="Compare more" icon={icons.next} onPress={compare.goOn} /> : null}
                <Button
                  kind="primary"
                  label="Check an expense"
                  icon={icons.search}
                  busy={compare.busy}
                  busyLabel="Comparing…"
                  testID="duplicates-check"
                  onPress={() => setChoosing(true)}
                />
              </>
            )}
          </ActionStrip>
        ) : undefined
      }
    >
      <FlatList
        testID="duplicates"
        data={read.error ? [] : (list?.items ?? [])}
        keyExtractor={(one) => one.id}
        initialNumToRender={12}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          compare.error ? (
            <View style={styles.notice}>
              <Notice kind="red" text={compare.error} />
            </View>
          ) : undefined
        }
        renderItem={({ item, index }) => {
          const amount = work.expenses.find((one) => one.id === item.comparedExpenseId);
          return (
            <ListRow
              first={index === 0}
              lead={<IconBox icon={icons.copy} of="grey" />}
              title={`${titleOf(work, item.sourceKind, item.sourceId)} and ${titleOf(work, "expense", item.comparedExpenseId)}`}
              second={
                <Text style={styles.second}>
                  {[amount && formatExactMoney(amount.amountMinor, amount.currency), duplicateReason(item.reason)]
                    .filter(Boolean)
                    .join(", ")}
                </Text>
              }
              testID="duplicate-row"
              onPress={() => onOpen(item.id)}
            />
          );
        }}
        ListEmptyComponent={empty()}
      />
      <TaskChoiceSheet
        open={choosing}
        title="Check an expense"
        intro="We look for expenses that are like this one."
        search="Find an expense"
        choices={work.expenses.map((one) => ({
          id: one.id,
          label: one.title,
          detail: [formatExactMoney(one.amountMinor, one.currency), one.vendor].filter(Boolean).join(", "),
        }))}
        value={[]}
        onChange={([id = ""]) => compare.check(id)}
        onClose={() => setChoosing(false)}
      />
    </PageFrame>
  );
}

type PairProps = {
  id: string;
  work: WorkData;
  onBack?: () => void;
  onList: () => void;
};

function Pair({ id, work, onBack, onList }: PairProps) {
  const { company } = useWorkspace();
  const say = useMessage();
  const path = `${LIST}/${id}`;
  const read = useExecutionRead<FinanceDuplicate>(path);
  const pair = useKept(read);
  const [reason, setReason, retireReason] = useRamInput("$duplicate:" + id, "reason", "");
  const dismiss = useExecutionMutation("$duplicate-dismiss:" + id, [path]);
  const sent = useUnsavedForm(!!reason && !dismiss.attempt);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");

  const source = useExpenseOf(work, pair?.sourceKind === "expense" ? pair.sourceId : "");
  const compared = useExpenseOf(work, pair?.comparedExpenseId ?? "");
  const openExpense = (expenseId: string) =>
    router.push({ pathname: "/expense/[id]", params: { id: expenseId, company } });

  async function send(words: string) {
    if (!pair) return;
    setError("");
    let done = false;
    try {
      await dismiss.execute(
        path + "/dismiss",
        dismiss.attempt?.payload ?? { expectedVersion: pair.version, reason: words },
        "POST",
        () => {
          done = true;
          retireReason();
          sent();
          say({ kind: "done", title: "Not a duplicate", detail: "It is off the list. Both expenses stay as they are." });
          onList();
        },
      );
    } catch (failure) {
      if (done) return;
      const status = (failure as { status?: unknown } | null)?.status;
      if (typeof status === "number" && status >= 400 && status < 500) dismiss.abandon();
      setError(status === 409 ? "Somebody changed this meanwhile. Look at it again." : fileProblem(failure).text);
    }
  }

  if (!pair || read.error)
    return (
      <PageFrame {...PAGE} onBack={onBack}>
        {read.denied ? (
          <ScreenState
            icon={icons.lock}
            title="This pair is not there any more"
            detail={`${notAvailableText} Somebody answered it, or an expense changed.`}
            action={{ label: "Look at the list", onPress: onList }}
          />
        ) : read.error ? (
          <ScreenState
            icon={icons.failed}
            title="It did not load"
            detail="Check your connection, then try again."
            action={{ label: "Try again", icon: icons.retry, onPress: read.retry }}
          />
        ) : (
          <Loading label="Loading the two expenses" />
        )}
      </PageFrame>
    );

  const old =
    (source.expense && source.expense.version !== pair.sourceVersion) ||
    (compared.expense && compared.expense.version !== pair.comparedVersion);
  return (
    <PageFrame
      {...PAGE}
      onBack={onBack}
      strip={
        <ActionStrip aboveTabs>
          <Button
            kind="primary"
            label={dismiss.attempt && !dismiss.busy ? "Try again" : "Not a duplicate"}
            icon={dismiss.attempt && !dismiss.busy ? icons.retry : icons.check}
            testID="duplicate-dismiss"
            onPress={() => {
              setError("");
              setAsking(true);
            }}
          />
        </ActionStrip>
      }
    >
      <View testID="duplicate-pair" style={styles.page}>
        <Notice icon={icons.copy} text={`${duplicateReason(pair.reason)}. Is it the same purchase?`} />
        {old ? (
          <Notice
            kind="red"
            text="An expense changed after this check. Look at the list and check it again."
            action={{ label: "Look at the list", onPress: onList }}
          />
        ) : null}
        {pair.sourceKind === "extraction" ? (
          <Card>
            <Text style={styles.name}>A receipt that was read</Text>
            <Text style={styles.second}>No expense is made of it yet.</Text>
            <TextButton
              label="Open the receipt"
              style={styles.link}
              onPress={() =>
                router.push({ pathname: "/finance/assistance", params: { company, extraction: pair.sourceId } })
              }
            />
          </Card>
        ) : (
          <ExpenseCard work={work} side={source} other={compared.expense} onOpen={openExpense} />
        )}
        <ExpenseCard work={work} side={compared} other={source.expense} onOpen={openExpense} />
      </View>
      <ReasonSheet
        open={asking}
        title="Not a duplicate?"
        label="Why are they not the same?"
        detail="It goes off the list. Both expenses stay as they are."
        minLength={expenseLimits.reasonMin}
        maxLength={expenseLimits.reasonMax}
        confirmLabel="Not a duplicate"
        confirmIcon={icons.check}
        danger={false}
        busy={dismiss.busy}
        busyLabel="Saving…"
        error={error || undefined}
        draft={reason}
        onDraft={setReason}
        onConfirm={(words) => void send(words)}
        onClose={() => setAsking(false)}
      />
    </PageFrame>
  );
}

type Side = { id: string; expense?: NativeExpense; failed: boolean; denied: boolean };
/** An older expense may not be in the lists of the phone. */
function useExpenseOf(work: WorkData, id: string): Side {
  const known = work.expenses.find((one) => one.id === id);
  const read = useExecutionRead<{ expense: NativeExpense }>("/expenses/" + id, !!id && !known);
  return { id, expense: known ?? read.data?.expense, failed: !!read.error, denied: !!read.denied };
}

type ExpenseCardProps = { work: WorkData; side: Side; other?: NativeExpense; onOpen: (id: string) => void };

function ExpenseCard({ work, side: { id, expense, failed, denied }, other, onOpen }: ExpenseCardProps) {
  if (!expense)
    return (
      <Card>
        <Text style={styles.second}>
          {denied ? "You cannot see this expense." : failed ? "This expense did not load. Open the page again." : "Loading the expense"}
        </Text>
      </Card>
    );
  const facts = factsOf(work, expense);
  const others = other && factsOf(work, other);
  return (
    <Card testID="duplicate-expense">
      {facts.map(([label, value], at) => {
        const differs = !!others && others[at][1] !== value;
        return (
          <View
            key={label}
            accessible
            accessibilityLabel={`${label}, ${value}${differs ? ", different" : ""}`}
            style={styles.fact}
          >
            <Text style={styles.label}>{label}</Text>
            <Text style={differs ? styles.differs : styles.same}>{value}</Text>
          </View>
        );
      })}
      <TextButton
        label="Open expense"
        spokenLabel={`Open expense, ${expense.title}`}
        style={styles.link}
        onPress={() => onOpen(id)}
      />
    </Card>
  );
}

const factsOf = (work: WorkData, one: NativeExpense): [label: string, value: string][] => [
  ["Name", one.title],
  ["Amount", formatExactMoney(one.amountMinor, one.currency)],
  ["Vendor", one.vendor || "None"],
  ["Invoice", one.invoiceNumber || "None"],
  ["Date", one.expenseDate ? formatWorkDate(one.expenseDate) : "None"],
  ["From", work.people.find(({ id }) => id === one.createdBy)?.name ?? "Somebody else"],
];

const styles = StyleSheet.create({
  list: { flexGrow: 1 },
  notice: { padding: space.lg },
  second: { ...text.meta, color: color.sub },
  page: { padding: space.lg, paddingBottom: space.xxl, gap: space.lg },
  name: { ...text.rowTitle, color: color.ink },
  fact: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: space.md, paddingVertical: space.xs },
  label: { ...text.note, color: color.sub, minWidth: size.factLabel }, // the facts stand below each other
  same: { ...text.body, color: color.ink, flexShrink: 1 },
  differs: { ...text.rowTitleHeavy, color: color.ink, flexShrink: 1 },
  link: { alignSelf: "flex-start", marginTop: space.sm },
});
