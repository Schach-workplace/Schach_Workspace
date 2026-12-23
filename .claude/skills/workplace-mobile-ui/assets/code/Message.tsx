import { Check, CircleAlert, Info, LoaderCircle, RefreshCw, TriangleAlert, X, type LucideIcon } from 'lucide-react-native';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, font, messageBadge, motion, radius } from './theme';

// done: it worked. refused: rejected, declined, removed. failed: not sent, not saved.
// missing: the person must do one thing first. working: still busy. info: good to know.
export type MessageKind = 'done' | 'refused' | 'failed' | 'missing' | 'working' | 'info';
type Message = {
  kind: MessageKind;
  title: string; // "Expense approved"
  detail?: string; // "Finance can pay it now."
  action?: { label: string; onPress: () => void }; // Undo, Try again
};

const ICON: Record<MessageKind, LucideIcon> = {
  done: Check,
  refused: X,
  failed: TriangleAlert,
  missing: CircleAlert,
  working: LoaderCircle,
  info: Info,
};

const Ctx = createContext<(m: Message) => void>(() => {});
export const useMessage = () => useContext(Ctx);

// Put it once around the navigation. Then: const say = useMessage(); say({ kind: 'done', title: 'Task created' })
export function MessageProvider({ children }: { children: ReactNode }) {
  const [now, setNow] = useState<Message | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hide = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setNow(null);
  }, []);
  const say = useCallback((m: Message) => {
    if (timer.current) clearTimeout(timer.current);
    setNow(m);
    AccessibilityInfo.announceForAccessibility([m.title, m.detail].filter(Boolean).join('. '));
    // A failure stays until the person acts. With Undo there is more time to react.
    if (m.kind !== 'failed') timer.current = setTimeout(() => setNow(null), m.action ? 7000 : 4000);
  }, []);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  return (
    <Ctx.Provider value={say}>
      {children}
      {now && <Card key={now.title + now.kind} message={now} onHide={hide} />}
    </Ctx.Provider>
  );
}

function Card({ message: m, onHide }: { message: Message; onHide: () => void }) {
  const inset = useSafeAreaInsets();
  const at = useMemo(() => new Animated.Value(0), []);
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isReduceMotionEnabled().then((less) => {
      if (!live) return;
      if (less) at.setValue(1);
      else Animated.timing(at, { toValue: 1, duration: motion.message, easing: Easing.bezier(...motion.arrive), useNativeDriver: true }).start();
    });
    return () => {
      live = false;
    };
  }, [at]);
  const Icon = ICON[m.kind];
  const failed = m.kind === 'failed';
  const act = m.action && (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        onHide();
        m.action?.onPress();
      }}
      style={[styles.act, styles.main, failed && { flex: 1 }]}
    >
      {failed && <RefreshCw size={20} color={color.onOrange} />}
      <Text style={[styles.actText, { color: color.onOrange }]}>{m.action.label}</Text>
    </Pressable>
  );
  return (
    <Animated.View
      accessibilityRole={failed || m.kind === 'missing' ? 'alert' : undefined}
      style={[
        styles.card,
        { top: inset.top + 62, opacity: at, transform: [{ translateY: at.interpolate({ inputRange: [0, 1], outputRange: [-26, 0] }) }] },
      ]}
    >
      <View style={[styles.badge, { backgroundColor: messageBadge[m.kind] }]}>
        <Icon size={24} color={color.white} strokeWidth={2.5} />
      </View>
      <View style={styles.words}>
        <Text style={styles.title}>{m.title}</Text>
        {m.detail ? <Text style={styles.detail}>{m.detail}</Text> : null}
      </View>
      {!failed && act}
      {failed && (
        <View style={styles.row}>
          <Pressable accessibilityRole="button" onPress={onHide} style={[styles.act, styles.quiet, { flex: 1 }]}>
            <Text style={styles.actText}>{m.action ? 'Not now' : 'Close'}</Text>
          </Pressable>
          {act}
        </View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 50,
    elevation: 12,
    minHeight: 60,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: color.white,
    backgroundColor: color.bar,
    paddingVertical: 8,
    paddingHorizontal: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  badge: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  words: { flex: 1, minWidth: 160 },
  title: { fontFamily: font.bold, fontSize: 17, lineHeight: 22, color: color.white },
  detail: { fontFamily: font.medium, fontSize: 15, lineHeight: 20, color: color.messageDetail },
  row: { width: '100%', flexDirection: 'row', gap: 10 },
  act: { minHeight: 46, paddingHorizontal: 18, borderRadius: radius.button, borderWidth: 1.5, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  main: { backgroundColor: color.orange, borderColor: color.orange },
  quiet: { borderColor: color.onBarSub },
  actText: { fontFamily: font.bold, fontSize: 16, lineHeight: 20, color: color.white },
});
