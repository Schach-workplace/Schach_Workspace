import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../ui/Button";
import { icons } from "../../ui/icons";
import { RadioRow } from "../../ui/RadioRow";
import { SearchField } from "../../ui/SearchField";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";

export type TaskChoice = {
  id: string;
  label: string;
  detail?: string;
  words?: string; // more words that find it: "Asia/Kolkata"
};

export type TaskChoiceSheetProps = {
  open: boolean;
  title: string;
  intro?: string;
  choices: readonly TaskChoice[];
  value: readonly string[]; // ids
  multiple?: boolean; // Done closes it. Without it one tap chooses and closes
  none?: string; // a first row that chooses nothing: "No parent task"
  search?: string; // "Find a task": the field comes with a long list
  alwaysSearch?: boolean;
  onChange: (ids: string[]) => void;
  onClose: () => void;
};

const SEARCH_FROM = 9;
const SHOWN = 50; // a longer list only makes the phone slow: the search finds the rest

const plain = (words: string) => words.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

/** A list with one or several choices: tasks, projects, departments, time zones. */
export function TaskChoiceSheet({
  open, title, intro, choices, value, multiple = false, none, search = "Search", alwaysSearch, onChange, onClose,
}: TaskChoiceSheetProps) {
  const [query, setQuery] = useState("");
  if (!open && query) setQuery("");
  const words = plain(query).split(/\s+/).filter(Boolean);
  const matchingNone = none && (!words.length || (alwaysSearch && words.every((word) => plain(none).includes(word))));
  const found = choices.filter((one) => {
    const all = plain(`${one.label} ${one.detail ?? ""} ${one.words ?? ""}`);
    return words.every((word) => all.includes(word));
  });
  // What is chosen stays in view, also when it is far down in a long list
  const shown = found.filter(({ id }, index) => index < SHOWN || value.includes(id));

  const choose = (id: string) => {
    if (!multiple) {
      onChange([id]);
      onClose();
    } else onChange(value.includes(id) ? value.filter((one) => one !== id) : [...value, id]);
  };

  return (
    <Sheet
      open={open}
      title={title}
      onClose={onClose}
      actions={multiple ? <Button testID="task-choice-done" label="Done" kind="primary" icon={icons.check} onPress={onClose} /> : undefined}
    >
      {intro ? <Text style={[styles.note, styles.intro]}>{intro}</Text> : null}
      {alwaysSearch || choices.length >= SEARCH_FROM ? (
        <View style={styles.search}>
          <SearchField label={search} value={query} onChange={setQuery} />
        </View>
      ) : null}
      <View accessibilityRole={multiple ? undefined : "radiogroup"}>
        {none && matchingNone ? (
          <RadioRow
            label={none}
            selected={!value.length}
            onPress={() => {
              onChange([]);
              onClose();
            }}
          />
        ) : null}
        {shown.map(({ id, label, detail }) => (
          <RadioRow
            key={id}
            label={label}
            detail={detail}
            multiple={multiple}
            selected={value.includes(id)}
            onPress={() => choose(id)}
          />
        ))}
      </View>
      <View accessibilityLiveRegion="polite" collapsable={false}>
        {!choices.length && !matchingNone ? <Text style={styles.note}>There is nothing to choose yet.</Text> : null}
        {choices.length > 0 && !found.length && !matchingNone ? (
          <Text style={styles.note}>Nothing found. Try a shorter word.</Text>
        ) : null}
        {found.length > shown.length ? (
          <Text style={styles.note}>
            {`${shown.length} of ${found.length} are shown. Write a word to find the others.`}
          </Text>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  search: { paddingHorizontal: space.lg, paddingBottom: space.md },
  note: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingVertical: space.wide },
  intro: { paddingTop: 0 },
});
