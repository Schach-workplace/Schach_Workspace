// No drawing: follows NewExpense
// M5-T10.2: what the server found on a receipt. Nothing goes into the form by itself: each value has "Use this", an
// uncertain one also needs a tick, and the last look says who will see the expense.
import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { formatExactMoney, parseExactMoney } from "../../../../../shared/finance/money";
import { client } from "../../../client";
import { ActionStrip } from "../../../ui/ActionStrip";
import { AmountField } from "../../../ui/AmountField";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { DateChoice } from "../../../ui/DateChoice";
import { Field, FieldFrame } from "../../../ui/Field";
import { FileView } from "../../../ui/FileView";
import { FoldCard } from "../../../ui/FoldCard";
import { icons } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { PhotoTile } from "../../../ui/PhotoTile";
import { BigAmount } from "../BigAmount";
import { InsetTitle } from "../InsetTitle";
import { SelectField } from "../../../ui/SelectField";
import { TextButton } from "../../../ui/TextButton";
import { color, size, space, stroke, text, tone } from "../../../ui/theme";
import { Tick } from "../../../ui/Tick";
import { activeCategories, tasksForExpense } from "../../expenses/expenseRules";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { WorkData } from "../../shell/workspaceTypes";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";
import { ReadingView } from "./ReadingView";
import {
  foundPatch,
  useReading,
  useReceiptReview,
  type FoundRow,
  type ReadyExtraction,
  type ReceiptReview,
  type ReviewField,
} from "./useReceiptReader";

const PAGE = { page: "/finance/assistance", title: "Read a receipt", offlineTitle: "Reading a receipt needs internet" };

export type ReceiptResultProps = {
  jobId: string;
  work: WorkData;
  onBack?: () => void; // back to the start of the page. Without it the arrow leaves the page
  onReadAgain: (intakeId: string) => void;
  onStartAgain: () => void;
};

export function ReceiptResult({ jobId, work, onBack, onReadAgain, onStartAgain }: ReceiptResultProps) {
  const { company } = useWorkspace();
  const { state, extraction, slow, reload } = useReading(jobId);
  const newExpense = () => router.push({ pathname: "/expense/new", params: { company } });
  if (state === "ready" && extraction?.result)
    return <Review extraction={{ ...extraction, result: extraction.result }} work={work} onBack={onBack} />;
  const job = extraction?.job;
  return (
    <PageFrame {...PAGE} onBack={onBack}>
      <ReadingView
        state={state}
        slow={slow}
        onNext={(next) => {
          if (next === "startAgain") onStartAgain();
          else if (next === "finance") router.dismissTo({ pathname: "/finance", params: { company } });
          else if (state !== "notRead" || !job) reload();
          else if (job.sourceKind === "intake") onReadAgain(job.sourceId);
          else if (job.targetExpenseId)
            router.push({ pathname: "/expense/[id]", params: { id: job.targetExpenseId, company } });
          else onStartAgain();
        }}
        second={
          state === "notRead" || state === "gone"
            ? { label: "New expense", icon: icons.add, onPress: newExpense }
            : undefined
        }
      />
    </PageFrame>
  );
}

const LABEL: Record<ReviewField, string> = {
  title: "What was purchased",
  vendor: "Vendor",
  invoiceNumber: "Invoice number",
  expenseDate: "Expense date",
  amount: "Amount",
  departmentId: "Department",
  categoryId: "Category",
  description: "What is it for",
  receiptExceptionReason: "Why there is no receipt",
};
/** One thing: its name. More: how many. */
const missingNote = ({ problems, unticked }: Pick<ReceiptReview, "problems" | "unticked">) => {
  const open = new Set(problems.map(({ field }) => field)).size + unticked.length;
  if (!open) return undefined;
  if (open > 1) return `${open} things to check`;
  return unticked.length ? `Tick that you checked: ${unticked[0].label}` : `Check: ${LABEL[problems[0].field]}`;
};

type ReviewProps = { extraction: ReadyExtraction; work: WorkData; onBack?: () => void };

function Review({ extraction, work, onBack }: ReviewProps) {
  const { company } = useWorkspace();
  const say = useMessage();
  const { job } = extraction;
  const updates = !!job.targetExpenseId;
  const review = useReceiptReview(extraction, work, (id) => {
    say({
      kind: "done",
      title: updates ? "Draft changed" : "Draft made",
      detail: "It is not sent for approval yet.",
    });
    router.replace({ pathname: "/expense/[id]", params: { id, company } });
  });
  const { draft, rows, audience, unsure, busy, locked } = review;
  const [tried, setTried] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const file =
    job.sourceKind === "intake" ? `finance/intakes/${job.sourceId}/download` : `expense-receipts/${job.sourceId}`;
  const photo = {
    uri: `${client.endpoint}/api/companies/${company}/${file}`,
    headers: { Authorization: "Bearer " + client.token },
  };

  if (photoOpen)
    return (
      <PageFrame {...PAGE} title="Receipt" scroll={false} onBack={() => setPhotoOpen(false)}>
        {/* Only photos can be read, and the phone finds out the kind by itself */}
        <FileView file={{ name: "Receipt", mimeType: "image/jpeg", ...photo }} />
      </PageFrame>
    );

  const currency = work.company.currency || "INR";
  const names = (audience.data?.audienceUserIds ?? []).map(
    (id) => work.people.find((one) => one.id === id)?.name ?? "one more person who may see it",
  );
  const note = missingNote(review);
  return (
    <PageFrame
      {...PAGE}
      onBack={onBack}
      scroll={false}
      strip={
        <ActionStrip aboveTabs note={unsure ? "No answer yet" : note} noteIcon={icons.record}>
          {unsure ? (
            <Button
              kind="primary"
              label="Try again"
              icon={icons.retry}
              testID="receipt-try-again"
              onPress={() => void review.make()}
            />
          ) : (
            <Button
              kind="primary"
              label={updates ? "Change the draft" : "Make a draft"}
              icon={icons.document}
              busy={busy}
              busyLabel={updates ? "Changing the draft…" : "Making the draft…"}
              testID="receipt-make-draft"
              onPress={() => {
                setTried(true);
                if (!review.look()) say({ kind: "missing", title: note ?? "Something is missing", detail: "Look at the red texts." });
              }}
            />
          )}
        </ActionStrip>
      }
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" testID="receipt-result">
        {unsure ? (
          <Notice
            kind="red"
            icon={icons.lock}
            text="We do not know if the draft was made. The form is locked. Try again is safe: it never makes a second draft."
          />
        ) : null}
        <PhotoTile source={photo} spokenLabel="Receipt, open the photo" onPress={() => setPhotoOpen(true)} />
        <View>
          <InsetTitle title="Found on the receipt" tight />
          <Text style={styles.intro}>These are suggestions. Compare each one with the photo.</Text>
        </View>
        {rows.map((row) => (
          <Found
            key={row.key}
            row={row}
            draft={draft}
            currency={currency}
            ticked={review.isTicked(row)}
            missing={tried && !review.isTicked(row)}
            onUse={review.update}
            onTick={(on) => review.tick(row, on)}
          />
        ))}
        <InsetTitle title="Your expense" tight />
        <View pointerEvents={locked ? "none" : "auto"} style={styles.fields}>
          <Fields review={review} work={work} currency={currency} tried={tried} />
          {review.canAttach ? (
            <Tick label="Add the receipt to the expense" on={review.attach} onChange={review.setAttach} />
          ) : null}
          {/* A draft that is changed has its receipt already */}
          {!updates && !review.attach ? (
            <Field
              label="Why is there no receipt?"
              multiline
              value={draft.receiptExceptionReason}
              onChangeText={(receiptExceptionReason) => review.update({ receiptExceptionReason })}
              help="At least 12 letters. The person who approves it reads this."
              error={tried ? errorOf(review, "receiptExceptionReason") : undefined}
            />
          ) : null}
        </View>
      </ScrollView>

      <ConfirmSheet
        open={review.checking}
        title={updates ? "Change this draft?" : "Make this draft?"}
        detail={
          audience.data
            ? `${names.join(", ") || "Only you"} can see the expense${review.attach ? " and the receipt" : ""}. It is not sent for approval yet.`
            : "It is not sent for approval yet."
        }
        detailIcon={icons.people}
        confirmLabel={audience.data ? (updates ? "Change the draft" : "Make the draft") : "Try again"}
        confirmIcon={audience.data ? icons.document : icons.retry}
        busy={busy || audience.loading}
        busyLabel={busy ? "Sending…" : "Looking who can see it…"}
        error={review.error || (audience.error ? "We could not look up who can see it. Try again." : undefined)}
        onConfirm={() => {
          if (audience.data) void review.make();
          else audience.retry();
        }}
        onClose={review.stopLooking}
      >
        <BigAmount value={moneyOf(draft.amount, currency)} small />
        <Text style={styles.name}>{`${draft.title}, ${draft.vendor}`}</Text>
      </ConfirmSheet>
    </PageFrame>
  );
}

function moneyOf(amount: string, currency: string): string {
  try {
    return formatExactMoney(parseExactMoney(amount), currency);
  } catch {
    return amount;
  }
}
const errorOf = ({ problems }: ReceiptReview, field: ReviewField) => problems.find((one) => one.field === field)?.text;

type FoundProps = {
  row: FoundRow;
  draft: ReceiptReview["draft"];
  currency: string;
  ticked: boolean;
  missing: boolean; // the draft was asked for without this tick
  onUse: ReceiptReview["update"];
  onTick: (on: boolean) => void;
};

function Found({ row, draft, currency, ticked, missing, onUse, onTick }: FoundProps) {
  const unsure = row.doubts.length > 0;
  const Mark = icons.missing;
  const other = row.key === "currencyText" && row.values.some((value) => value !== currency);
  return (
    <Card strong={unsure} testID={`found-${row.key}`}>
      <Text style={styles.label}>{row.label}</Text>
      {row.values.length ? null : <Text style={styles.none}>Nothing found</Text>}
      {row.values.map((value) => {
        const patch = foundPatch(row.key, value);
        const used = !!patch && Object.entries(patch).every(([key, one]) => draft[key as keyof typeof draft] === one);
        return (
          <View key={value} style={styles.value}>
            <Text style={styles.found}>{value}</Text>
            {used ? (
              <Text style={styles.used}>In the form</Text>
            ) : patch ? (
              <TextButton label="Use this" spokenLabel={`Use this, ${row.label} ${value}`} onPress={() => onUse(patch)} />
            ) : null}
          </View>
        );
      })}
      {other ? <Text style={styles.none}>{`The expense is in ${currency}. Type the amount in ${currency}.`}</Text> : null}
      {unsure ? (
        <>
          <View style={styles.doubt}>
            <Mark size={size.metaIcon} color={tone.red[0]} strokeWidth={stroke.icon} />
            <Text style={styles.doubtWords}>
              {missing ? "Tick this first, then make the draft." : "Not sure. Look at the photo."}
            </Text>
          </View>
          <Tick label={`I checked this: ${row.label}`} on={ticked} onChange={onTick} />
        </>
      ) : null}
    </Card>
  );
}

type Choosing = "category" | "project" | "task";
type FieldsProps = { review: ReceiptReview; work: WorkData; currency: string; tried: boolean };

function Fields({ review, work, currency, tried }: FieldsProps) {
  const { draft, update } = review;
  const [sheet, setSheet] = useState<Choosing | null>(null);
  const [more, setMore] = useState(false);
  const close = () => setSheet(null);
  const error = (field: ReviewField) => (tried ? errorOf(review, field) : undefined);
  const categories = activeCategories(work.expenseCategories);
  const projects = (work.projects ?? []).filter((one) => one.departmentId === draft.departmentId);
  const tasks = tasksForExpense(work.tasks, draft);
  const filled = [draft.description.trim(), draft.projectId, draft.taskId].filter(Boolean).length;
  return (
    <>
      <AmountField
        label={currency === "INR" ? "Amount in rupees" : `Amount in ${currency}`}
        required
        currency={currency}
        value={draft.amount}
        onChange={(amount) => update({ amount })}
        error={error("amount")}
      />
      <Field
        label="What was purchased?"
        required
        value={draft.title}
        onChangeText={(title) => update({ title })}
        error={error("title")}
        testID="receipt-title"
      />
      <Field
        label="Vendor"
        required
        value={draft.vendor}
        onChangeText={(vendor) => update({ vendor })}
        error={error("vendor")}
        testID="receipt-vendor"
      />
      <DateChoice
        label="Expense date"
        required
        value={draft.expenseDate}
        onChange={(expenseDate) => update({ expenseDate })}
        timeZone={review.zone}
        max={review.today}
        days="back"
        sheetTitle="Pick the day of the expense"
        error={error("expenseDate")}
      />
      {/* The receipt was read for this department, so it stays */}
      <Field
        label="Department"
        required
        editable={false}
        value={work.departments.find((one) => one.id === draft.departmentId)?.name ?? "A department you cannot see"}
        error={error("departmentId")}
      />
      {categories.length ? (
        <SelectField
          label="Category"
          required
          value={work.expenseCategories.find((one) => one.id === draft.categoryId)?.name}
          error={error("categoryId")}
          onPress={() => setSheet("category")}
        />
      ) : (
        <FieldFrame label="Category" required error="Your company has no category yet. Ask finance to add one.">
          {null}
        </FieldFrame>
      )}
      <Field
        label="Invoice number"
        help="Leave empty if there is none."
        autoCorrect={false}
        value={draft.invoiceNumber}
        onChangeText={(invoiceNumber) => update({ invoiceNumber })}
        error={error("invoiceNumber")}
      />
      <FoldCard title="More details" summary={`${filled} of 3 filled`} open={more} onToggle={() => setMore(!more)}>
        <Field
          label="What is it for?"
          multiline
          value={draft.description}
          onChangeText={(description) => update({ description })}
          error={error("description")}
        />
        <SelectField
          label="Project"
          placeholder="No project"
          value={projects.find((one) => one.id === draft.projectId)?.name}
          onPress={() => setSheet("project")}
        />
        <SelectField
          label="Task"
          placeholder="No task"
          value={work.tasks.find((one) => one.id === draft.taskId)?.title}
          onPress={() => setSheet("task")}
        />
      </FoldCard>

      <TaskChoiceSheet
        open={sheet === "category"}
        title="Category"
        search="Find a category"
        choices={categories.map(({ id, name }) => ({ id, label: name }))}
        value={draft.categoryId ? [draft.categoryId] : []}
        onChange={([categoryId = ""]) => update({ categoryId })}
        onClose={close}
      />
      <TaskChoiceSheet
        open={sheet === "project"}
        title="Project"
        intro="Only the projects of this department."
        none="No project"
        search="Find a project"
        choices={projects.map(({ id, name }) => ({ id, label: name }))}
        value={draft.projectId ? [draft.projectId] : []}
        onChange={([projectId = ""]) => update({ projectId, ...(projectId === draft.projectId ? {} : { taskId: "" }) })}
        onClose={close}
      />
      <TaskChoiceSheet
        open={sheet === "task"}
        title="Task"
        intro={draft.projectId ? "Only the tasks of this project." : "Only the tasks of this department."}
        none="No task"
        search="Find a task"
        choices={tasks.map(({ id, title, code }) => ({ id, label: title, detail: code }))}
        value={draft.taskId ? [draft.taskId] : []}
        onChange={([taskId = ""]) => {
          const project = projects.find((one) => one.id === tasks.find(({ id }) => id === taskId)?.projectId);
          update({ taskId, ...(project ? { projectId: project.id } : {}) });
        }}
        onClose={close}
      />
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, paddingBottom: space.xxl, gap: space.lg },
  intro: { ...text.note, color: color.sub },
  fields: { gap: space.fields },
  label: { ...text.label, color: color.ink },
  value: {
    minHeight: size.touch,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  found: { ...text.body, color: color.ink, flexShrink: 1 },
  used: { ...text.meta, color: color.sub },
  none: { ...text.note, color: color.sub },
  doubt: { flexDirection: "row", alignItems: "center", gap: space.snug, marginTop: space.xs },
  doubtWords: { ...text.metaStrong, color: tone.red[0], flex: 1 },
  name: { ...text.workTitle, color: color.ink },
});
