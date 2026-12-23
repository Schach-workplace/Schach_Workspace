import type { LucideIcon } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { color, floatingShadow, font, size } from './theme';

type Item = { label: string; icon: LucideIcon; onPress: () => void };

// The main action of a LIST screen (New task, New chat, New meeting). It floats over the list, bottom right,
// so the list keeps its full height. Give the list contentContainerStyle={{ paddingBottom: FLOATING_SPACE }}
// so its last row is never hidden.
export const FLOATING_SPACE = 80;

export function FloatingButton({ main, second }: { main: Item; second?: Item }) {
  return (
    <View pointerEvents="box-none" style={styles.wrap}>
      {second && <Pill {...second} quiet />}
      <Pill {...main} />
    </View>
  );
}

function Pill({ label, icon: Icon, onPress, quiet }: Item & { quiet?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.pill,
        floatingShadow,
        quiet
          ? { backgroundColor: pressed ? color.soft : color.card, borderColor: color.line }
          : { backgroundColor: pressed ? color.orangePressed : color.orange, borderColor: color.orange },
      ]}
    >
      <Icon size={size.buttonIcon} color={color.ink} strokeWidth={2} />
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', right: 14, bottom: 14, flexDirection: 'row', gap: 10 },
  pill: {
    minHeight: size.floating,
    paddingHorizontal: 18,
    borderRadius: 28,
    borderWidth: 1.5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  label: { fontFamily: font.bold, fontSize: 16, lineHeight: 20, color: color.ink },
});
