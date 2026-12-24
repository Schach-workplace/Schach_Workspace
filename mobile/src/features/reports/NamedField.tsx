import { useRef, useState } from "react";
import { View, type HostInstance } from "react-native";
import type { AppIcon } from "../../ui/icons";
import { RadioRow } from "../../ui/RadioRow";
import { SelectField } from "../../ui/SelectField";
import { Sheet } from "../../ui/Sheet";

type Named = { id: string; name: string; detail?: string };

export type NamedFieldProps = {
  label: string;
  all?: string; // the first row that chooses nothing: "All projects". Without it one must be chosen
  icon: AppIcon;
  rows: readonly Named[];
  value: string;
  onChange: (id: string) => void;
  help?: string;
  error?: string;
};

// A field that opens a sheet with one list to choose from: a department, a project, a copy.
export function NamedField({ label, all, icon, rows, value, onChange, help, error }: NamedFieldProps) {
  const [open, setOpen] = useState(false);
  const field = useRef<HostInstance>(null);
  const choices: readonly Named[] = all ? [{ id: "", name: all }, ...rows] : rows;
  return (
    <>
      <SelectField
        ref={field}
        label={label}
        required={!all}
        icon={icon}
        help={help}
        error={error}
        value={choices.find(({ id }) => id === value)?.name ?? (value ? "Not in the list any more" : undefined)}
        onPress={() => setOpen(true)}
      />
      <Sheet open={open} title={label} onClose={() => setOpen(false)} returnFocusTo={field}>
        <View accessibilityRole="radiogroup" accessibilityLabel={label}>
          {choices.map(({ id, name, detail }) => (
            <RadioRow
              key={id}
              label={name}
              detail={detail}
              selected={id === value}
              onPress={() => {
                onChange(id);
                setOpen(false);
              }}
            />
          ))}
        </View>
      </Sheet>
    </>
  );
}
