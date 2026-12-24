// M6-T03.2: write a new result, or correct an old one: value, reason, moment and proof.
import { useEffect, useEffectEvent, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { GoalEvidenceInput } from "../../../../shared/goals/types";
import { useExecutionRead } from "../../execution";
import { FeedbackContext } from "../../feedback";
import { companyDate } from "../../workDates";
import { Button } from "../../ui/Button";
import { DateChoice } from "../../ui/DateChoice";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { dayLabel } from "../../ui/MonthGrid";
import { Notice } from "../../ui/Notice";
import { RadioRow } from "../../ui/RadioRow";
import { Sheet } from "../../ui/Sheet";
import { TextButton } from "../../ui/TextButton";
import { border, color, space, text } from "../../ui/theme";
import { TimeField, timeLabel } from "../../ui/TimeField";
import type { AppMessage } from "../shell/messages";
import { hasResult, noResultText, valueText } from "./goalMath";
import { momentText } from "./PastResults";
import { ProofSheet, type ProofPreview } from "./ProofSheet";
import { MAX_PROOF, proofKey, proofPath, useUpdateResult, type ProofCheck, type UpdateResultInput } from "./useUpdateResult";

/**
 * The card after saving (G-KPI-D03). The server shows a goal to leaders, viewers, the owner, the manager of the owner
 * and the head of the department: never to a whole department, so the card does not name one.
 */
export const savedMessage: AppMessage = {
  kind: "done",
  title: "Result saved",
  detail: "Everyone who may open this goal can see it now.",
};

export type UpdateResultSheetProps = UpdateResultInput & { now: Date; onClose: () => void };

/** The old banner would say each error once more. Here every error stands in the sheet. */
export function UpdateResultSheet(props: UpdateResultSheetProps) {
  return (
    <FeedbackContext.Provider value={null}>
      <ResultForm {...props} />
    </FeedbackContext.Provider>
  );
}

function ResultForm({ now, onClose, ...input }: UpdateResultSheetProps) {
  const { goal, correction, zone, ready, open } = input;
  const form = useUpdateResult(input);
  const { draft, problems, note, busy, locked } = form;
  const [adding, setAdding] = useState(false);
  const unit = (correction?.unit ?? goal.unit).trim();
  const before = correction
    ? `Before: ${valueText(correction.value, unit)}, ${momentText(correction.effectiveAt, zone, now)}.`
    : hasResult(goal)
      ? `Last result: ${valueText(goal.current, unit)}. Target: ${valueText(goal.target, unit)}.`
      : `${noResultText} Target: ${valueText(goal.target, unit)}.`;

  return (
    <Sheet
      open={open}
      title={correction ? "Correct a result" : "Update result"}
      onClose={onClose}
      busy={busy}
      error={note?.kind === "wrong" ? note.text : undefined}
      actions={
        <>
          {form.unsure ? <Button label="Change it" testID="result-change" onPress={form.stopAsking} /> : null}
          {form.conflict ? (
            <Button
              kind="primary"
              label="Load it again"
              icon={icons.retry}
              busy={!ready}
              busyLabel="Loading…"
              testID="result-load"
              onPress={() => void form.save()}
            />
          ) : (
            <Button
              kind="primary"
              label={form.unsure ? "Try again" : "Save result"}
              icon={form.unsure ? icons.retry : icons.check}
              busy={busy}
              busyLabel="Saving…"
              testID="result-save"
              onPress={() => void form.save()}
            />
          )}
        </>
      }
    >
      <View testID="result-form" style={styles.form}>
        {note?.kind === "info" ? <Notice text={note.text} /> : null}
        <Field
          label={unit ? `New result, ${unit === "%" ? "percent" : unit}` : "New result"}
          required
          help={before}
          error={problems.value}
          value={draft.value}
          onChangeText={form.setValue}
          editable={!locked}
          keyboardType="decimal-pad"
          testID="result-value"
        />
        <Field
          label="Why did it change?"
          required
          multiline
          error={problems.reason}
          value={draft.reason}
          onChangeText={form.setReason}
          editable={!locked}
          testID="result-reason"
        />
        {correction ? (
          <Text style={styles.quiet}>
            {goal.currentMeasurementId === correction.id
              ? "This changes the result of now. The old value stays in the past results."
              : "This changes only the past results. The result of now stays."}
          </Text>
        ) : locked ? (
          <Text style={styles.quiet}>
            {`Measured on ${momentText(draft.instant, zone, now) || `${dayLabel(draft.date)}, ${timeLabel(draft.time)}`}`}
          </Text>
        ) : (
          <>
            <DateChoice
              label="Measured on"
              required
              days="back"
              sheetTitle="Pick the day of the result"
              value={draft.date}
              max={companyDate(new Date(), zone)}
              timeZone={zone}
              onChange={form.setDate}
            />
            <TimeField label="Time" required step={5} value={draft.time} error={problems.when} onChange={form.setTime} />
            {problems.choices?.map((at, index) => (
              <RadioRow
                key={at}
                label={index === 0 ? "The first time" : "The second time"}
                detail="The clock goes back on this day."
                selected={draft.instant === at}
                onPress={() => form.chooseInstant(at)}
              />
            ))}
          </>
        )}
      </View>
      <View style={styles.proof}>
        {draft.evidence.map((one) => (
          <ProofRow
            key={`${proofKey(one)}:${form.proofRound}`}
            goalId={goal.id}
            proof={one}
            enabled={open && ready}
            onCheck={form.proofChecked}
            onGone={form.proofGone}
            onRemove={locked ? undefined : form.removeProof}
          />
        ))}
        {locked ? null : draft.evidence.length < MAX_PROOF ? (
          <TextButton label="Add proof" icon={icons.add} testID="result-add-proof" onPress={() => setAdding(true)} />
        ) : (
          <Text style={styles.quiet}>{`${MAX_PROOF} is the most that one result can have.`}</Text>
        )}
      </View>
      <ProofSheet
        open={open && adding && !locked}
        goalId={goal.id}
        onChoose={form.addProof}
        onClose={() => setAdding(false)}
      />
    </Sheet>
  );
}

type ProofRowProps = {
  goalId: string;
  proof: GoalEvidenceInput;
  enabled: boolean;
  onCheck: (key: string, check: ProofCheck) => void;
  onGone: (proof: GoalEvidenceInput) => void;
  onRemove?: (proof: GoalEvidenceInput) => void;
};

// Every chosen proof is read again: before saving, and before a lost answer is sent once more.
function ProofRow({ goalId, proof, enabled, onCheck, onGone, onRemove }: ProofRowProps) {
  const read = useExecutionRead<ProofPreview>(proofPath(goalId, proof), enabled);
  const check: ProofCheck = read.data
    ? read.data.contentHash === proof.contentHash && read.data.revision === proof.revision
      ? "ready"
      : "changed"
    : read.error
      ? "failed"
      : "checking";
  const tell = useEffectEvent((next: ProofCheck) => onCheck(proofKey(proof), next));
  useEffect(() => {
    tell(check);
  }, [check]);
  const lost = useEffectEvent(() => onGone(proof));
  useEffect(() => {
    if (read.denied) lost();
  }, [read.denied]);

  const name = read.data?.label ?? (read.error ? "This proof did not load" : "Checking the proof…");
  return (
    <View style={styles.row}>
      <View style={styles.words}>
        <Text style={styles.name}>{name}</Text>
        {check === "changed" ? <Text style={styles.quiet}>Changed after you chose it</Text> : null}
      </View>
      {check === "failed" ? <TextButton label="Try again" spokenLabel="Try again, proof" onPress={read.retry} /> : null}
      {onRemove ? <TextButton label="Take out" spokenLabel={`Take out, ${name}`} onPress={() => onRemove(proof)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  form: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.fields },
  quiet: { ...text.note, color: color.sub },
  proof: { paddingHorizontal: space.lg, paddingBottom: space.lg, alignItems: "flex-start" },
  row: {
    width: "100%",
    paddingVertical: space.xs,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space.md,
  },
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  name: { ...text.label, color: color.ink },
});
