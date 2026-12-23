import { Check } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { color, text } from './theme';

// A tick with its sentence. The whole row can be pressed. For checklists and "I reviewed this".
export function Tick({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <Pressable onPress={() => onChange(!on)} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={label} style={styles.row}>
      <View style={[styles.box, on && { backgroundColor: color.ink, borderColor: color.ink }]}>{on && <Check size={22} color={color.white} strokeWidth={3.5} />}</View>
      <Text style={[text.body, { color: color.ink, flex: 1 }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 56, paddingHorizontal: 16, paddingVertical: 6, backgroundColor: color.card, borderBottomWidth: 1, borderBottomColor: color.line, flexDirection: 'row', alignItems: 'center', gap: 14 },
  box: { width: 30, height: 30, borderRadius: 8, borderWidth: 2, borderColor: color.control, alignItems: 'center', justifyContent: 'center' },
});
