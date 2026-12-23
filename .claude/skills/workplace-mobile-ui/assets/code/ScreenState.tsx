import type { LucideIcon } from 'lucide-react-native';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Button } from './Button';
import { color, font, text } from './theme';

type Props = {
  icon: LucideIcon;
  title: string; // "No leave requests yet", "KPIs need internet"
  detail: string; // one sentence that says what to do
  action?: { label: string; icon?: LucideIcon; onPress: () => void };
};

// Empty, error and no internet for a whole screen. Icon, heading, one sentence, one button.
export function ScreenState({ icon: Icon, title, detail, action }: Props) {
  return (
    <View style={styles.wrap}>
      <View style={styles.circle}>
        <Icon size={44} color={color.ink} strokeWidth={2} />
      </View>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      <Text style={[text.body, styles.detail]}>{detail}</Text>
      {action && <Button kind="dark" label={action.label} icon={action.icon} onPress={action.onPress} style={{ alignSelf: 'center' }} />}
    </View>
  );
}

// Say what is loading. For lists, grey rows in the shape of the real rows are even better.
export function Loading({ label }: { label: string }) {
  return (
    <View style={styles.wrap} accessibilityLiveRegion="polite">
      <ActivityIndicator size="large" color={color.ink} />
      <Text style={[text.label, { color: color.sub }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 14 },
  circle: { width: 96, height: 96, borderRadius: 48, backgroundColor: color.soft, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: font.heavy, fontSize: 23, lineHeight: 28, color: color.ink, textAlign: 'center' },
  detail: { color: color.sub, textAlign: 'center', maxWidth: 300, marginBottom: 6 },
});
