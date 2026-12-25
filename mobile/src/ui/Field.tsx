import { useEffect, useState, type ReactNode, type Ref } from "react";
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from "react-native";
import { icons, type AppIcon } from "./icons";
import { border, color, keepsSize, radius,size, space, stroke, text, tone } from "./theme";

export type FieldFrameProps = {
  label: string;
  required?: boolean;
  help?: string;
  error?: string; // a sentence that says what to do: "Give the task a title."
  onDark?: boolean; // the field stands on charcoal, as on Sign in
  loose?: boolean; // 8 instead of 6 under the label: when chips follow instead of a box, and on New task
  children: ReactNode;
};

// Label above, help or error below. Shared by every field, so that they all look and speak the same.
export function FieldFrame({ label, required, help, error, onDark, loose, children }: FieldFrameProps) {
  // Android reads the live region by itself
  useEffect(() => {
    if (error && Platform.OS === "ios") AccessibilityInfo.announceForAccessibilityWithOptions(error, { queue: true });
  }, [error]);
  const Mark = icons.missing;
  const alarm = onDark ? color.onBar : tone.red[0]; // red on charcoal cannot be read
  return (
    <View>
      <Text style={[styles.label, onDark && styles.labelOnDark, { marginBottom: loose ? space.sm : space.snug }]}>
        {label}
        {required ? <Text style={[styles.required, onDark && styles.quietOnDark]}> (required)</Text> : null}
      </Text>
      {children}
      {/* It stays mounted while it is empty: a live region must be there before its words come */}
      <View accessibilityLiveRegion="polite" collapsable={false}>
        {error ? (
          <View accessibilityRole="alert" style={styles.error}>
            <Mark size={size.buttonIcon} color={alarm} strokeWidth={stroke.icon} style={keepsSize} />
            <Text style={[styles.errorText, { color: alarm }]}>{error}</Text>
          </View>
        ) : null}
      </View>
      {help && !error ? <Text style={[styles.help, onDark && styles.quietOnDark]}>{help}</Text> : null}
    </View>
  );
}

// What a screen reader says for a field: "Task title, required, Give the task a title."
export const spokenField = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(", ");

// Edge of the box of a field
export const fieldEdge = (error?: string, focused = false) =>
  error ? tone.red[0] : focused ? color.ink : color.control;

export type FieldProps = Omit<TextInputProps, "style" | "placeholderTextColor"> &
  Omit<FieldFrameProps, "children"> & {
    icon?: AppIcon;
    tight?: boolean; // corners of 10, as on Sign in, Forgot, Join and Log time
    ref?: Ref<TextInputInstance>; // to move to the first field with an error: ref.current?.focus()
  };

// The label stays above the box. It never moves into it or disappears.
// Give autoComplete ("username", "email", "current-password", "new-password", "one-time-code"),
// then the phone fills the field by itself. A field with secureTextEntry gets Show and Hide.
export function Field({
  label,
  required,
  help,
  error,
  onDark,
  loose,
  icon: Icon,
  tight,
  ref,
  multiline = false,
  secureTextEntry = false,
  onFocus,
  onBlur,
  ...input
}: FieldProps) {
  const [focused, setFocused] = useState(false);
  const [shown, setShown] = useState(false);
  const Eye = shown ? icons.hidden : icons.review;
  return (
    <FieldFrame label={label} required={required} help={help} error={error} onDark={onDark} loose={loose}>
      <View
        style={[
          styles.box,
          multiline && styles.tall,
          tight && styles.tight,
          { borderColor: onDark && !error ? color.white : fieldEdge(error, focused) },
        ]}
      >
        {Icon ? <Icon size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} style={keepsSize} /> : null}
        <TextInput
          accessibilityHint={help}
          {...(secureTextEntry ? PASSWORD : null)}
          {...input}
          ref={ref}
          multiline={multiline}
          secureTextEntry={secureTextEntry && !shown}
          accessibilityLabel={spokenField(input.accessibilityLabel ?? label, required && "required", error)}
          placeholderTextColor={color.sub}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={[styles.input, multiline && styles.inputTall]}
        />
        {secureTextEntry ? (
          <Pressable
            onPress={() => setShown(!shown)}
            accessibilityRole="button"
            accessibilityLabel={shown ? "Hide password" : "Show password"}
            style={({ pressed }) => [styles.show, pressed && styles.pressed]}
          >
            <Eye size={size.fieldIcon} color={color.ink} strokeWidth={stroke.icon} style={keepsSize} />
            <Text style={styles.showText}>{shown ? "Hide" : "Show"}</Text>
          </Pressable>
        ) : null}
      </View>
    </FieldFrame>
  );
}

// Also right while the password is shown: the phone must not correct it or learn it
const PASSWORD: TextInputProps = {
  autoComplete: "current-password",
  autoCapitalize: "none",
  autoCorrect: false,
  spellCheck: false,
};

const styles = StyleSheet.create({
  label: { ...text.label, color: color.ink },
  labelOnDark: { color: color.onBar },
  required: { fontFamily: text.body.fontFamily, color: color.sub },
  quietOnDark: { color: color.onBarSub },
  help: { ...text.meta, color: color.sub, marginTop: space.snug },
  error: { flexDirection: "row", alignItems: "center", gap: space.snug, marginTop: space.snug },
  errorText: { ...text.label, flexShrink: 1 },
  box: {
    minHeight: size.field,
    borderWidth: border.control,
    borderRadius: radius.field,
    backgroundColor: color.card,
    paddingHorizontal: space.wide,
    flexDirection: "row",
    alignItems: "center",
    gap: space.near,
  },
  tall: { minHeight: size.row + space.xl, alignItems: "flex-start", paddingVertical: space.md }, // 92
  tight: { borderRadius: radius.fieldTight },
  input: {
    ...text.body,
    color: color.ink,
    flex: 1,
    minWidth: 0,
    minHeight: size.field - 2 * border.control, // a tap anywhere in the box starts typing
    paddingVertical: space.xs,
    paddingHorizontal: 0,
  },
  inputTall: { minHeight: size.row + space.xl - 2 * (space.md + border.control), paddingVertical: 0, textAlignVertical: "top" },
  show: {
    minHeight: size.topBarBack, // 48
    minWidth: size.touch,
    marginRight: -space.snug,
    paddingHorizontal: space.snug,
    borderRadius: radius.tick,
    flexDirection: "row",
    alignItems: "center",
    gap: space.snug,
  },
  pressed: { backgroundColor: color.soft },
  showText: { ...text.label, color: color.ink },
});
