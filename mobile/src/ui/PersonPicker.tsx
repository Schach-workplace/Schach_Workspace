import { useRef, useState } from "react";
import { StyleSheet, Text, View, type HostInstance } from "react-native";
import { Button } from "./Button";
import { icons, type AppIcon } from "./icons";
import { RadioRow } from "./RadioRow";
import { SearchField } from "./SearchField";
import { SelectField } from "./SelectField";
import { Sheet } from "./Sheet";
import { color, space, text } from "./theme";

export type PickPerson = {
  id: string;
  name: string; // "Rohan Mehta (you)"
  detail?: string; // role or department. Shown when two people have the same name
};

const SEARCH_FROM = 7; // fewer people are seen at a glance
const SHOWN = 60; // a longer list is slow and nobody reads it: search instead

const plain = (words: string) =>
  words
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

const sameNames = (people: readonly PickPerson[]) => {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const { name } of people) {
    const key = plain(name);
    if (seen.has(key)) twice.add(key);
    seen.add(key);
  }
  return twice;
};

export type PersonListProps = {
  people: readonly PickPerson[];
  value: readonly string[]; // ids
  multiple?: boolean;
  onChange: (ids: string[]) => void;
  intro?: string; // above the list: "They can see and help. The owner stays responsible."
  note?: string; // under the list
  none?: string; // a first row that chooses nobody: "No reviewer". Only for one person
  alwaysSearch?: boolean;
};

// The list without its field, for a page or a sheet that is already there.
export function PersonList({ people, value, multiple = false, onChange, intro, note, none, alwaysSearch }: PersonListProps) {
  const [search, setSearch] = useState("");
  const twice = sameNames(people);
  const words = plain(search).split(/\s+/).filter(Boolean);
  const found = people.filter((person) => {
    const all = plain(`${person.name} ${person.detail ?? ""}`);
    return words.every((word) => all.includes(word));
  });
  const shown = found.slice(0, SHOWN);
  return (
    <View>
      {intro ? <Text style={[styles.note, styles.intro]}>{intro}</Text> : null}
      {alwaysSearch || people.length >= SEARCH_FROM ? (
        <View style={styles.search}>
          <SearchField label="Find a person" value={search} onChange={setSearch} />
        </View>
      ) : null}
      <View accessibilityRole={multiple ? undefined : "radiogroup"}>
        {none && !multiple && !words.length ? (
          <RadioRow label={none} selected={!value.length} onPress={() => onChange([])} />
        ) : null}
        {shown.map((person) => {
          const selected = value.includes(person.id);
          const byDetail = words.some((word) => !plain(person.name).includes(word));
          return (
            <RadioRow
              key={person.id}
              label={person.name}
              detail={twice.has(plain(person.name)) || byDetail ? person.detail : undefined}
              selected={selected}
              multiple={multiple}
              onPress={() => {
                if (!multiple) onChange([person.id]);
                else onChange(selected ? value.filter((id) => id !== person.id) : [...value, person.id]);
              }}
            />
          );
        })}
      </View>
      <View accessibilityLiveRegion="polite" collapsable={false}>
        {!people.length ? <Text style={styles.note}>There is nobody to choose yet.</Text> : null}
        {people.length && !found.length ? (
          <Text style={styles.note}>Nobody found. Check the name or try a shorter one.</Text>
        ) : null}
        {found.length > shown.length ? (
          <Text style={styles.note}>
            {`${shown.length} of ${found.length} people. Write a name to find the others.`}
          </Text>
        ) : null}
      </View>
      {note ? <Text style={styles.note}>{note}</Text> : null}
    </View>
  );
}

export type PersonPickerProps = PersonListProps & {
  label: string; // "Accountable owner"
  required?: boolean;
  placeholder?: string;
  icon?: AppIcon;
  help?: string;
  error?: string;
  loose?: boolean; // 8 instead of 6 under the label, as on New task
};

// A field that opens a sheet with people. One person: the tap closes the sheet. Several: Done closes it.
export function PersonPicker({
  label,
  required,
  placeholder,
  icon,
  help,
  error,
  loose,
  ...list
}: PersonPickerProps) {
  const { people, value, multiple = false, onChange, none } = list;
  const [open, setOpen] = useState(false);
  const field = useRef<HostInstance>(null);
  return (
    <>
      <SelectField
        ref={field}
        label={label}
        required={required}
        value={chosenWords(people, value) || none}
        placeholder={placeholder ?? (multiple ? "Choose people" : "Choose a person")}
        icon={icon ?? (multiple ? icons.people : icons.person)}
        help={help}
        error={error}
        loose={loose}
        onPress={() => setOpen(true)}
      />
      <Sheet
        open={open}
        title={label}
        onClose={() => setOpen(false)}
        returnFocusTo={field}
        actions={
          multiple ? (
            <Button label="Done" kind="primary" icon={icons.check} onPress={() => setOpen(false)} />
          ) : undefined
        }
      >
        <PersonList
          {...list}
          onChange={(ids) => {
            onChange(ids);
            if (!multiple) setOpen(false);
          }}
        />
      </Sheet>
    </>
  );
}

// "Aditi Rao", "Aditi Rao, Finance" when there are two of them, "Aditi Rao, Dev Kulkarni and 3 more"
function chosenWords(people: readonly PickPerson[], value: readonly string[]): string {
  if (!value.length) return "";
  const twice = sameNames(people);
  const names = value.map((id) => {
    const person = people.find((one) => one.id === id);
    if (!person) return "Somebody who is not in the list";
    return twice.has(plain(person.name)) && person.detail
      ? value.length === 1
        ? `${person.name}, ${person.detail}`
        : `${person.name} (${person.detail})`
      : person.name;
  });
  return names.length > 3
    ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`
    : names.join(", ");
}

const styles = StyleSheet.create({
  search: { paddingHorizontal: space.lg, paddingBottom: space.md },
  note: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingVertical: space.wide },
  intro: { paddingTop: 0 },
});
