import { X } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ActionStrip } from './ActionStrip';
import { color, font, radius, text } from './theme';

type Props = {
  open: boolean;
  title: string; // a question for a decision: "Approve this expense?"
  onClose: () => void;
  children: ReactNode;
  actions?: ReactNode; // quiet button first, main button last. Leave out when one tap on a row decides
};

// Rises from the bottom for choices, small forms and "are you sure". Closes with Close, the dark layer and the back button.
export function Sheet({ open, title, onClose, children, actions }: Props) {
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <SafeAreaProvider>
        <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable accessibilityLabel="Close" accessibilityRole="button" onPress={onClose} style={styles.shade} />
          <View accessibilityViewIsModal style={styles.sheet}>
            <View style={styles.head}>
              <Text accessibilityRole="header" style={[text.sheetTitle, { color: color.ink, flex: 1 }]}>
                {title}
              </Text>
              <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={styles.close}>
                <X size={24} color={color.ink} />
                <Text style={styles.closeText}>Close</Text>
              </Pressable>
            </View>
            <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
              {children}
            </ScrollView>
            {actions ? <ActionStrip>{actions}</ActionStrip> : <View style={{ height: 28 }} />}
          </View>
        </KeyboardAvoidingView>
      </SafeAreaProvider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: color.shade },
  sheet: { maxHeight: '86%', backgroundColor: color.card, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 6, paddingTop: 10, paddingBottom: 4 },
  close: { minHeight: 52, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 6 },
  closeText: { fontFamily: font.bold, fontSize: 17, lineHeight: 22, color: color.ink },
  body: { flexGrow: 0 },
});
