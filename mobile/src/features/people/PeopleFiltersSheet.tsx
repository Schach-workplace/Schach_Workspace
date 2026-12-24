import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../ui/Button";
import { FilterChip } from "../../ui/FilterChip";
import { icons } from "../../ui/icons";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { noPeopleFilters, type PeopleFilters, type PeopleStatus } from "./usePeopleList";

type Choice<T extends string> = { value: T; label: string };

export type PeopleFiltersSheetProps = {
  open: boolean;
  onClose: () => void;
  filters: PeopleFilters;
  onChange: (filters: PeopleFilters) => void; // at once: the list behind the sheet follows each tap
  departments: readonly { id: string; name: string }[];
  leader: boolean; // only leaders see invited people
};

export const statusChoices = (leader: boolean): Choice<PeopleStatus>[] => [
  { value: "", label: "Everyone" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  ...(leader
    ? [
        { value: "invited" as const, label: "Invited" },
        { value: "expired" as const, label: "Expired" },
      ]
    : []),
];

export function PeopleFiltersSheet({ open, onClose, filters, onChange, departments, leader }: PeopleFiltersSheetProps) {
  return (
    <Sheet
      open={open}
      title="Filter people"
      onClose={onClose}
      actions={
        <>
          <Button
            label="Clear"
            icon={icons.close}
            spokenLabel="Clear all filters"
            testID="people-filters-clear"
            onPress={() => {
              onChange(noPeopleFilters);
              onClose();
            }}
          />
          <Button
            label="Show people"
            kind="primary"
            icon={icons.check}
            testID="people-filters-show"
            onPress={onClose}
          />
        </>
      }
    >
      <View style={styles.body}>
        <Chips
          label="Status"
          choices={statusChoices(leader)}
          value={filters.status}
          onChange={(status) => onChange({ ...filters, status })}
        />
        {departments.length ? (
          <Chips
            label="Department"
            choices={[
              { value: "", label: "All departments" },
              ...departments.map(({ id, name }) => ({ value: id, label: name })),
            ]}
            value={filters.departmentId}
            onChange={(departmentId) => onChange({ ...filters, departmentId })}
          />
        ) : null}
      </View>
    </Sheet>
  );
}

function Chips<T extends string>({
  label,
  choices,
  value,
  onChange,
}: {
  label: string;
  choices: readonly Choice<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <View style={styles.group}>
      {/* The group says its own name */}
      <View aria-hidden>
        <Text style={styles.label}>{label}</Text>
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.chips}>
        {choices.map((one) => (
          <FilterChip
            key={one.value}
            choice="one"
            label={one.label}
            on={one.value === value}
            onPress={() => onChange(one.value)}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.fields },
  group: { gap: space.sm },
  label: { ...text.label, color: color.ink },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
