import type { LucideIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, text } from './theme';

type Props = {
  children: ReactNode; // one or two <Button>: the quiet one first, the main one last
  note?: string; // what is missing or what happens next: "Deadline is missing", "1 check left"
  noteIcon?: LucideIcon;
  aboveTabs?: boolean; // true when the tab bar is under it
};

// The main action of a FORM or a DETAIL screen: a slim white strip at the bottom.
// The note tells the person why nothing happens yet, so the button never needs to be disabled.
export function ActionStrip({ children, note, noteIcon: Icon, aboveTabs }: Props) {
  const inset = useSafeAreaInsets();
  return (
    <View style={[styles.strip, { paddingBottom: aboveTabs ? 9 : Math.max(inset.bottom, 12) }]}>
      {note ? (
        <View style={styles.note} accessibilityLiveRegion="polite">
          {Icon && <Icon size={19} color={color.sub} />}
          <Text style={styles.noteText}>{note}</Text>
        </View>
      ) : null}
      <View style={styles.actions}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    backgroundColor: color.card,
    borderTopWidth: 1,
    borderTopColor: color.line,
    paddingTop: 9,
    paddingHorizontal: 16,
    flexDirection: 'row',
    flexWrap: 'wrap', // large text moves the buttons under the note
    alignItems: 'center',
    gap: 12,
  },
  note: { flexGrow: 1, flexShrink: 1, flexBasis: 90, flexDirection: 'row', alignItems: 'center', gap: 7 },
  noteText: { ...text.meta, color: color.sub, flexShrink: 1 },
  actions: { marginLeft: 'auto', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 10 },
});
