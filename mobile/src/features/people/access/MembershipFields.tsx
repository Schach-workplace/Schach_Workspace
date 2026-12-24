// No drawing: follows NewTask
// M11-T11.2: role, department, manager, job title and hours of a person. For Change access and for a decision of an
// access review.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { MembershipDefaults, PeopleDepartment, PeoplePerson } from "../../../people";
import { capacityValid, type CapacityDraft } from "../../../peopleCapacity";
import { Field, FieldFrame } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { PersonPicker } from "../../../ui/PersonPicker";
import { SelectField } from "../../../ui/SelectField";
import { color, space, text } from "../../../ui/theme";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";
import { roleWords } from "./accessWords";

export type MembershipFieldsProps = {
  person: string; // the id: nobody reports to himself
  value: MembershipDefaults & CapacityDraft;
  onChange: (change: Partial<MembershipDefaults & CapacityDraft>) => void;
  roles: readonly string[]; // only the ones that may be given
  people: readonly PeoplePerson[];
  departments: readonly PeopleDepartment[];
  editable?: boolean;
};

export const HOURS_ERROR = "Write the hours of a week, from 0 to 168.";
const TITLE_MOST = 160;

export function MembershipFields({
  person,
  value,
  onChange,
  roles,
  people,
  departments,
  editable = true,
}: MembershipFieldsProps) {
  const [open, setOpen] = useState<"role" | "department" | null>(null);
  const department = departments.find(({ id }) => id === value.departmentId)?.name;
  const show = (what: "role" | "department") => {
    if (editable) setOpen(what);
  };
  return (
    <View style={styles.fields}>
      {roles.length > 1 ? (
        <SelectField
          label="Role"
          required
          icon={icons.security}
          value={roleWords(value.role)}
          onPress={() => show("role")}
        />
      ) : (
        <FieldFrame label="Role" help="You cannot give this person another role.">
          <Text style={styles.fixed}>{roleWords(value.role)}</Text>
        </FieldFrame>
      )}
      <SelectField
        label="Department"
        icon={icons.place}
        value={value.departmentId ? (department ?? "Not shown") : "No department"}
        onPress={() => show("department")}
      />
      <PersonPicker
        label="Reports to"
        none="Nobody"
        people={people
          .filter(({ id, active }) => active && id !== person)
          .map(({ id, name, employeeId, email }) => ({ id, name, detail: employeeId || email }))}
        value={value.managerId ? [value.managerId] : []}
        onChange={([managerId = ""]) => editable && onChange({ managerId })}
      />
      <Field
        label="Job title"
        maxLength={TITLE_MOST}
        value={value.title}
        onChangeText={(title) => onChange({ title })}
        editable={editable}
        testID="access-title"
      />
      <Field
        label="Hours a week"
        keyboardType="decimal-pad"
        value={value.capacityInput ?? String(value.capacityHours)}
        onChangeText={(capacityInput) =>
          onChange({
            capacityInput,
            ...(capacityValid({ capacityInput }) ? { capacityHours: Number(capacityInput) } : {}),
          })
        }
        editable={editable}
        error={capacityValid(value) ? undefined : HOURS_ERROR}
        testID="access-hours"
      />

      <TaskChoiceSheet
        open={open === "role"}
        title="Role"
        choices={roles.map((role) => ({ id: role, label: roleWords(role) }))}
        value={[value.role]}
        onChange={([role]) => onChange({ role })}
        onClose={() => setOpen(null)}
      />
      <TaskChoiceSheet
        open={open === "department"}
        title="Department"
        search="Find a department"
        none="No department"
        choices={departments.map(({ id, name }) => ({ id, label: name }))}
        value={value.departmentId ? [value.departmentId] : []}
        onChange={([departmentId = ""]) => onChange({ departmentId })}
        onClose={() => setOpen(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fields: { gap: space.xl },
  fixed: { ...text.value, color: color.ink },
});
