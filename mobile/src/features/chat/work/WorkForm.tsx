// M7-T19.2: the form of one kind of work: the message, what is needed, who will see it, Create.
import { router } from "expo-router";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { conversationParticipantNames } from "../../../../../shared/communication/identity";
import { chatMediaBody } from "../../../../../shared/communication/media";
import { messageMentionTargets, messagePreview } from "../../../../../shared/communication/richText";
import { parseExactMoney } from "../../../../../shared/finance/money";
import { ActionStrip } from "../../../ui/ActionStrip";
import { AmountField } from "../../../ui/AmountField";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { DateChoice } from "../../../ui/DateChoice";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { PersonPicker } from "../../../ui/PersonPicker";
import { RadioRow } from "../../../ui/RadioRow";
import { Screen } from "../../../ui/Screen";
import { SelectField } from "../../../ui/SelectField";
import { TextButton } from "../../../ui/TextButton";
import { border, color, radius, space, text } from "../../../ui/theme";
import { Tick } from "../../../ui/Tick";
import { TimeField } from "../../../ui/TimeField";
import { companyDate } from "../../../workDates";
import { activeCategories, allowedDepartments, draftOf, withoutCommas } from "../../expenses/expenseRules";
import { draftProblems } from "../../finance/useExpenseDraft";
import { deadlineOf } from "../../requests/useChatRequests";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { Conversation, Message, WorkData } from "../../shell/workspaceTypes";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";
import { allowedOwners, allowedReviewers, asChoices } from "../../tasks/taskPeople";
import { useBackKey } from "../viewer/useBackKey";
import { SplitTasks } from "./SplitTasks";
import { usePublication, type MadeWork, type WorkKind } from "./usePublication";

export type WorkFormProps = {
  kind: WorkKind;
  conversation: Conversation;
  message: Message;
  work: WorkData;
  choice: ReactNode; // the switch Task, Request, Expense
  onBack: () => void;
};

const TITLE_LIMIT = 240;
const WORDS: Record<WorkKind, { create: string; busy: string; done: string; open: string }> = {
  task: { create: "Create task", busy: "Creating…", done: "Task created", open: "Open task" },
  request: { create: "Send request", busy: "Sending…", done: "Request sent", open: "Open request" },
  expense: { create: "Create draft", busy: "Creating…", done: "Expense draft created", open: "Open expense" },
};
type Problem = { field: string; text: string };

const toMinor = (amount: string) => parseExactMoney(withoutCommas(amount));

export function WorkForm({ kind, conversation, message, work, choice, onBack }: WorkFormProps) {
  const w = useWorkspace();
  const say = useMessage();
  const names = conversationParticipantNames(conversation, work.people);
  const plain = (most: number) =>
    messagePreview(
      chatMediaBody(message.body, message),
      { format: message.format, mentions: messageMentionTargets(message, names) },
      most,
    );
  const [made, setMade] = useState<MadeWork | null>(null);
  const [tried, setTried] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const [sheet, setSheet] = useState<"team" | "category" | null>(null);
  const form = usePublication({
    w,
    source: message,
    conversation,
    only: kind,
    firstTitle: plain(200),
    toMinor,
    onCreated: setMade,
  });
  const { preview, pending, busy, locked } = form;
  const existing = preview?.outcome === "existing";
  const word = WORDS[kind];

  const back = () => (form.typed && !pending && !busy ? setLeaving(true) : onBack());
  useBackKey(back);

  function open(id: string) {
    const params = { id, company: w.company };
    if (kind === "task")
      router.push({ pathname: "/task/[id]", params: { ...params, conversationId: conversation.id } });
    else if (kind === "expense") router.push({ pathname: "/expense/[id]", params });
    else router.push({ pathname: "/intake/[id]", params });
  }

  // The lists were read again before this comes, so the number of the new task is known
  const tellMade = useEffectEvent(({ id, existing: linked }: MadeWork) => {
    const code = kind === "task" && work.tasks.find((one) => one.id === id)?.code;
    say({
      kind: "done",
      title: linked ? "This message has a task already" : word.done,
      detail: linked ? "No second task was made." : undefined,
      action: id ? { label: code ? `Open ${code}` : word.open, onPress: () => open(id) } : undefined,
    });
    // The other parts of a message that was split are still to do
    if (kind === "task" && form.workActions.length) setMade(null);
    else onBack();
  });
  useEffect(() => {
    if (!made) return;
    let waits = true;
    void Promise.resolve().then(() => {
      if (waits) tellMade(made);
    });
    return () => {
      waits = false;
    };
  }, [made]);
  /** Each change needs a new check of who will see it. */
  const edit = (change: () => void) => {
    if (locked) return;
    change();
    form.change();
  };
  const setTime = (time: string) =>
    edit(() => {
      form.setLocalTime(time);
      form.setTimed(!!time);
      form.setInstant("");
    });

  const owners = allowedOwners(work);
  const reviewers = allowedReviewers(work, form.owner);
  const teams = kind === "expense" ? allowedDepartments(work.departments, work.me) : work.departments;
  const categories = activeCategories(work.expenseCategories ?? []);
  const today = companyDate(new Date(), form.zone);
  const deadline = {
    ownerId: form.owner,
    reviewerId: form.reviewer,
    date: form.dueDate,
    time: form.timed ? form.localTime : "",
    instant: form.instant,
  };
  // Asked without the chosen one, so that both stay in view
  const both = deadlineOf({ ...deadline, instant: "" }, form.zone);
  const twice = "choices" in both ? both.choices : [];

  const problems: Problem[] = [];
  if (kind === "expense")
    problems.push(
      ...draftProblems(
        {
          ...draftOf(undefined, form.department),
          title: form.title,
          vendor: form.vendor,
          amount: form.amount,
          expenseDate: form.dueDate,
          categoryId: form.category,
        },
        { departments: teams, categories: work.expenseCategories ?? [], today, zone: form.zone },
        { hasReceipt: false, noReceipt: false },
        "draft",
      ),
    );
  else {
    if (!form.title.trim()) problems.push({ field: "title", text: "Write a title." });
    if (kind === "request" && !teams.some(({ id }) => id === form.department))
      problems.push({ field: "departmentId", text: "Choose the team that should do it." });
    if (kind === "task") {
      if (!owners.some(({ id }) => id === form.owner))
        problems.push({ field: "ownerId", text: "Choose who is responsible." });
      if (form.reviewer && !reviewers.some(({ id }) => id === form.reviewer))
        problems.push({ field: "reviewerId", text: "Choose another reviewer." });
      const due = deadlineOf(deadline, form.zone);
      if ("problem" in due) problems.push(due.problem);
    }
  }
  // A time that does not exist shows at once, what is missing only after a try
  const errorOf = (field: string) =>
    (tried || field === "time") && !locked ? problems.find((one) => one.field === field)?.text : undefined;

  function check() {
    if (!problems.length) return void form.perform(false);
    setTried(true);
    say({
      kind: "missing",
      title: problems.length > 1 ? `${problems.length} things are missing` : "One thing is missing",
      detail: problems[0].text,
    });
  }
  function create() {
    if (form.ack) return void form.perform(true);
    say({ kind: "missing", title: "Tick the box first", detail: "Look at who will see it, then tick the box." });
  }

  const tick = existing ? "I checked the task and who sees it" : "I checked the title and who will see it";
  const nameOf = (id: string) => names[id] ?? "Company member";
  return (
    <>
      <Screen
        title="From a message"
        topBar={{ onBack: back, backLabel: "Back to chat" }}
        testID="message-to-work"
        strip={
          <ActionStrip
            noteIcon={icons.record}
            note={
              busy
                ? "Waiting for the server"
                : form.mayChange
                  ? "Not made yet"
                  : pending
                    ? "No answer yet"
                    : preview
                      ? form.ack
                        ? "Ready"
                        : "Tick the box first"
                      : problems.length
                        ? problems[0].text
                        : "Next: see who can read it"
            }
          >
            {form.mayChange ? (
              <Button label="Change it" kind="primary" icon={icons.edit} onPress={form.unlock} testID="work-change" />
            ) : pending ? (
              <Button
                label="Try again"
                kind="primary"
                icon={icons.retry}
                busy={busy}
                busyLabel={word.busy}
                onPress={() => void form.perform(true)}
                testID="work-try-again"
              />
            ) : preview ? (
              <Button
                label={existing ? "Use this task" : word.create}
                kind="primary"
                icon={icons.check}
                busy={busy}
                busyLabel={word.busy}
                onPress={create}
                testID="work-create"
              />
            ) : (
              <Button
                label="Check"
                kind="primary"
                icon={icons.next}
                iconAfter
                busy={busy}
                busyLabel="Checking…"
                onPress={check}
                testID="work-check"
              />
            )}
          </ActionStrip>
        }
      >
        <View style={styles.all}>
          <View style={styles.message} testID="work-message">
            <Text style={styles.from}>{`Message from ${message.external?.name ?? nameOf(message.senderId)}`}</Text>
            <Text style={styles.words}>{plain(600) || "A photo or a file"}</Text>
          </View>
          <View pointerEvents={locked ? "none" : "auto"}>{choice}</View>
          {form.error ? (
            <Notice
              kind="red"
              text={
                pending && !form.mayChange
                  ? `${form.error} We do not know if it was made. Try again is safe: it never makes a second one.`
                  : form.error
              }
            />
          ) : null}
          <View pointerEvents={locked ? "none" : "auto"} style={styles.fields}>
            {kind === "task" && form.workActions.length ? (
              <View accessibilityRole="radiogroup" accessibilityLabel="Which part of the message?">
                <Text style={styles.label}>Which part of the message?</Text>
                {[{ id: "primary", title: "The whole message" }, ...form.workActions].map((one) => (
                  <RadioRow
                    key={one.id}
                    label={one.title}
                    selected={form.actionId === one.id}
                    onPress={() =>
                      edit(() => {
                        form.setActionId(one.id);
                        form.setTitle(one.id === "primary" ? plain(200) : one.title);
                      })
                    }
                  />
                ))}
              </View>
            ) : null}
            <Field
              label={kind === "expense" ? "What was purchased?" : "Title"}
              required
              maxLength={TITLE_LIMIT}
              value={form.title}
              error={errorOf("title")}
              onChangeText={(title) => edit(() => form.setTitle(title))}
              testID="work-title"
            />
            {kind === "task" ? (
              <>
                <PersonPicker
                  label="Accountable owner"
                  required
                  people={asChoices(work, owners)}
                  value={owners.some(({ id }) => id === form.owner) ? [form.owner] : []}
                  error={errorOf("ownerId")}
                  // Nobody checks the own work, so another owner may need another reviewer
                  onChange={([id = ""]) =>
                    edit(() => {
                      form.setOwner(id);
                      form.setReviewer("");
                    })
                  }
                />
                <PersonPicker
                  label="Reviewer"
                  icon={icons.reviewer}
                  people={asChoices(work, reviewers)}
                  value={reviewers.some(({ id }) => id === form.reviewer) ? [form.reviewer] : []}
                  none="No reviewer"
                  error={errorOf("reviewerId")}
                  onChange={([id = ""]) => edit(() => form.setReviewer(id))}
                />
                <DateChoice
                  label="Deadline"
                  required
                  sheetTitle="Pick the deadline"
                  value={form.dueDate}
                  valueNote={deadline.time ? undefined : "end of the day"}
                  timeZone={form.zone}
                  error={errorOf("date")}
                  onChange={(date) =>
                    edit(() => {
                      form.setDueDate(date);
                      form.setInstant("");
                    })
                  }
                />
                {form.dueDate ? (
                  <View>
                    <TimeField label="Time" value={deadline.time} error={errorOf("time")} onChange={setTime} />
                    {twice.map((at, index) => (
                      <RadioRow
                        key={at}
                        label={index === 0 ? "The first time" : "The second time"}
                        detail="The clock goes back on this day."
                        selected={form.instant === at}
                        onPress={() => edit(() => form.setInstant(at))}
                      />
                    ))}
                    {deadline.time ? (
                      <TextButton
                        label="No time"
                        spokenLabel="No time, until the end of the day"
                        onPress={() => setTime("")}
                        style={styles.start}
                      />
                    ) : null}
                  </View>
                ) : null}
              </>
            ) : null}
            {kind === "expense" ? (
              <>
                <AmountField
                  label={work.company.currency === "INR" || !work.company.currency ? "Amount in rupees" : `Amount in ${work.company.currency}`}
                  required
                  currency={work.company.currency || "INR"}
                  value={form.amount}
                  error={errorOf("amount")}
                  onChange={(amount) => edit(() => form.setAmount(amount))}
                />
                <Field
                  label="Vendor"
                  required
                  value={form.vendor}
                  error={errorOf("vendor")}
                  onChangeText={(vendor) => edit(() => form.setVendor(vendor))}
                  testID="work-vendor"
                />
                <DateChoice
                  label="Expense date"
                  required
                  days="back"
                  max={today}
                  sheetTitle="Pick the day of the expense"
                  value={form.dueDate}
                  timeZone={form.zone}
                  error={errorOf("expenseDate")}
                  onChange={(date) => edit(() => form.setDueDate(date))}
                />
              </>
            ) : null}
            {kind === "task" ? null : (
              <SelectField
                label={kind === "request" ? "Team that should do it" : "Department"}
                required
                value={teams.find(({ id }) => id === form.department)?.name}
                error={errorOf("departmentId")}
                onPress={() => setSheet("team")}
              />
            )}
            {kind === "expense" ? (
              <SelectField
                label="Category"
                required
                value={categories.find(({ id }) => id === form.category)?.name}
                error={errorOf("categoryId")}
                onPress={() => setSheet("category")}
              />
            ) : null}
            <Field
              label="Text that goes with it"
              help="The message itself stays in the chat. Only what you write here can be read there."
              multiline
              maxLength={2000}
              value={form.excerpt}
              onChangeText={(excerpt) => edit(() => form.setExcerpt(excerpt))}
              testID="work-excerpt"
            />
          </View>
          {kind === "task" && !locked ? (
            <TextButton
              label="Split into several tasks"
              icon={icons.checklist}
              onPress={() => setSplitting(true)}
              style={styles.start}
              testID="work-split"
            />
          ) : null}
          {preview ? (
            <View style={styles.audience} testID="work-audience">
              {existing ? (
                <Notice
                  kind="grey"
                  icon={icons.info}
                  text={`This message has a task already: “${preview.existingTaskTitle ?? ""}”. No second task is made, and the fields above are not used.`}
                />
              ) : null}
              <Text style={styles.label}>{existing ? "Who can see this task" : "Who will see it"}</Text>
              <Text style={styles.words}>{preview.audienceUserIds.map(nameOf).join(", ") || "Only you"}</Text>
              <Text style={styles.quiet}>
                They see the title and the text above, not the message in the chat. Other roles later can change who sees it.
              </Text>
              <View pointerEvents={locked ? "none" : "auto"}>
                <Tick label={tick} on={form.ack} onChange={form.setAck} />
              </View>
            </View>
          ) : null}
        </View>
      </Screen>

      <TaskChoiceSheet
        open={sheet === "team"}
        title={kind === "request" ? "Team" : "Department"}
        search="Find a team"
        choices={teams.map(({ id, name }) => ({ id, label: name }))}
        value={form.department ? [form.department] : []}
        onChange={([id = ""]) => edit(() => form.setDepartment(id))}
        onClose={() => setSheet(null)}
      />
      <TaskChoiceSheet
        open={sheet === "category"}
        title="Category"
        search="Find a category"
        choices={categories.map(({ id, name }) => ({ id, label: name }))}
        value={form.category ? [form.category] : []}
        onChange={([id = ""]) => edit(() => form.setCategory(id))}
        onClose={() => setSheet(null)}
      />
      {kind === "task" ? (
        <SplitTasks
          key={form.ownerKey}
          open={splitting}
          conversation={conversation}
          message={message}
          onDone={() => {
            setSplitting(false);
            form.reloadActions();
          }}
          onClose={() => setSplitting(false)}
        />
      ) : null}
      <ConfirmSheet
        open={leaving}
        title="Leave this form?"
        detail="Nothing is made yet. Your text is here again when you come back, until you close the app."
        confirmLabel="Leave"
        cancelLabel="Keep writing"
        onConfirm={onBack}
        onClose={() => setLeaving(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  all: { padding: space.lg, paddingBottom: space.xxl, gap: space.fields },
  fields: { gap: space.fields },
  message: {
    padding: space.lg,
    gap: space.xs,
    borderRadius: radius.card,
    borderWidth: border.line,
    borderColor: color.line,
    backgroundColor: color.card,
  },
  from: { ...text.metaStrong, color: color.sub },
  words: { ...text.body, color: color.ink },
  label: { ...text.label, color: color.ink },
  quiet: { ...text.note, color: color.sub },
  audience: { gap: space.sm },
  start: { alignSelf: "flex-start" },
});
