import { Pressable, StyleSheet, Text, View } from 'react-native';
import { color, font, size } from './theme';

type Props<T extends string> = {
  label: string; // spoken name of the group, e.g. "Priority"
  options: readonly { value: T; label: string }[]; // 2 to 4 short words. More than 4: open a sheet instead
  value: T;
  onChange: (value: T) => void;
};

// One soft track, the chosen part is filled. For filters (All, Unread) and small choices (Priority).
export function ChoiceSwitch<T extends string>({ label, options, value, onChange }: Props<T>) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.track}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={o.label}
            style={[styles.part, on && { backgroundColor: color.ink }]}
          >
            <Text style={[styles.label, { color: on ? color.white : color.ink }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', flexWrap: 'wrap', borderRadius: 22, backgroundColor: color.track },
  part: {
    flexGrow: 1,
    minHeight: size.switch,
    paddingHorizontal: 10,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { fontFamily: font.bold, fontSize: 16, lineHeight: 20 },
});
