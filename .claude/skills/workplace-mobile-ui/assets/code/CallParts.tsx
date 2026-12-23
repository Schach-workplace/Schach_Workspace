import { PhoneOff, type LucideIcon } from 'lucide-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { color, font, size } from './theme';

type ControlProps = {
  icon: LucideIcon;
  label: string; // the state as a word: "Mic on", "Mic off"
  spokenLabel?: string; // what a tap does: "Turn the microphone on"
  onPress: () => void;
  off?: boolean; // white circle: this is off right now
};

// One round control with its word. Put all of them in ONE row; EndCall is always the last.
export function CallControl({ icon: Icon, label, spokenLabel, onPress, off }: ControlProps) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={spokenLabel ? `${label}. ${spokenLabel}` : label} style={styles.control}>
      <View style={[styles.circle, { backgroundColor: off ? color.white : color.barRaised }]}>
        <Icon size={24} color={off ? color.ink : color.white} />
      </View>
      <Text style={styles.word}>{label}</Text>
    </Pressable>
  );
}

export function EndCall({ onPress, group }: { onPress: () => void; group?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={group ? 'Leave meeting' : 'End call'} style={styles.control}>
      <View style={[styles.circle, { backgroundColor: color.hangUp }]}>
        <PhoneOff size={24} color={color.white} />
      </View>
      <Text style={styles.word}>{group ? 'Leave' : 'End'}</Text>
    </Pressable>
  );
}

export const CallRow = ({ children }: { children: ReactNode }) => <View style={styles.row}>{children}</View>;

export type CallNoticeData = { id: string; icon: LucideIcon; text: string; action?: { label: string; onPress: () => void }; stays?: boolean };

// Floats over the lower part of the video. Give it everything that is true now, newest last: it shows one,
// and each leaves after 5 seconds. The video never gets smaller. Put it inside the same View as the video.
export function CallNotice({ notices }: { notices: CallNoticeData[] }) {
  const [gone, setGone] = useState<string[]>([]);
  const ids = notices.map((n) => n.id).join('|');
  useEffect(() => setGone((g) => g.filter((id) => ids.split('|').includes(id))), [ids]);
  const now = [...notices].reverse().find((n) => !gone.includes(n.id));
  const id = now?.id;
  const stays = now?.stays;
  useEffect(() => {
    if (!id || stays) return;
    const t = setTimeout(() => setGone((g) => [...g, id]), 5000);
    return () => clearTimeout(t);
  }, [id, stays]);
  if (!now) return null;
  const Icon = now.icon;
  return (
    <View accessibilityLiveRegion="polite" style={styles.notice}>
      <Icon size={22} color={color.white} />
      <Text style={styles.noticeText}>{now.text}</Text>
      {now.action && (
        <Pressable onPress={now.action.onPress} accessibilityRole="button" style={styles.noticeAct}>
          <Text style={[styles.noticeText, { flex: 0, textDecorationLine: 'underline' }]}>{now.action.label}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', paddingHorizontal: 6, paddingTop: 14, backgroundColor: color.bar },
  control: { flex: 1, alignItems: 'center', gap: 6 },
  circle: { width: size.callButton, height: size.callButton, borderRadius: size.callButton / 2, alignItems: 'center', justifyContent: 'center' },
  word: { fontFamily: font.bold, fontSize: 14, lineHeight: 17, color: color.white, textAlign: 'center' },
  notice: { position: 'absolute', left: 22, right: 22, bottom: 54, minHeight: 52, borderRadius: 16, paddingLeft: 14, paddingRight: 4, backgroundColor: color.notice, flexDirection: 'row', alignItems: 'center', gap: 10 },
  noticeText: { flex: 1, fontFamily: font.bold, fontSize: 16, lineHeight: 20, color: color.white },
  noticeAct: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 12 },
});
