import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { taskFieldsError, taskTags } from "../../../../shared/taskValidation";
import { Button } from "../../ui/Button";
import { icons } from "../../ui/icons";
import { RadioRow } from "../../ui/RadioRow";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { AddLine } from "./TaskFormParts";

export type TagsSheetProps = {
  open: boolean;
  value: string; // with commas, as in the draft
  used: readonly string[]; // tags of other tasks, most used first
  onChange: (value: string) => void;
  onClose: () => void;
};

const SHOWN = 30;

export function TagsSheet({ open, value, used, onChange, onClose }: TagsSheetProps) {
  const [words, setWords] = useState("");
  const [error, setError] = useState("");
  const chosen = taskTags(value);
  const rows = [...new Set([...used.slice(0, SHOWN), ...chosen])];

  const set = (tags: string[]): boolean => {
    if (taskFieldsError({ tags })) {
      setError(tags.length > 30 ? "Use at most 30 tags." : "Make this tag shorter.");
      return false;
    }
    setError("");
    onChange(tags.join(", "));
    return true;
  };
  const add = (): boolean => {
    const more = taskTags(words);
    if (!more.length) {
      setError("Write the tag first.");
      return false;
    }
    if (!set([...new Set([...chosen, ...more])])) return false;
    setWords("");
    return true;
  };
  const close = () => {
    setError("");
    setWords("");
    onClose();
  };

  return (
    <Sheet
      open={open}
      title="Tags"
      onClose={close}
      actions={
        <Button
          label="Done"
          kind="primary"
          icon={icons.check}
          onPress={() => {
            if (!words.trim() || add()) close();
          }}
        />
      }
    >
      <Text style={styles.intro}>Tags help people find the task.</Text>
      <View>
        {rows.map((tag) => (
          <RadioRow
            key={tag}
            label={tag}
            multiple
            selected={chosen.includes(tag)}
            onPress={() => set(chosen.includes(tag) ? chosen.filter((one) => one !== tag) : [...chosen, tag])}
          />
        ))}
      </View>
      <AddLine
        label="Add a new tag"
        value={words}
        onChange={(next) => {
          setError("");
          setWords(next);
        }}
        onAdd={add}
        error={error}
        testID="task-tag"
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  intro: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.wide },
});
