// No drawing: follows TaskFilters
// M11-T27.4 (G-WORK-C02): one person or one department. Nothing changes before Show.
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../ui/Button";
import { icons } from "../../ui/icons";
import { PersonPicker } from "../../ui/PersonPicker";
import { SelectField } from "../../ui/SelectField";
import { Sheet } from "../../ui/Sheet";
import { space } from "../../ui/theme";
import { TaskChoiceSheet } from "../tasks/TaskChoiceSheet";
import type { WorkloadFilters } from "./useWorkload";

type Named = { id: string; name: string };
export type WorkloadFiltersSheetProps = {
  open: boolean;
  filters: WorkloadFilters;
  owners: readonly (Named & { departmentId?: string })[];
  departments: readonly Named[];
  onShow: (filters: WorkloadFilters) => void;
  onClose: () => void;
};

export function WorkloadFiltersSheet({ open, filters, owners, departments, onShow, onClose }: WorkloadFiltersSheetProps) {
  const [draft, setDraft] = useState(filters);
  const [choosing, setChoosing] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setDraft(filters);
  }
  function show(next: WorkloadFilters) {
    onShow(next);
    onClose();
  }

  return (
    <Sheet
      open={open}
      title="Filters"
      onClose={onClose}
      actions={
        <>
          <Button
            label="Clear"
            icon={icons.close}
            spokenLabel="Clear all filters"
            testID="workload-filters-clear"
            onPress={() => show({ ownerId: "", departmentId: "" })}
          />
          <Button
            label="Show"
            kind="primary"
            icon={icons.check}
            spokenLabel="Show the workload"
            testID="workload-filters-show"
            onPress={() => show(draft)}
          />
        </>
      }
    >
      <View style={styles.body}>
        <PersonPicker
          label="Person"
          people={owners.map(({ id, name, departmentId }) => ({
            id,
            name,
            detail: departments.find((one) => one.id === departmentId)?.name,
          }))}
          value={draft.ownerId ? [draft.ownerId] : []}
          none="Everyone"
          onChange={([ownerId = ""]) => setDraft({ ...draft, ownerId })}
        />
        <SelectField
          label="Department"
          icon={icons.people}
          value={departments.find(({ id }) => id === draft.departmentId)?.name ?? "All departments"}
          onPress={() => setChoosing(true)}
        />
      </View>
      <TaskChoiceSheet
        open={open && choosing}
        title="Department"
        none="All departments"
        search="Find a department"
        choices={departments.map(({ id, name }) => ({ id, label: name }))}
        value={draft.departmentId ? [draft.departmentId] : []}
        onChange={([departmentId = ""]) => setDraft({ ...draft, departmentId })}
        onClose={() => setChoosing(false)}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.fields },
});
