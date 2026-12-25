// M11-T23.3: time, person, department and project of Check the plan. Nothing changes before Show, and a time that the
// server cannot read cannot be chosen.
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../ui/Button";
import { DateChoice } from "../../ui/DateChoice";
import { icons, type AppIcon } from "../../ui/icons";
import { PersonPicker } from "../../ui/PersonPicker";
import { SelectField } from "../../ui/SelectField";
import { Sheet } from "../../ui/Sheet";
import { space } from "../../ui/theme";
import { shiftDate } from "../../workDates";
import { TaskChoiceSheet } from "../tasks/TaskChoiceSheet";
import { allowedPeriod, MOST_DAYS, type PlanFilters } from "./planningPeriod";

type Named = { id: string; name: string };

export type PlanningFiltersSheetProps = {
  open: boolean;
  onClose: () => void;
  filters: PlanFilters;
  onShow: (filters: PlanFilters) => void;
  onClear: () => void;
  zone: string;
  people: readonly Named[];
  departments: readonly Named[];
  projects: readonly Named[];
};

export function PlanningFiltersSheet({
  open,
  onClose,
  filters,
  onShow,
  onClear,
  zone,
  people,
  departments,
  projects,
}: PlanningFiltersSheetProps) {
  const [draft, setDraft] = useState(filters);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setDraft(filters);
  }
  const set = (change: Partial<PlanFilters>) => {
    const next = { ...draft, ...change };
    setDraft({ ...next, ...allowedPeriod(next.from, next.to) });
  };
  return (
    <Sheet
      open={open}
      title="Time and filters"
      onClose={onClose}
      actions={
        <>
          <Button
            label="Clear"
            icon={icons.close}
            spokenLabel="Clear all filters"
            testID="plan-filters-clear"
            onPress={() => {
              onClear();
              onClose();
            }}
          />
          <Button
            kind="primary"
            label="Show"
            icon={icons.check}
            spokenLabel="Show the plan"
            testID="plan-filters-show"
            onPress={() => {
              onShow(draft);
              onClose();
            }}
          />
        </>
      }
    >
      <View style={styles.body}>
        <DateChoice
          label="First day"
          sheetTitle="Pick the first day"
          timeZone={zone}
          value={draft.from}
          onChange={(from) => set({ from })}
        />
        <DateChoice
          label="Last day"
          sheetTitle="Pick the last day"
          timeZone={zone}
          min={draft.from}
          max={shiftDate(draft.from, MOST_DAYS - 1)}
          value={draft.to}
          onChange={(to) => set({ to })}
          help={`The plan can show ${MOST_DAYS} days at most.`}
        />
        <PersonPicker
          label="Person"
          people={people}
          value={draft.ownerId ? [draft.ownerId] : []}
          none="Everyone"
          onChange={([ownerId = ""]) => set({ ownerId })}
        />
        <NamedField
          label="Department"
          all="All departments"
          icon={icons.people}
          rows={departments}
          value={draft.departmentId}
          onChange={(departmentId) => set({ departmentId })}
        />
        <NamedField
          label="Project"
          all="All projects"
          icon={icons.projects}
          rows={projects}
          value={draft.projectId}
          onChange={(projectId) => set({ projectId })}
        />
      </View>
    </Sheet>
  );
}

// A field that opens a sheet with one list to choose from.
function NamedField({
  label,
  all,
  icon,
  rows,
  value,
  onChange,
}: {
  label: string;
  all: string;
  icon: AppIcon;
  rows: readonly Named[];
  value: string;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <SelectField
        label={label}
        icon={icon}
        value={value ? (rows.find(({ id }) => id === value)?.name ?? "Not in the list any more") : all}
        onPress={() => setOpen(true)}
      />
      <TaskChoiceSheet
        open={open}
        title={label}
        none={all}
        choices={rows.map(({ id, name }) => ({ id, label: name }))}
        value={value ? [value] : []}
        onChange={([id = ""]) => onChange(id)}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  body: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.fields },
});
