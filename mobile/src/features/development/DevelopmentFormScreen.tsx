// No drawing: follows NewExpense
// M11-T30.3: write a development plan, change it, archive it and restore it. Only the person and the mentor can read it.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { DevelopmentLevel, DevelopmentPilot, DevelopmentPlan } from "../../../../shared/growth/types";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { Field, FieldFrame } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { Notice } from "../../ui/Notice";
import { PersonPicker } from "../../ui/PersonPicker";
import { TextButton } from "../../ui/TextButton";
import { color, space, text } from "../../ui/theme";
import { Tick } from "../../ui/Tick";
import { FormPage } from "../knowledge/FormPage";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { allowedReviewers, asChoices } from "../tasks/taskPeople";
import { areaWord, levelWord } from "./developmentWords";
import { MOST_SKILLS, MOST_STEPS, usePlanForm, type PlanField } from "./useDevelopment";

/** The server refuses more letters. */
const MOST = { title: 160, role: 120, goal: 4000, step: 1000, proof: 8000 } as const;

export type DevelopmentFormScreenProps = {
  plan?: DevelopmentPlan; // the newest version. Without it: a new plan
  pilots: DevelopmentPilot[]; // at least one
  onClose: () => void;
  /** The server saved it. The rest of the app reads again only after this. */
  onCommitted: (id: string) => void;
  onSaved: () => void;
};

export function DevelopmentFormScreen({ plan, pilots, onClose, onCommitted, onSaved }: DevelopmentFormScreenProps) {
  const { work, session } = useWorkspace();
  const form = usePlanForm({ plan, pilots, onCommitted, onSaved });
  const { plan: source, shown, locked, set } = form;
  const pilot = pilots.find(({ id }) => id === shown.pilot);
  const [tried, setTried] = useState(false);
  const [archiving, setArchiving] = useState(false);

  const me = session?.user.id ?? "";
  const mentors = work ? asChoices(work, allowedReviewers(work, me)) : [];
  const mentor = work?.people.find(({ id }) => id === shown.mentorId)?.name;
  const readers = shown.mentorId ? `Only you and ${mentor ?? "your mentor"} can read this` : "Only you can read this";
  const problemOf = (field: PlanField) => form.problems.find((one) => one.field === field);
  const errorOf = (field: PlanField) => (tried ? problemOf(field)?.text : undefined);

  return (
    <FormPage
      page="/growth"
      title={plan ? "Edit plan" : "New plan"}
      thing="plan"
      form={form}
      note={readers}
      saveLabel="Save"
      testID="plan-form"
      onTried={() => setTried(true)}
      onClose={onClose}
    >
      {source?.state === "archived" ? <Notice text="This plan is archived. You can restore it below." /> : null}
      <Field
        label="Title"
        required
        maxLength={MOST.title}
        editable={!locked}
        value={shown.title}
        onChangeText={(title) => set("title", title)}
        error={errorOf("title")}
        testID="plan-title"
      />
      {source ? null : (
        <FieldFrame label="Area" required loose help="Another area has its own role, level and skills.">
          <ChoiceSwitch
            label="Area"
            options={pilots.map(({ id }) => ({ value: id, label: areaWord(id) }))}
            value={shown.pilot}
            onChange={(id) => {
              const next = pilots.find((one) => one.id === id);
              if (next) form.choosePilot(next);
            }}
          />
        </FieldFrame>
      )}
      <Field
        label="Role you want"
        required
        maxLength={MOST.role}
        editable={!locked}
        help="It changes no rights in the app."
        value={shown.careerRole}
        onChangeText={(role) => set("careerRole", role)}
        error={errorOf("careerRole")}
        testID="plan-role"
      />
      <FieldFrame label="Level" required loose>
        <ChoiceSwitch<DevelopmentLevel>
          label="Level"
          options={(pilot?.levels ?? [shown.careerLevel]).map((level) => ({ value: level, label: levelWord(level) }))}
          value={shown.careerLevel}
          onChange={(level) => set("careerLevel", level)}
        />
      </FieldFrame>
      <FieldFrame
        label="Skills"
        required
        help={`Choose 1 to ${MOST_SKILLS}`}
        error={shown.competencyIds.length > MOST_SKILLS ? problemOf("competencyIds")?.text : errorOf("competencyIds")}
      >
        <Card flush>
          {(pilot?.competencies ?? shown.competencyIds.map((id) => ({ id, label: id }))).map(({ id, label }) => (
            <Tick key={id} label={label} on={shown.competencyIds.includes(id)} onChange={() => form.toggleSkill(id)} />
          ))}
        </Card>
      </FieldFrame>
      <Field
        label="Goal"
        required
        multiline
        maxLength={MOST.goal}
        editable={!locked}
        value={shown.objective}
        onChangeText={(goal) => set("objective", goal)}
        error={errorOf("objective")}
        testID="plan-goal"
      />
      <StepFields
        words={form.learning}
        suggested={pilot?.suggestedLearning ?? []}
        locked={locked}
        error={problemOf("learningActions")?.text}
        onChange={form.setLearning}
      />
      <Field
        label="Proof of your work"
        multiline
        maxLength={MOST.proof}
        editable={!locked}
        help="What you did and what others can look at."
        value={shown.evidenceNote}
        onChangeText={(proof) => set("evidenceNote", proof)}
        testID="plan-proof"
      />
      <PersonPicker
        label="Mentor"
        people={mentors}
        value={shown.mentorId ? [shown.mentorId] : []}
        none="No mentor"
        onChange={([mentorId = ""]) => set("mentorId", mentorId)}
      />
      <Notice icon={icons.lock} text={`${readers}. No chat is copied into it.`} />
      {form.unknown && !form.busy ? null : (
        <Card flush>
          <Tick label="I looked who can read it" on={form.confirmed} onChange={form.toggleConfirmed} />
        </Card>
      )}
      {!source || locked ? null : source.state === "archived" ? (
        <Button
          label="Restore plan"
          icon={icons.undo}
          testID="plan-restore"
          onPress={() => void form.changeState("active")}
        />
      ) : (
        <Button label="Archive plan" icon={icons.history} testID="plan-archive" onPress={() => setArchiving(true)} />
      )}

      <ConfirmSheet
        open={archiving}
        title="Archive this plan?"
        detail={`It moves to Older plans. You can restore it later.${
          form.typed ? " What you changed here is not saved." : ""
        }`}
        confirmLabel="Archive plan"
        confirmIcon={icons.history}
        onConfirm={() => {
          setArchiving(false);
          void form.changeState("archived");
        }}
        onClose={() => setArchiving(false)}
      />
    </FormPage>
  );
}

type StepFieldsProps = {
  words: string; // one step in each line, as the form keeps them
  suggested: readonly string[];
  locked: boolean;
  error?: string;
  onChange: (words: string) => void;
};

function StepFields({ words, suggested, locked, error, onChange }: StepFieldsProps) {
  const steps = words.split("\n");
  const keep = (next: readonly string[]) => onChange(next.join("\n"));
  const add = (step: string) => {
    // An empty field is used first
    const empty = steps.findIndex((one) => !one.trim());
    if (empty >= 0) keep(steps.map((one, at) => (at === empty ? step : one)));
    else keep([...steps, step]);
  };
  const room = steps.length < MOST_STEPS || steps.some((one) => !one.trim());
  const open = suggested.filter((one) => !steps.some((step) => step.trim() === one));
  return (
    <View style={styles.steps}>
      {steps.map((step, at) => (
        <View key={at}>
          <Field
            label={`Step ${at + 1}`}
            multiline
            maxLength={MOST.step}
            editable={!locked}
            value={step}
            // One step is one line on the server
            onChangeText={(next) => keep(steps.map((one, i) => (i === at ? next.replace(/[\r\n]+/g, " ") : one)))}
            testID={`plan-step-${at + 1}`}
          />
          {steps.length > 1 ? (
            <TextButton
              label="Remove"
              spokenLabel={`Remove step ${at + 1}`}
              small
              style={styles.remove}
              onPress={() => keep(steps.filter((_, i) => i !== at))}
            />
          ) : null}
        </View>
      ))}
      {error ? <Notice kind="red" text={error} /> : null}
      {steps.length < MOST_STEPS ? (
        <Button label="Add a step" icon={icons.add} testID="plan-add-step" onPress={() => keep([...steps, ""])} />
      ) : null}
      {open.length && room ? (
        <View>
          <Text style={styles.suggested}>Suggested steps</Text>
          {open.map((one) => (
            <View key={one} style={styles.suggestion}>
              <Text style={styles.suggestedWords}>{one}</Text>
              <TextButton label="Add" spokenLabel={`Add the step ${one}`} onPress={() => add(one)} />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  steps: { gap: space.md },
  remove: { alignSelf: "flex-end" },
  suggested: { ...text.label, color: color.ink },
  suggestion: { flexDirection: "row", alignItems: "center", gap: space.md },
  suggestedWords: { ...text.longText, color: color.ink, flex: 1, minWidth: 0 },
});
