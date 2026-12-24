// The small parts that only the task form has: folded groups with rows, the grey template row, and the bare box
// for text in a sheet. They are raw on purpose (exception in eslint.config.js): no shared part has this look.
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, TextInput, View, type KeyboardTypeOptions } from "react-native";
import { usePressOnce } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { FieldFrame, fieldEdge, spokenField } from "../../ui/Field";
import { icons, type AppIcon } from "../../ui/icons";
import { border, color, radius, size, space, stroke, text, tone } from "../../ui/theme";
import { useTextSize } from "../../ui/useMotion";

export type FormGroupProps = {
  icon: AppIcon;
  title: string;
  line: string; // what is set inside
  open: boolean;
  onToggle: () => void;
  children: ReactNode; // <FormRow>
  testID?: string;
};

export function FormGroup({ icon: Icon, title, line, open, onToggle, children, testID }: FormGroupProps) {
  const { large } = useTextSize();
  const Arrow = open ? icons.collapse : icons.expand;
  return (
    <Card flush>
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${line}`}
        aria-expanded={open}
        testID={testID}
        style={({ pressed }) => [styles.head, pressed && styles.pressed]}
      >
        <Icon size={size.topBarIcon} color={color.ink} strokeWidth={stroke.icon} />
        <View style={styles.words}>
          <Text style={styles.title}>{title}</Text>
          {/* One line in the design. The rows inside have the full words */}
          <Text numberOfLines={large ? undefined : 1} style={styles.quiet}>
            {line}
          </Text>
        </View>
        <Arrow size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} />
      </Pressable>
      {open ? children : null}
    </Card>
  );
}

export type FormRowProps = {
  icon: AppIcon;
  label: string; // "Reviewer"
  value: string; // "" while nothing is set
  empty: string; // "No reviewer"
  error?: string;
  note?: string; // a sentence under the row
  onPress: () => void;
  testID?: string;
};

export function FormRow({ icon: Icon, label, value, empty, error, note, onPress, testID }: FormRowProps) {
  const press = usePressOnce(onPress);
  return (
    <View style={styles.rowBox}>
      <Pressable
        onPress={press}
        accessibilityRole="button"
        accessibilityLabel={spokenField(label, value || empty, error)}
        testID={testID}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      >
        <Icon size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} />
        <View style={styles.words}>
          <Text style={styles.quiet}>{label}</Text>
          <Text style={value ? styles.title : styles.empty}>{value || empty}</Text>
        </View>
        <icons.open size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} />
      </Pressable>
      {note ? <Text style={styles.note}>{note}</Text> : null}
      <ErrorLine error={error} inside />
    </View>
  );
}

/** A row that this person cannot change: plain text, a lock, and the sentence that says who can. */
export function LockedRow({ label, value, reason, note, testID }: {
  label: string;
  value: string;
  reason: string;
  note?: string;
  testID?: string;
}) {
  return (
    <View style={styles.rowBox}>
      <View accessible accessibilityLabel={spokenField(label, value, reason)} testID={testID} style={styles.row}>
        <icons.lock size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} />
        <View style={styles.words}>
          <Text style={styles.quiet}>{label}</Text>
          <Text style={styles.empty}>{value}</Text>
          <Text style={styles.quiet}>{reason}</Text>
        </View>
      </View>
      {note ? <Text style={styles.note}>{note}</Text> : null}
    </View>
  );
}

/** The same for a field that stands alone, with its label above. */
export function LockedField({ label, value, reason, testID }: {
  label: string;
  value: string;
  reason: string;
  testID?: string;
}) {
  return (
    <FieldFrame label={label} help={reason}>
      <View accessible accessibilityLabel={spokenField(label, value, reason)} testID={testID} style={styles.locked}>
        <icons.lock size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} />
        <Text style={styles.lockedWords}>{value}</Text>
      </View>
    </FieldFrame>
  );
}

/** The red line under a row or a box. It stays mounted, so that a screen reader hears new words in it. */
export function ErrorLine({ error, inside = false }: { error?: string; inside?: boolean }) {
  return (
    <View accessibilityLiveRegion="polite" collapsable={false}>
      {error ? (
        <View accessibilityRole="alert" style={[styles.error, inside && styles.errorInside]}>
          <icons.missing size={size.buttonIcon} color={tone.red[0]} strokeWidth={stroke.icon} />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}
    </View>
  );
}

export function TemplateRow({ name, onPress }: { name?: string; onPress: () => void }) {
  const press = usePressOnce(onPress);
  const title = name || "Start from a template";
  const second = name ? "Template used. Tap to change" : "Fills most of the form for you";
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${second}`}
      testID="task-template"
      style={({ pressed }) => [styles.template, pressed && styles.templatePressed]}
    >
      <icons.template size={size.topBarIcon} color={color.ink} strokeWidth={stroke.icon} />
      <View style={styles.words}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.quiet}>{second}</Text>
      </View>
      <icons.open size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} />
    </Pressable>
  );
}

export type SheetTextProps = {
  label: string; // spoken, because the title of the sheet stands above
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void; // the key of the keyboard: the next one can be written at once
  tall?: boolean; // a long text
  error?: string;
  keyboardType?: KeyboardTypeOptions;
  testID?: string;
};

/** The box for text in a sheet. */
export function SheetText({
  label, placeholder = label, value, onChange, onSubmit, tall = false, error, keyboardType, testID,
}: SheetTextProps) {
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      value={value}
      onChangeText={onChange}
      onSubmitEditing={onSubmit}
      submitBehavior={onSubmit ? "submit" : undefined}
      returnKeyType={onSubmit ? "next" : undefined}
      multiline={tall}
      keyboardType={keyboardType}
      placeholder={placeholder}
      placeholderTextColor={color.sub}
      accessibilityLabel={spokenField(label, error)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      testID={testID}
      style={[styles.input, tall && styles.tall, { borderColor: fieldEdge(error, focused) }]}
    />
  );
}

/** A box with a dark plus beside it: "Add a check", "Add a new tag". */
export function AddLine({ label, value, onChange, onAdd, error, testID }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onAdd: () => void;
  error?: string;
  testID?: string;
}) {
  return (
    <View style={styles.addBox}>
      <View style={styles.addLine}>
        <View style={styles.words}>
          <SheetText label={label} value={value} onChange={onChange} onSubmit={onAdd} error={error} testID={testID} />
        </View>
        <Pressable
          onPress={onAdd}
          accessibilityRole="button"
          accessibilityLabel="Add"
          testID={testID && `${testID}-button`}
          style={({ pressed }) => [styles.add, pressed && styles.addPressed]}
        >
          <icons.add size={size.icon} color={color.white} strokeWidth={stroke.icon} />
        </Pressable>
      </View>
      <ErrorLine error={error} />
    </View>
  );
}

/** One check of the list, with a cross to take it out, and with onRename a pencil to write it anew. */
export function CheckLine({ words, onRemove, onRename }: {
  words: string;
  onRemove: () => void;
  onRename?: (words: string) => void;
}) {
  const [writing, setWriting] = useState(false);
  const Pencil = writing ? icons.check : icons.edit;
  return (
    <View style={styles.check}>
      <icons.checkEmpty size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} />
      {writing && onRename ? (
        <View style={[styles.words, styles.renamed]}>
          <SheetText label="Text of this check" value={words} onChange={onRename} testID="task-check-words" />
        </View>
      ) : (
        <Text style={styles.checkWords}>{words}</Text>
      )}
      {onRename ? (
        <Pressable
          onPress={() => setWriting(!writing)}
          accessibilityRole="button"
          accessibilityLabel={writing ? "Finish writing" : `Rename ${words}`}
          style={({ pressed }) => [styles.remove, pressed && styles.pressed]}
        >
          <Pencil size={size.fieldIcon} color={color.ink} strokeWidth={stroke.icon} />
        </Pressable>
      ) : null}
      <Pressable
        onPress={onRemove}
        accessibilityRole="button"
        accessibilityLabel={`Remove ${words}`}
        style={({ pressed }) => [styles.remove, pressed && styles.pressed]}
      >
        <icons.close size={size.fieldIcon} color={color.ink} strokeWidth={stroke.icon} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  words: { flex: 1, minWidth: 0 },
  title: { ...text.rowTitle, color: color.ink },
  quiet: { ...text.meta, color: color.sub },
  empty: { ...text.body, color: color.ink },
  pressed: { backgroundColor: color.soft },
  head: {
    minHeight: size.personRow, // 68
    paddingVertical: space.sm,
    paddingLeft: space.wide,
    paddingRight: space.md,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  rowBox: { borderTopWidth: border.line, borderTopColor: color.line },
  row: {
    minHeight: size.menuRow + space.xxs, // 62 in the design
    paddingVertical: space.sm,
    paddingLeft: space.wide,
    paddingRight: space.md,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  note: { ...text.meta, color: color.sub, paddingHorizontal: space.wide, paddingBottom: space.near },
  locked: {
    minHeight: size.field,
    paddingHorizontal: space.wide,
    paddingVertical: space.sm,
    borderRadius: radius.field,
    backgroundColor: color.soft,
    flexDirection: "row",
    alignItems: "center",
    gap: space.near,
  },
  lockedWords: { ...text.value, color: color.ink, flex: 1, minWidth: 0 },
  renamed: { paddingVertical: space.snug },
  error: { flexDirection: "row", alignItems: "center", gap: space.snug, marginTop: space.snug },
  errorInside: { marginTop: 0, paddingHorizontal: space.wide, paddingBottom: space.near },
  errorText: { ...text.label, color: tone.red[0], flexShrink: 1 },
  template: {
    minHeight: size.menuRow,
    paddingVertical: space.snug,
    paddingLeft: space.wide,
    paddingRight: space.md,
    borderRadius: radius.tile,
    backgroundColor: color.soft,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  templatePressed: { backgroundColor: color.line },
  input: {
    ...text.body,
    color: color.ink,
    minHeight: size.floating, // 52
    paddingHorizontal: space.wide,
    paddingVertical: space.xs,
    borderWidth: border.control,
    borderRadius: radius.field,
    backgroundColor: color.card,
  },
  tall: { minHeight: 6 * text.longText.lineHeight + 2 * space.wide, paddingVertical: space.md, textAlignVertical: "top" }, // six lines
  addBox: {
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderTopWidth: border.line,
    borderTopColor: color.line,
  },
  addLine: { flexDirection: "row", alignItems: "center", gap: space.sm },
  add: {
    minWidth: size.floating,
    minHeight: size.floating,
    borderRadius: radius.field,
    backgroundColor: color.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  addPressed: { backgroundColor: color.barRaised },
  check: {
    minHeight: size.tickRow, // 56
    paddingLeft: space.lg,
    paddingRight: space.snug,
    borderTopWidth: border.line,
    borderTopColor: color.line,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  checkWords: { ...text.value, color: color.ink, flex: 1, minWidth: 0, paddingVertical: space.snug },
  remove: {
    minWidth: size.topBarBack, // 48
    minHeight: size.topBarBack,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
});
