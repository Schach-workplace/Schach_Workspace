import { ArrowLeft, type LucideIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, text } from './theme';

type Action = { icon: LucideIcon; label: string; onPress: () => void };
type Props = {
  title: string;
  subtitle?: string; // code, place, "Online", "Last seen today at 4:02 pm"
  large?: boolean; // Tasks, Chat and Inbox: the main tabs use the 26 title
  onBack?: () => void; // every screen except Home and Sign in
  backLabel?: string; // "Back to Tasks", or "Go back without saving" on a form
  before?: ReactNode; // picture of the person in a chat
  actions?: Action[]; // at most three, icon only, each with a spoken label
};

// One straight charcoal bar: back arrow (icon only), picture, name, icons. The same on every screen.
// The owner chose one size for all screens: back area 48 wide with a 26 icon, row 52 high,
// and nothing between the status bar and the row.
export function TopBar({ title, subtitle, large, onBack, backLabel = 'Back', before, actions = [] }: Props) {
  const inset = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingTop: inset.top, paddingLeft: onBack ? 2 : 16 }]}>
      {onBack && <IconButton icon={ArrowLeft} label={backLabel} onPress={onBack} back />}
      {before}
      <View style={styles.names}>
        <Text accessibilityRole="header" numberOfLines={2} style={[large ? text.tabTitle : text.screenTitle, { color: color.onBar }]}>
          {title}
        </Text>
        {subtitle ? (
          <Text numberOfLines={1} style={[text.meta, { color: color.onBarSub }]}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {actions.map((a) => (
        <IconButton key={a.label} {...a} />
      ))}
    </View>
  );
}

export function IconButton({ icon: Icon, label, onPress, tint = color.onBar, back = false }: Action & { tint?: string; back?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.icon, back && styles.back, pressed && { opacity: 0.6 }]}
    >
      <Icon size={back ? 26 : 25} color={tint} strokeWidth={2} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: color.bar, paddingRight: 4, paddingBottom: 6, flexDirection: 'row', alignItems: 'center' },
  names: { flex: 1, minWidth: 0, minHeight: 52, justifyContent: 'center', paddingHorizontal: 4 },
  icon: { width: 46, height: 52, alignItems: 'center', justifyContent: 'center' },
  back: { width: 48 },
});
