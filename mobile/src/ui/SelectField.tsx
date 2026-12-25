import type { Ref } from "react";
import { Pressable, StyleSheet, Text, type HostInstance } from "react-native";
import { FieldFrame, fieldEdge, spokenField } from "./Field";
import { icons, type AppIcon } from "./icons";
import { border, color, keepsSize, radius,size, space, stroke, text } from "./theme";

export type SelectFieldProps = {
  label: string;
  required?: boolean;
  value?: string; // the words of the chosen thing: "Rohan Mehta (you)"
  placeholder?: string; // while nothing is chosen
  icon?: AppIcon;
  help?: string;
  error?: string;
  loose?: boolean; // 8 instead of 6 under the label, as on New task
  onPress: () => void;
  ref?: Ref<HostInstance>;
};

// Looks like a field and opens a sheet with the choices.
export function SelectField({
  label,
  required,
  value,
  placeholder = "Choose",
  icon: Icon,
  help,
  error,
  loose,
  onPress,
  ref,
}: SelectFieldProps) {
  const Down = icons.expand;
  return (
    <FieldFrame label={label} required={required} help={help} error={error} loose={loose}>
      <Pressable
        ref={ref}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={spokenField(label, required && "required", value || "nothing chosen", error)}
        accessibilityHint={spokenField("Opens the choices", help)}
        style={({ pressed }) => [styles.box, { borderColor: fieldEdge(error) }, pressed && styles.pressed]}
      >
        {Icon ? <Icon size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} style={keepsSize} /> : null}
        <Text style={value ? styles.value : styles.empty}>{value || placeholder}</Text>
        <Down size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} style={keepsSize} />
      </Pressable>
    </FieldFrame>
  );
}

const styles = StyleSheet.create({
  box: {
    minHeight: size.field,
    paddingVertical: space.xs,
    paddingLeft: space.wide,
    paddingRight: space.md,
    borderRadius: radius.field,
    borderWidth: border.control,
    backgroundColor: color.card,
    flexDirection: "row",
    alignItems: "center",
    gap: space.near,
  },
  pressed: { backgroundColor: color.soft },
  value: { ...text.value, color: color.ink, flex: 1, minWidth: 0 },
  empty: { ...text.body, color: color.sub, flex: 1, minWidth: 0 },
});
