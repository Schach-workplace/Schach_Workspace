// M4-T11.2: which deadlines the calendar shows. Nothing changes before "Show deadlines".
import { useRef, useState, type RefObject } from "react";
import { StyleSheet, View, type HostInstance } from "react-native";
import { defaultAgendaFilters, type AgendaFilters } from "../../deadlineAgenda";
import { Button } from "../../ui/Button";
import { icons } from "../../ui/icons";
import { OnOff } from "../../ui/OnOff";
import { PersonPicker } from "../../ui/PersonPicker";
import { RadioRow } from "../../ui/RadioRow";
import { SelectField } from "../../ui/SelectField";
import { Sheet } from "../../ui/Sheet";
import { space } from "../../ui/theme";
import { useWorkspace } from "../shell/WorkspaceProvider";

export type DeadlineFiltersSheetProps = {
  open: boolean;
  filters: AgendaFilters;
  onChange: (filters: AgendaFilters) => void;
  onClose: () => void;
  returnFocusTo?: RefObject<HostInstance | null>;
};

const ALL = "All departments";

export function DeadlineFiltersSheet({ open, filters, onChange, onClose, returnFocusTo }: DeadlineFiltersSheetProps) {
  const { work } = useWorkspace();
  const [draft, setDraft] = useState(filters);
  const [choosing, setChoosing] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    setChoosing(false);
    if (open) setDraft(filters);
  }
  const field = useRef<HostInstance>(null);
  const departments = work?.departments ?? [];
  const departmentName = (id: string) => departments.find((one) => one.id === id)?.name;
  const people = (work?.people ?? []).map((person) => ({
    id: person.id,
    name: person.name,
    detail: [departmentName(person.departmentId), person.employeeId || person.email].filter(Boolean).join(", "),
  }));
  const apply = (next: AgendaFilters) => {
    onChange(next);
    onClose();
  };
  const chooseDepartment = (departmentId: string) => {
    setDraft({ ...draft, departmentId });
    setChoosing(false);
  };

  return (
    <Sheet
      open={open}
      title="Filter deadlines"
      onClose={onClose}
      returnFocusTo={returnFocusTo}
      actions={
        <>
          <Button label="Clear" icon={icons.close} onPress={() => apply(defaultAgendaFilters)} />
          <Button kind="primary" label="Show deadlines" icon={icons.check} onPress={() => apply(draft)} />
        </>
      }
    >
      <View style={styles.fields}>
        <SelectField
          ref={field}
          label="Department"
          icon={icons.place}
          value={draft.departmentId ? (departmentName(draft.departmentId) ?? "Not there any more") : ALL}
          onPress={() => setChoosing(true)}
        />
        <PersonPicker
          label="Owner"
          none="Everyone"
          people={people}
          value={draft.ownerId ? [draft.ownerId] : []}
          onChange={([ownerId = ""]) => setDraft({ ...draft, ownerId })}
        />
      </View>
      <OnOff
        label="Include finished tasks"
        detail="Also tasks that are cancelled"
        icon={icons.done}
        value={!draft.openOnly}
        onChange={(finished) => setDraft({ ...draft, openOnly: !finished })}
      />
      {/* Inside the sheet: an iPhone does not open a second window beside an open one */}
      <Sheet open={choosing} title="Department" onClose={() => setChoosing(false)} returnFocusTo={field}>
        <View accessibilityRole="radiogroup">
          <RadioRow label={ALL} selected={!draft.departmentId} onPress={() => chooseDepartment("")} />
          {departments.map((one) => (
            <RadioRow
              key={one.id}
              label={one.name}
              selected={draft.departmentId === one.id}
              onPress={() => chooseDepartment(one.id)}
            />
          ))}
        </View>
      </Sheet>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fields: { paddingHorizontal: space.lg, paddingTop: space.xs, paddingBottom: space.lg, gap: space.lg },
});
