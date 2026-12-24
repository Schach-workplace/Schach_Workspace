// M11-T12 to T14: role, department, manager, job title and hours of a person. An invitation, a new person and a preset
// ask the same things.
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { workspaceRoleLabels } from "../../../../../shared/workspaceNavigation";
import { capacityValid } from "../../../peopleCapacity";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { PersonPicker, type PickPerson } from "../../../ui/PersonPicker";
import { SelectField } from "../../../ui/SelectField";
import { space } from "../../../ui/theme";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";

export type AccessValue = {
  role: string;
  departmentId: string;
  managerId?: string;
  title: string;
  capacityHours?: number;
  capacityInput?: string; // the hours as they are typed
};
export type AccessFieldsProps = {
  value: AccessValue;
  onChange: (patch: Partial<AccessValue>) => void;
  roles: readonly string[]; // that this person may give
  departments: readonly { id: string; name: string }[];
  managers?: readonly PickPerson[]; // without it nobody asks for a manager
  editable?: boolean;
};

export const hoursText = "Write the hours of a week, from 0 to 168.";
export const roleName = (role: string) => workspaceRoleLabels[role] ?? role;

export function AccessFields({
  value,
  onChange,
  roles,
  departments,
  managers,
  editable = true,
}: AccessFieldsProps) {
  const [open, setOpen] = useState<"role" | "department" | null>(null);
  const close = () => setOpen(null);
  const department = departments.find(({ id }) => id === value.departmentId)?.name;
  return (
    <View pointerEvents={editable ? "auto" : "none"} style={styles.fields}>
      <SelectField
        label="Role"
        required
        icon={icons.security}
        value={roleName(value.role)}
        help="It decides what the person can see and do."
        onPress={() => setOpen("role")}
      />
      <SelectField
        label="Department"
        icon={icons.place}
        value={value.departmentId ? (department ?? "Not in the list any more") : "No department"}
        onPress={() => setOpen("department")}
      />
      {managers ? (
        <PersonPicker
          label="Reports to"
          none="No manager"
          placeholder="No manager"
          people={managers}
          value={value.managerId ? [value.managerId] : []}
          onChange={([managerId = ""]) => onChange({ managerId })}
        />
      ) : null}
      <Field
        label="Job title"
        value={value.title}
        onChangeText={(title) => onChange({ title })}
        editable={editable}
        testID="access-title"
      />
      <Field
        label="Hours a week"
        required
        keyboardType="decimal-pad"
        value={value.capacityInput ?? String(value.capacityHours ?? "")}
        onChangeText={(capacityInput) =>
          onChange({ capacityInput, ...(capacityValid({ capacityInput }) ? { capacityHours: Number(capacityInput) } : {}) })
        }
        editable={editable}
        error={capacityValid(value) ? undefined : hoursText}
        testID="access-hours"
      />

      <TaskChoiceSheet
        open={open === "role"}
        title="Role"
        choices={roles.map((id) => ({ id, label: roleName(id) }))}
        value={[value.role]}
        onChange={([role = value.role]) => onChange({ role })}
        onClose={close}
      />
      <TaskChoiceSheet
        open={open === "department"}
        title="Department"
        search="Find a department"
        none="No department"
        choices={departments.map(({ id, name }) => ({ id, label: name }))}
        value={value.departmentId ? [value.departmentId] : []}
        onChange={([departmentId = ""]) => onChange({ departmentId })}
        onClose={close}
      />
    </View>
  );
}

const styles = StyleSheet.create({ fields: { gap: space.fields } });
