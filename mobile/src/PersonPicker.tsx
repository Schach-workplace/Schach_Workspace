import { useEffect, useEffectEvent, useState } from "react";
import { FlatList } from "react-native";
import { Text, TextInput, Box } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { matchesPerson, selectablePeople, selectionName, type SelectablePerson } from "./personSelection";
import { copy as copyStyle } from "./copy";
export default function PersonPicker({
  people,
  value,
  excludeIds = [],
  allowNone = false,
  includeViewers = false,
  onChange,
  label = "Person",
  disabled = false,
  authorized = true,
  departmentNames = {},
}: {
  people: SelectablePerson[];
  value: string;
  excludeIds?: string[];
  allowNone?: boolean;
  includeViewers?: boolean;
  onChange: (id: string) => void;
  label?: string;
  disabled?: boolean;
  authorized?: boolean;
  departmentNames?: Record<string, string>;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const available = authorized
    ? selectablePeople(people, excludeIds, "", includeViewers)
    : [];
  const selected = available.find((p) => p.id === value);
  const valid = !!selected;
  const invalidate = useEffectEvent(() => onChange(""));
  useEffect(() => {
    if (authorized && value && !valid) invalidate();
  }, [value, valid, authorized]);
  return (
    <Box style={copyStyle.stack}>
      <Action
        title={label + ": " + (selected ? selectionName(selected, people) : "Choose person")}
        disabled={disabled || !authorized}
        onPress={() => {
          setQuery("");
          setOpen(true);
        }}
      />
      {open && (
        <Sheet
          keyboard
          scroll={false}
          title={"Choose " + label.toLowerCase()}
          onClose={() => setOpen(false)}
        >
          <TextInput
            placeholderTextColor="#6b7588"
            autoFocus
            accessibilityLabel={"Find " + label.toLowerCase()}
            value={query}
            onChangeText={setQuery}
            placeholder="Search authorized people"
            style={ui.input}
          />
          {authorized && allowNone && (
            <Action
              title="No reviewer"
              onPress={() => {
                onChange("");
                setOpen(false);
              }}
            />
          )}
          <FlatList
            data={
              authorized
                ? selectablePeople(people, excludeIds, query, includeViewers)
                : []
            }
            keyExtractor={(p) => p.id}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              <Text style={copyStyle.text}>No authorized people match.</Text>
            }
            renderItem={({ item: p }) => (
              <Action
                title={
                  selectionName(p, people) +
                  " · " +
                  p.role +
                  (p.departmentId && departmentNames[p.departmentId]
                    ? " · " + departmentNames[p.departmentId]
                    : "")
                }
                selected={p.id === value}
                onPress={() => {
                  onChange(p.id);
                  setOpen(false);
                }}
              />
            )}
          />
        </Sheet>
      )}
    </Box>
  );
}

export function ProjectTeamPicker({
  people,
  value,
  onChange,
  disabled = false,
}: {
  people: SelectablePerson[];
  value: string[];
  onChange: (members: string[]) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const available = selectablePeople(people, [], query, true);
  const inactive = people.filter((person) => !person.active && value.includes(person.id) && matchesPerson(person, query));
  return (
    <Box style={copyStyle.stack}>
      <Action
        title={value.length ? `Project team (${value.length})` : "Choose project team"}
        disabled={disabled}
        onPress={() => {
          setQuery("");
          setOpen(true);
        }}
      />
      {open && (
        <Sheet keyboard scroll={false} title="Project team" onClose={() => setOpen(false)}>
          <Text style={copyStyle.text}>Selected people can open this project as soon as it’s saved.</Text>
          <TextInput
            accessibilityLabel="Find project team members"
            value={query}
            onChangeText={setQuery}
            placeholder="Search people"
            style={ui.input}
          />
          <FlatList
            data={[...available, ...inactive]}
            keyExtractor={(person) => person.id}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={<Text style={copyStyle.text}>No people match your search.</Text>}
            renderItem={({ item: person }) => (
              <Action
                title={selectionName(person, people) + (person.active ? "" : " (inactive)")}
                selected={value.includes(person.id)}
                disabled={disabled || (value.length >= 100 && !value.includes(person.id))}
                onPress={() => onChange(value.includes(person.id)
                  ? value.filter((id) => id !== person.id)
                  : [...value, person.id])}
              />
            )}
          />
          <Action title="Done" primary onPress={() => setOpen(false)} />
        </Sheet>
      )}
    </Box>
  );
}
