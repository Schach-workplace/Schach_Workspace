// T044: the recording consent sheet, in the call and before joining. Two
// explicit choices; nothing is recorded with this person without "granted".
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Modal } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Box, Text } from "./GluestackUI";
import { Action } from "./ConnectUI";
import {
  RECORDING_AUDIENCE_TEXT,
  RECORDING_RETENTION_DAYS,
  RECORDING_WITHDRAW_TEXT,
  type CallRecordingStatus,
  type CallRecordingView,
} from "../../shared/communication/callRecording";
import type { RecordingConsentAnswer, RecordingConsentAsk } from "./callRecordingClient";
import { colors, space, typeScale } from "./mobileTheme";

export function RecordingConsentSheet({ view, joining, busy, onAnswer }: {
  view: CallRecordingView;
  /** Shown before joining: declining keeps the person out of the call. */
  joining?: boolean;
  busy?: boolean;
  onAnswer: (decision: "granted" | "declined") => void;
}) {
  const running = view.state === "recording" || view.state === "requested";
  return (
    <Box accessibilityViewIsModal style={style.sheet}>
      <Text accessibilityRole="header" style={style.title}>
        {running ? "This call is being recorded" : "Someone wants to record this call"}
      </Text>
      <Text style={style.text}>Nothing is recorded until everyone in the call consents.</Text>
      <Text style={style.text}>
        {joining
          ? "If you decline, you will not join while the call is recorded."
          : "If you decline while it is waiting, the recording is cancelled for everyone. Declining later stops it."}
      </Text>
      <Text style={style.text}>{RECORDING_WITHDRAW_TEXT}</Text>
      <Text style={style.text}>
        {RECORDING_AUDIENCE_TEXT} They are deleted after {RECORDING_RETENTION_DAYS} days.
      </Text>
      <Box style={style.actions}>
        <Action title="Consent to recording" primary disabled={busy} onPress={() => onAnswer("granted")} />
        <Action title="Decline" disabled={busy} onPress={() => onAnswer("declined")} />
      </Box>
    </Box>
  );
}

/**
 * The consent step of joining (prejoin): `ask` shows the sheet in this
 * screen and resolves with the person's answer; leaving the screen
 * dismisses it without a decision.
 */
export function useRecordingConsentPrompt() {
  const pending = useRef<((answer: RecordingConsentAnswer) => void) | null>(null);
  const [view, setView] = useState<CallRecordingView | null>(null);
  const ask: RecordingConsentAsk = useCallback(
    (status: CallRecordingStatus) =>
      new Promise<RecordingConsentAnswer>((resolve) => {
        pending.current?.("dismissed");
        pending.current = resolve;
        setView(status.recording);
      }),
    [],
  );
  const answer = useCallback((value: RecordingConsentAnswer) => {
    const resolve = pending.current;
    pending.current = null;
    setView(null);
    resolve?.(value);
  }, []);
  useEffect(
    () => () => {
      const resolve = pending.current;
      pending.current = null;
      resolve?.("dismissed");
    },
    [],
  );
  const sheet = view ? <RecordingConsentSheet view={view} joining onAnswer={answer} /> : null;
  return { ask, sheet, dismiss: () => answer("dismissed") };
}

/**
 * The consent sheet of a join that starts outside any call screen (a native
 * answer from CallKit or the Android call surface): shown over the app in a
 * modal while the join waits for the answer. Nothing is shown without one.
 */
export function RecordingConsentModal({ sheet }: { sheet: ReactNode }) {
  if (!sheet) return null;
  return (
    <Modal visible transparent animationType="fade">
      <SafeAreaView style={style.backdrop}>{sheet}</SafeAreaView>
    </Modal>
  );
}

const style = {
  backdrop: { flex: 1, justifyContent: "center", padding: space.lg, backgroundColor: "rgba(0,0,0,0.5)" },
  sheet: { padding: space.lg, gap: space.sm, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  title: { color: colors.text, fontSize: typeScale.title, fontWeight: "700" },
  text: { color: colors.secondary, fontSize: typeScale.support },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
} as const;
