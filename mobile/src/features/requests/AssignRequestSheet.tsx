// No drawing: follows NewTask
// M11-T26.3: gives a request from chat to a person. It becomes a task with an owner, a deadline and maybe a reviewer.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../ui/Button";
import { DateChoice } from "../../ui/DateChoice";
import { icons } from "../../ui/icons";
import { useMessage } from "../../ui/Message";
import { PersonPicker } from "../../ui/PersonPicker";
import { RadioRow } from "../../ui/RadioRow";
import { Sheet } from "../../ui/Sheet";
import { TextButton } from "../../ui/TextButton";
import { color, space, text } from "../../ui/theme";
import { TimeField } from "../../ui/TimeField";
import type { workDeadline } from "../../workDates";
import { keptForms } from "../shell/keepForm";
import type { WorkData } from "../shell/workspaceTypes";
import { allowedOwners, allowedReviewers, asChoices } from "../tasks/taskPeople";
import { deadlineOf, type AssignDraft, type AssignProblem, type ChatRequest } from "./useChatRequests";

/** The name of the filled sheet in the list of unsaved forms. */
export const assignForm = (company: string, id: string) => `requests/assign:${company}:${id}`;

export type AssignRequestSheetProps = {
  open: boolean;
  request: ChatRequest;
  work: WorkData;
  form: string; // assignForm()
  zone: string;
  busy: boolean;
  error: string; // what the server said
  onAssign: (draft: AssignDraft, deadline: ReturnType<typeof workDeadline>) => void;
  onClose: () => void;
};

export function AssignRequestSheet({
  open, request, work, form, zone, busy, error, onAssign, onClose,
}: AssignRequestSheetProps) {
  const say = useMessage();
  const [typed, setTyped] = useState<AssignDraft>(
    () => keptForms.read<AssignDraft>(form) ?? { ownerId: work.me.id, reviewerId: "", date: "", time: "", instant: "" },
  );
  const [tried, setTried] = useState(false);
  const owners = allowedOwners(work);
  const reviewers = allowedReviewers(work, typed.ownerId);
  // Somebody who is not in the lists any more cannot get it
  const draft: AssignDraft = {
    ...typed,
    ownerId: owners.some(({ id }) => id === typed.ownerId) ? typed.ownerId : "",
    reviewerId: reviewers.some(({ id }) => id === typed.reviewerId) ? typed.reviewerId : "",
  };
  const deadline = deadlineOf(draft, zone);
  // Asked without the chosen one, so that both stay in view
  const both = deadlineOf({ ...draft, instant: "" }, zone);
  const choices = "choices" in both ? both.choices : [];
  const problems: AssignProblem[] = [];
  if (!draft.ownerId) problems.push({ field: "ownerId", text: "Choose who is responsible." });
  if ("problem" in deadline) problems.push(deadline.problem);
  const errorOf = (field: AssignProblem["field"]) =>
    // A time that does not exist shows at once, what is missing only after a try
    tried || field === "time" ? problems.find((one) => one.field === field)?.text : undefined;

  function set(part: Partial<AssignDraft>) {
    if (busy) return;
    const next = { ...draft, ...part };
    keptForms.keep(form, next);
    setTyped(next);
  }
  function assign() {
    if (draft.ownerId && "value" in deadline) return onAssign(draft, deadline.value);
    setTried(true);
    say({
      kind: "missing",
      title: problems.length > 1 ? `${problems.length} things are missing` : "One thing is missing",
      detail: problems[0]?.text,
    });
  }

  return (
    <Sheet
      open={open}
      title="Give it to a person"
      onClose={onClose}
      busy={busy}
      error={error || undefined}
      actions={
        <Button
          label="Make task"
          kind="primary"
          icon={icons.check}
          busy={busy}
          busyLabel="Making the task…"
          testID="assign-save"
          onPress={assign}
        />
      }
    >
      <View style={styles.form}>
        <View>
          <Text style={styles.name}>{request.title}</Text>
          <Text style={styles.quiet}>It becomes a task of this person.</Text>
        </View>
        <PersonPicker
          label="Accountable owner"
          required
          people={asChoices(work, owners)}
          value={draft.ownerId ? [draft.ownerId] : []}
          error={errorOf("ownerId")}
          // Nobody checks the own work, so another owner may need another reviewer
          onChange={([ownerId = ""]) => set({ ownerId, reviewerId: "" })}
        />
        <PersonPicker
          label="Reviewer"
          icon={icons.reviewer}
          people={asChoices(work, reviewers)}
          value={draft.reviewerId ? [draft.reviewerId] : []}
          none="No reviewer"
          onChange={([reviewerId = ""]) => set({ reviewerId })}
        />
        <DateChoice
          label="Deadline"
          required
          sheetTitle="Pick the deadline"
          value={draft.date}
          valueNote={draft.time ? undefined : "end of the day"}
          timeZone={zone}
          error={errorOf("date")}
          onChange={(date) => set({ date, instant: "" })}
        />
        {draft.date ? (
          <View>
            <TimeField
              label="Time"
              value={draft.time}
              error={errorOf("time")}
              onChange={(time) => set({ time, instant: "" })}
            />
            {choices.map((at, index) => (
              <RadioRow
                key={at}
                label={index === 0 ? "The first time" : "The second time"}
                detail="The clock goes back on this day."
                selected={draft.instant === at}
                onPress={() => set({ instant: at })}
              />
            ))}
            {draft.time ? (
              <View style={styles.clear}>
                <TextButton label="No time" spokenLabel="No time, until the end of the day" onPress={() => set({ time: "", instant: "" })} />
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  form: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.fields },
  name: { ...text.workTitle, color: color.ink },
  quiet: { ...text.note, color: color.sub },
  clear: { alignItems: "flex-start" },
});
