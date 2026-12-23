import { CircleAlert, type LucideIcon } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { color, radius, size, text, tone } from './theme';

type Props = Omit<TextInputProps, 'style'> & {
  label: string;
  required?: boolean;
  help?: string;
  error?: string; // a sentence that says what to do: "Give the task a title."
  icon?: LucideIcon;
};

// The label stays above the box. It never moves into it or disappears.
export function Field({ label, required, help, error, icon: Icon, multiline, ...input }: Props) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={[text.label, { color: color.ink }]}>
        {label}
        {required ? <Text style={{ fontFamily: text.body.fontFamily, color: color.sub }}> (required)</Text> : null}
      </Text>
      <View style={[styles.box, multiline && styles.tall, { borderColor: error ? tone.red[0] : focus ? color.ink : color.control }]}>
        {Icon && <Icon size={22} color={color.sub} />}
        <TextInput
          {...input}
          multiline={multiline}
          accessibilityLabel={[label, required && 'required', error].filter(Boolean).join(', ')}
          placeholderTextColor={color.sub}
          onFocus={(e) => (setFocus(true), input.onFocus?.(e))}
          onBlur={(e) => (setFocus(false), input.onBlur?.(e))}
          style={[text.body, styles.input, multiline && { textAlignVertical: 'top' }]}
        />
      </View>
      {error ? (
        <View accessibilityRole="alert" style={styles.error}>
          <CircleAlert size={20} color={tone.red[0]} />
          <Text style={[text.label, { color: tone.red[0], flexShrink: 1 }]}>{error}</Text>
        </View>
      ) : help ? (
        <Text style={[text.meta, { color: color.sub }]}>{help}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { minHeight: size.field, borderWidth: 2, borderRadius: radius.field, backgroundColor: color.card, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
  tall: { minHeight: 92, alignItems: 'flex-start', paddingVertical: 12 },
  input: { flex: 1, minWidth: 0, color: color.ink, paddingVertical: 0 },
  error: { flexDirection: 'row', gap: 7, alignItems: 'center' },
});
