import { useState, type ReactNode } from "react";
import { StyleSheet } from "react-native";
import { Action, ui } from "./ConnectUI";
import { Box, Pressable, Text, TextInput } from "./GluestackUI";
import { mobileUI } from "./MobileUI";
import { colors, metrics, space } from "./mobileTheme";

export type Option = { id: string; label: string };

export function DropdownOptions({
  label,
  options,
  initial,
  searchable,
  multiple,
  disabled,
  onSelect,
}: {
  label: string;
  options: Option[];
  initial: string[];
  searchable: boolean;
  multiple: boolean;
  disabled: boolean;
  onSelect: (ids: string[]) => void;
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(initial);
  const pageSize = 8;
  const matches = options.filter(({ label: optionLabel }) =>
    optionLabel.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const start = Math.min(page, Math.max(0, Math.ceil(matches.length / pageSize) - 1)) * pageSize;
  return (
    <Box testID={`task-dropdown-${label.toLowerCase().replaceAll(" ", "-")}`} style={styles.dropdown}>
      {searchable && (
        <TextInput
          accessibilityLabel={`Search ${label.toLowerCase()}`}
          placeholder="Search"
          placeholderTextColor={colors.secondary}
          value={search}
          editable={!disabled}
          onChangeText={(value) => {
            setSearch(value);
            setPage(0);
          }}
          style={ui.input}
        />
      )}
      {!matches.length && <Text style={mobileUI.secondary}>No matching options.</Text>}
      {matches.slice(start, start + pageSize).map((option) => {
        const checked = selected.includes(option.id);
        return (
          <Pressable
            key={option.id}
            accessibilityRole={multiple ? "checkbox" : "button"}
            accessibilityLabel={option.label}
            accessibilityState={multiple ? { checked } : { selected: checked }}
            disabled={disabled || (!!multiple && !checked && selected.length >= 100)}
            onPress={() => {
              if (!multiple) onSelect([option.id]);
              else
                setSelected((ids) =>
                  ids.includes(option.id) ? ids.filter((id) => id !== option.id) : [...ids, option.id],
                );
            }}
            style={({ pressed }) => [
              styles.option,
              checked && styles.selectedOption,
              pressed && mobileUI.pressed,
            ]}
          >
            <Text style={styles.choiceText}>{option.label}</Text>
            {checked && (
              <Text accessible={false} style={styles.label}>
                ✓
              </Text>
            )}
          </Pressable>
        );
      })}
      {page > 0 && <Action title="Previous options" quiet onPress={() => setPage(page - 1)} />}
      {start + pageSize < matches.length && (
        <Action title="More options" quiet onPress={() => setPage(page + 1)} />
      )}
      {multiple && (
        <Action
          title={`Done · ${selected.length} selected`}
          disabled={disabled}
          primary
          onPress={() => onSelect(selected)}
        />
      )}
    </Box>
  );
}

export function Choice({
  label,
  value,
  disabled,
  expanded,
  children,
  onPress,
}: {
  label: string;
  value: string;
  disabled: boolean;
  expanded: boolean;
  children?: ReactNode;
  onPress: () => void;
}) {
  return (
    <Box style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value}`}
        accessibilityState={{ disabled, expanded }}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => [
          styles.choice,
          expanded && styles.expanded,
          pressed && mobileUI.pressed,
          disabled && styles.disabled,
        ]}
      >
        <Text style={styles.choiceText}>{value}</Text>
        <Text accessible={false} style={mobileUI.secondary}>
          ⌄
        </Text>
      </Pressable>
      {children}
    </Box>
  );
}

const styles = StyleSheet.create({
  field: { gap: space.xs },
  label: { ...mobileUI.secondary, color: colors.text, fontWeight: "600" },
  choice: {
    flexDirection: "row",
    gap: space.sm,
    alignItems: "center",
    minHeight: metrics.touch,
    borderWidth: 1,
    borderColor: colors.controlBorder,
    borderRadius: metrics.radius,
    padding: space.md,
  },
  expanded: { borderColor: colors.accent },
  dropdown: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: metrics.radius,
    backgroundColor: colors.surface,
    gap: space.xs,
    padding: space.xs,
  },
  option: {
    minHeight: metrics.touch,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: metrics.radius,
    gap: space.xs,
    padding: space.sm,
  },
  selectedOption: { backgroundColor: colors.accentSoft },
  choiceText: { ...mobileUI.secondary, color: colors.text, flex: 1 },
  disabled: { opacity: 0.65 },
});
