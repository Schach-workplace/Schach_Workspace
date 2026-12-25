import { useImperativeHandle, useRef, type Ref } from "react";
import { Pressable, StyleSheet, TextInput, View, type TextInputInstance } from "react-native";
import { icons } from "./icons";
import { border, color, keepsSize, radius,size, space, stroke, text } from "./theme";

export type SearchFieldProps = {
  label: string; // spoken name, and the words in the empty field: "Find a person"
  value: string;
  onChange: (value: string) => void;
  onClear?: () => void; // only when clearing does more than emptying the field
  placeholder?: string; // when the empty field says something else than the label
  onBar?: boolean; // in the charcoal top bar of Search: 50 high, no edge
  autoFocus?: boolean;
  onSubmit?: () => void; // the search key of the keyboard
  ref?: Ref<TextInputInstance>;
};

// Search text with a cross to clear it.
export function SearchField({
  label,
  value,
  onChange,
  onClear,
  placeholder = label,
  onBar = false,
  autoFocus,
  onSubmit,
  ref,
}: SearchFieldProps) {
  const input = useRef<TextInputInstance>(null);
  useImperativeHandle(ref, () => input.current as TextInputInstance, []);
  const Search = icons.search;
  const Clear = icons.close;
  return (
    <View style={[styles.box, onBar && styles.onBar]}>
      <Search size={size.fieldIcon} color={onBar ? color.ink : color.sub} strokeWidth={stroke.icon} style={keepsSize} />
      <TextInput
        ref={input}
        value={value}
        onChangeText={onChange}
        onSubmitEditing={onSubmit}
        placeholder={placeholder}
        placeholderTextColor={color.sub}
        accessibilityLabel={label}
        inputMode="search"
        returnKeyType="search"
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={autoFocus}
        style={styles.input}
      />
      {value ? (
        <Pressable
          onPress={() => {
            if (onClear) onClear();
            else onChange("");
            input.current?.focus();
          }}
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          style={({ pressed }) => [styles.clear, pressed && styles.pressed]}
        >
          <Clear size={size.buttonIcon} color={color.ink} strokeWidth={stroke.icon} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    minHeight: size.button, // 46 in the design
    paddingLeft: space.lg,
    paddingRight: space.xxs,
    borderRadius: radius.floating, // round ends, also at 50 high
    borderWidth: border.button,
    borderColor: color.control,
    backgroundColor: color.card,
    flexDirection: "row",
    alignItems: "center",
    gap: space.near,
  },
  onBar: { minHeight: size.searchPage, borderColor: color.card },
  input: {
    ...text.body,
    color: color.ink,
    flex: 1,
    minWidth: 0,
    minHeight: size.touch,
    paddingVertical: space.xs,
    paddingHorizontal: 0,
  },
  clear: {
    minWidth: size.touch,
    minHeight: size.touch,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { backgroundColor: color.soft },
});
