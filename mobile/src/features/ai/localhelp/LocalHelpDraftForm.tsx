// No drawing: follows NewTask
// M3-T07.3: check a suggestion of AI, fill in what is missing, see who can read it, and only then make it.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { IntelligenceAuthored } from "../../../../../shared/intelligence/publication";
import type { IntelligenceJob } from "../../../../../shared/intelligence/types";
import { workspaceRoleLabels } from "../../../../../shared/workspaceNavigation";
import { ActionStrip } from "../../../ui/ActionStrip";
import { AmountField } from "../../../ui/AmountField";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { DateChoice } from "../../../ui/DateChoice";
import { Field } from "../../../ui/Field";
import { icons, type AppIcon } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { PersonPicker } from "../../../ui/PersonPicker";
import { ScreenState } from "../../../ui/ScreenState";
import { SelectField } from "../../../ui/SelectField";
import { color, space, text } from "../../../ui/theme";
import { Tick } from "../../../ui/Tick";
import { companyDate } from "../../../workDates";
import { phoneOffline } from "../../shell/connection";
import { PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { TaskChoiceSheet, type TaskChoice } from "../../tasks/TaskChoiceSheet";
import { useHelpDraft, type DraftKind, type DraftResult } from "./useHelpDraft";

const WORDS: Record<DraftKind, { title: string; create: string }> = {
  task: { title: "New task", create: "Create task" },
  expense: { title: "New expense", create: "Create expense" },
  intake: { title: "New request", create: "Send request" },
};

type ChoiceField = "anchorMessageId" | "actionId" | "departmentId" | "categoryId";
type ChoiceInfo = { label: string; icon: AppIcon; required: boolean; choices: TaskChoice[]; help?: string };

export type LocalHelpDraftFormProps = {
  jobId: string;
  index: number;
  kind: DraftKind;
  job?: IntelligenceJob;
  refused: boolean;
  onBack: () => void; // to the result. What was typed stays
  onCreated: (result: DraftResult, here: boolean) => void;
};

export function LocalHelpDraftForm({ jobId, index, kind, job, refused, onBack, onCreated }: LocalHelpDraftFormProps) {
  const w = useWorkspace();
  const { strip } = useConnection();
  const say = useMessage();
  const form = useHelpDraft({ jobId, index, kind, job, refused, onCreated });
  const { fields, set, missing, preview, unknown } = form;
  const [tried, setTried] = useState(false); // the button was pressed: now also show what is missing
  const [choosing, setChoosing] = useState<ChoiceField | null>(null);
  const [today] = useState(() => new Date());

  const zone = w.work?.company.timezone || "Asia/Kolkata";
  const day = companyDate(today, zone);
  const people = (w.work?.people ?? [])
    .filter(({ active, role }) => active && role !== "viewer")
    .map(({ id, name, role }) => ({ id, name, detail: workspaceRoleLabels[role] ?? role }));
  const nameOf = (id: string) => w.work?.people.find((one) => one.id === id)?.name ?? "Another person of this chat";
  const errorAt = (place: keyof IntelligenceAuthored) => (tried && missing?.place === place ? missing.detail : undefined);
  const page = { page: "/intelligence/[id]", id: jobId, title: WORDS[kind].title, onBack, testID: "local-help-draft" };

  if (form.denied || (!form.available && !unknown && !form.busy && job))
    return (
      <PageFrame {...page} subtitle="From AI help">
        <ScreenState
          icon={icons.lock}
          title="You cannot use this suggestion"
          detail="A record was changed or your access is different now. Start AI help again from the record."
          action={{ label: "Back to the result", onPress: onBack }}
        />
      </PageFrame>
    );

  const existing = preview?.outcome === "existing";
  const note = unknown
    ? "No answer yet"
    : missing
      ? missing.note
      : !job
        ? "Checking the records"
        : !preview
          ? "Next: see who can read it"
          : form.agreed
            ? "Ready"
            : "The tick is missing";

  function press() {
    if (phoneOffline(strip)) {
      say({ kind: "failed", title: "No internet", detail: "Nothing was sent. What you typed stays here." });
    } else if (unknown) {
      if (form.canTryAgain) form.create();
      else say({ kind: "info", title: "One moment", detail: "We are asking the server about your first try." });
    } else if (missing) {
      setTried(true);
      say({ kind: "missing", title: missing.note, detail: missing.detail });
    } else if (!job) say({ kind: "info", title: "One moment", detail: "We are checking the records." });
    else if (!preview) form.check();
    else if (!form.agreed) say({ kind: "missing", title: "The tick is missing", detail: "Say that you checked it." });
    else form.create();
  }

  const choices: Record<ChoiceField, ChoiceInfo> = {
    anchorMessageId: {
      label: "From which message",
      icon: icons.message,
      required: true,
      choices: form.messages.map(({ messageId }, at) => ({
        id: messageId,
        label: job?.sources?.find((one) => one.id === messageId)?.label || `Message ${at + 1}`,
      })),
    },
    actionId: {
      label: "Which part of it",
      icon: icons.checklist,
      required: true,
      choices: form.actions.map(({ id, title }) => ({ id, label: title })),
      help: form.parts.loading ? "Reading the message" : undefined,
    },
    departmentId: {
      label: "Department",
      icon: icons.place,
      required: kind === "intake",
      choices: (w.work?.departments ?? []).map(({ id, name }) => ({ id, label: name })),
    },
    categoryId: {
      label: "Category",
      icon: icons.tag,
      required: true,
      choices: (w.work?.expenseCategories ?? []).map(({ id, name }) => ({ id, label: name })),
    },
  };
  const choice = (field: ChoiceField) => {
    const { label, icon, required, choices: list, help } = choices[field];
    return (
      <SelectField
        label={label}
        icon={icon}
        required={required}
        value={list.find(({ id }) => id === fields[field])?.label}
        placeholder="Choose"
        help={help}
        error={errorAt(field)}
        onPress={() => setChoosing(field)}
      />
    );
  };

  return (
    <PageFrame
      {...page}
      subtitle="Suggested by AI, checked by you"
      strip={
        <ActionStrip aboveTabs note={note} noteIcon={missing && !unknown ? icons.record : undefined}>
          <Button
            kind="primary"
            label={
              unknown ? "Try again" : !preview || missing ? "Check it" : existing ? "Use the task that is there" : WORDS[kind].create
            }
            icon={unknown ? icons.retry : icons.check}
            busy={form.busy || form.checking}
            busyLabel={form.busy ? "Sending…" : "Checking…"}
            onPress={press}
            testID="local-help-create"
          />
        </ActionStrip>
      }
    >
      <View style={styles.form}>
        {unknown ? (
          <Notice
            kind="red"
            icon={icons.lock}
            text="The answer did not arrive. It may be made already. Try again sends the same words, so it is never made twice."
          />
        ) : (
          <>
            <Field
              label="Title"
              required
              value={fields.title}
              onChangeText={(title) => set({ title })}
              error={errorAt("title")}
              testID="local-help-title"
            />
            <Field
              label={kind === "task" ? "Outcome and context" : "Details"}
              multiline
              value={fields.description}
              onChangeText={(description) => set({ description })}
            />
            {/* One message or one part is no choice, but it must show when the kept one is not there any more */}
            {form.inChat && (form.messages.length > 1 || !fields.anchorMessageId) ? choice("anchorMessageId") : null}
            {form.inChat && kind === "task" && fields.anchorMessageId ? (
              form.parts.failed ? (
                <Notice
                  kind="red"
                  text="The parts of the message did not load."
                  action={{ label: "Try again", onPress: form.parts.readAgain }}
                />
              ) : form.actions.length === 1 && form.actions[0].id === fields.actionId ? null : (
                choice("actionId")
              )
            ) : null}
            {kind === "task" ? (
              <>
                <PersonPicker
                  label="Accountable owner"
                  required
                  people={people}
                  value={fields.ownerId ? [fields.ownerId] : []}
                  onChange={([ownerId = ""]) =>
                    set({ ownerId, ...(ownerId === fields.reviewerId ? { reviewerId: "" } : {}) })
                  }
                  error={errorAt("ownerId")}
                />
                <PersonPicker
                  label="Reviewer"
                  required
                  icon={icons.reviewer}
                  people={people.filter(({ id }) => id !== fields.ownerId)}
                  value={fields.reviewerId ? [fields.reviewerId] : []}
                  onChange={([reviewerId = ""]) => set({ reviewerId })}
                  error={errorAt("reviewerId")}
                />
                <DateChoice
                  label="Deadline"
                  required
                  value={fields.dueDate}
                  onChange={(dueDate) => set({ dueDate })}
                  timeZone={zone}
                  min={day}
                  error={errorAt("dueDate")}
                />
              </>
            ) : null}
            {kind === "expense" ? (
              <>
                <AmountField
                  label="Amount"
                  required
                  currency={fields.currency}
                  value={fields.amount}
                  onChange={(amount) => set({ amount })}
                  error={errorAt("amount")}
                />
                {choice("categoryId")}
                <Field label="Vendor" icon={icons.vendor} value={fields.vendor} onChangeText={(vendor) => set({ vendor })} />
                <DateChoice
                  label="Date"
                  required
                  value={fields.expenseDate}
                  onChange={(expenseDate) => set({ expenseDate })}
                  timeZone={zone}
                  days="back"
                  max={day}
                  error={errorAt("expenseDate")}
                />
              </>
            ) : null}
            {choice("departmentId")}
          </>
        )}
        {preview && !missing && !unknown ? (
          <Card strong flush>
            <View style={styles.preview}>
              <Text style={styles.heading}>{existing ? "This work is there already" : "Who can see it"}</Text>
              {existing ? (
                <Text style={styles.words}>
                  {`"${preview.existingTaskTitle ?? "A task"}" was made from this message before. What you wrote here is not used.`}
                </Text>
              ) : null}
              <Text style={styles.words}>{preview.audienceUserIds.map(nameOf).join(", ")}</Text>
              {preview.notice ? <Text style={styles.small}>{preview.notice}</Text> : null}
            </View>
            <Tick label="I checked these fields and who can see them" on={form.agreed} onChange={form.agree} />
          </Card>
        ) : null}
        {form.error ? <Notice kind="red" text={form.error} /> : null}
      </View>
      <TaskChoiceSheet
        open={choosing !== null}
        title={choosing ? choices[choosing].label : ""}
        choices={choosing ? choices[choosing].choices : []}
        value={choosing && fields[choosing] ? [fields[choosing]] : []}
        none={choosing === "departmentId" && kind !== "intake" ? "No department" : undefined}
        onChange={([id = ""]) => {
          if (choosing) set({ [choosing]: id });
        }}
        onClose={() => setChoosing(null)}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  form: { padding: space.lg, paddingBottom: space.xxl, gap: space.fields },
  preview: { padding: space.wide, gap: space.snug },
  heading: { ...text.rowTitle, color: color.ink },
  words: { ...text.body, color: color.ink },
  small: { ...text.note, color: color.sub },
});
