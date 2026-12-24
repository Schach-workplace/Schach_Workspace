// No drawing: follows TaskFilters
// M5-T07.3 (G-FIN-C18): all filters of the expense list. Each tap works at once, so the button can say how many are left.
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../ui/Button";
import { FieldFrame } from "../../ui/Field";
import { FilterChip } from "../../ui/FilterChip";
import { icons, type AppIcon } from "../../ui/icons";
import { PersonPicker } from "../../ui/PersonPicker";
import { SelectField } from "../../ui/SelectField";
import { Sheet } from "../../ui/Sheet";
import { statusLook } from "../../ui/StatusBox";
import { space } from "../../ui/theme";
import { expenseStatus } from "../expenses/expenseWords";
import { TaskChoiceSheet } from "../tasks/TaskChoiceSheet";
import type { ExpenseChoiceLists, ExpenseFilters } from "./useExpenseList";

type ListField = "year" | "department" | "category" | "project";

export type FinanceFiltersSheetProps = {
  open: boolean;
  onClose: () => void;
  filters: ExpenseFilters;
  choices: ExpenseChoiceLists;
  count: number; // rows that match now
  me: string;
  onChange: (part: Partial<ExpenseFilters>) => void;
  onClear: () => void;
};

export function FinanceFiltersSheet({
  open,
  onClose,
  filters,
  choices,
  count,
  me,
  onChange,
  onClear,
}: FinanceFiltersSheetProps) {
  const [choosing, setChoosing] = useState<ListField | null>(null);
  if (!open && choosing) setChoosing(null);

  const lists: { field: ListField; label: string; all: string; icon: AppIcon; rows: { id: string; label: string }[] }[] = [
    { field: "year", label: "Year", all: "All years", icon: icons.date, rows: choices.years },
    { field: "department", label: "Department", all: "All departments", icon: icons.place, rows: choices.departments },
    { field: "category", label: "Category", all: "All categories", icon: icons.tag, rows: choices.categories },
    { field: "project", label: "Project", all: "All projects", icon: icons.projects, rows: choices.projects },
  ];
  const shown = lists.filter(({ rows, field }) => rows.length > 0 || filters[field]);

  return (
    <Sheet
      open={open}
      title="Filter expenses"
      onClose={onClose}
      actions={
        <>
          <Button label="Clear all" icon={icons.close} testID="finance-filters-clear" onPress={onClear} />
          <Button
            kind="primary"
            label={count === 1 ? "Show 1 expense" : `Show ${count} expenses`}
            icon={icons.check}
            testID="finance-filters-show"
            onPress={onClose}
          />
        </>
      }
    >
      <View style={styles.body}>
        <FieldFrame label="Status" loose>
          <View style={styles.chips}>
            {Object.entries(expenseStatus).map(([value, name]) => (
              <FilterChip
                key={value}
                label={statusLook[name].label}
                on={filters.status === value}
                testID={`finance-status-${value}`}
                onPress={() => onChange({ status: filters.status === value ? "all" : value })}
              />
            ))}
          </View>
        </FieldFrame>
        {shown.map(({ field, label, all, icon, rows }) => (
          <SelectField
            key={field}
            label={label}
            icon={icon}
            value={
              filters[field] ? (rows.find(({ id }) => id === filters[field])?.label ?? "Not in the list any more") : all
            }
            onPress={() => setChoosing(field)}
          />
        ))}
        {choices.people.length ? (
          <PersonPicker
            label="Person"
            people={choices.people.map(({ id, name }) => ({ id, name: id === me ? `${name} (you)` : name }))}
            value={filters.creator ? [filters.creator] : []}
            none="Everyone"
            onChange={([creator = ""]) => onChange({ creator })}
          />
        ) : null}
      </View>
      {shown.map(({ field, label, all, rows }) => (
        <TaskChoiceSheet
          key={field}
          open={open && choosing === field}
          title={label}
          none={all}
          search={`Find: ${label.toLowerCase()}`}
          choices={rows}
          value={filters[field] ? [filters[field]] : []}
          onChange={([id = ""]) => onChange({ ...filters, [field]: id })}
          onClose={() => setChoosing(null)}
        />
      ))}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.lg },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
