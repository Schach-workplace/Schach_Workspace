import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { canAddChecklistItem } from "../../../../shared/taskValidation";
import { businessKey } from "../../businessAttempts";
import type { TaskCreateDraft } from "../../taskCreateModel";
import { Button } from "../../ui/Button";
import { icons } from "../../ui/icons";
import { RadioRow } from "../../ui/RadioRow";
import { Sheet } from "../../ui/Sheet";
import { TextButton } from "../../ui/TextButton";
import { color, space, text } from "../../ui/theme";
import { AddLine, CheckLine } from "./TaskFormParts";
import { useTaskTemplates } from "./useTaskTemplates";

type Values = Pick<TaskCreateDraft, "checklist" | "criterion">;

export type ChecklistSheetProps = Values & {
  open: boolean;
  canRename?: boolean; // on Edit task: a pencil on every check
  problem?: string; // what is wrong with the list
  onChange: (change: Partial<Values>) => void;
  onClose: () => void;
};

const MOST = 100;

/** The checks of a task. A text that is not added yet stays in the form, so that it is never lost. */
export function ChecklistSheet({
  open, checklist, criterion, canRename = false, problem = "", onChange, onClose,
}: ChecklistSheetProps) {
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false); // the list of saved checklists is open
  const { templates } = useTaskTemplates("checklist", open);

  const add = (): boolean => {
    const words = criterion.trim();
    if (!words) {
      setError("Write the check first.");
      return false;
    }
    if (!canAddChecklistItem(words, checklist.length)) {
      setError(checklist.length >= MOST ? "A task can have at most 100 checks." : "Make this check shorter.");
      return false;
    }
    setError("");
    onChange({ checklist: [...checklist, { id: businessKey(), text: words, done: false }], criterion: "" });
    return true;
  };
  const close = () => {
    setError("");
    setSaved(false);
    onClose();
  };
  const addSaved = (checks: readonly string[]) => {
    const here = new Set(checklist.map((one) => one.text));
    const more = checks.filter((words) => !here.has(words));
    setSaved(false);
    if (checklist.length + more.length > MOST) {
      setError("A task can have at most 100 checks. Remove some first.");
      return;
    }
    setError("");
    onChange({ checklist: [...checklist, ...more.map((words) => ({ id: businessKey(), text: words, done: false }))] });
  };

  return (
    <Sheet
      open={open}
      title={saved ? "Add a saved checklist" : "Checklist"}
      onClose={close}
      actions={
        saved ? (
          <Button label="Go back" icon={icons.back} onPress={() => setSaved(false)} />
        ) : (
          <Button
            label="Done"
            kind="primary"
            icon={icons.check}
            onPress={() => {
              if (!criterion.trim() || add()) close();
            }}
          />
        )
      }
    >
      {saved ? (
        <>
          <Text style={styles.intro}>The checks are copied into this task. You can change them.</Text>
          {templates?.map(({ id, name, defaults }) => (
            <RadioRow
              key={id}
              label={name}
              detail={defaults.checklist.length === 1 ? "1 check" : `${defaults.checklist.length} checks`}
              selected={false}
              onPress={() => addSaved(defaults.checklist)}
            />
          ))}
        </>
      ) : (
        <>
          {checklist.map(({ id, text: words }) => (
            <CheckLine
              key={id}
              words={words}
              onRemove={() => onChange({ checklist: checklist.filter((one) => one.id !== id) })}
              onRename={
                canRename
                  ? (next) => onChange({ checklist: checklist.map((one) => (one.id === id ? { ...one, text: next } : one)) })
                  : undefined
              }
            />
          ))}
          <AddLine
            label="Add a check"
            value={criterion}
            onChange={(words) => {
              setError("");
              onChange({ criterion: words });
            }}
            onAdd={add}
            error={error || problem}
            testID="task-check"
          />
          {templates?.length ? (
            <View style={styles.saved}>
              <TextButton label="Add a saved checklist" icon={icons.template} onPress={() => setSaved(true)} />
            </View>
          ) : null}
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  intro: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.wide },
  saved: { paddingHorizontal: space.lg, paddingBottom: space.md, alignItems: "flex-start" },
});
