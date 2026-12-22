// T044: recording banner, host controls and the consent sheet of the native
// call screen. The server decides who may record, consent and play; this
// renders its view and sends the person's own actions.
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Platform } from "react-native";
import * as Crypto from "expo-crypto";
import { Box, Text } from "./GluestackUI";
import { Action } from "./ConnectUI";
import { client } from "./client";
import { acquireRealtime, type RealtimeLease } from "./realtime";
import { isCallEventKind } from "../../shared/communication/events";
import {
  readRecording,
  recordingActive,
  recordingBanner,
  recordingCanWithdraw,
  recordingNeedsConsent,
  recordingPollMs,
  type CallRecordingStatus,
  type CallRecordingView,
} from "../../shared/communication/callRecording";
import {
  answerRecordingConsent,
  fetchRecordingStatus,
  startRecording,
  stopRecording,
} from "./callRecordingClient";
import { RecordingConsentSheet } from "./RecordingConsent";
import { mediaColors, metrics, space, typeScale } from "./mobileTheme";

/** Re-read while the company socket is not open (it hints changes otherwise). */

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function RecordingDot() {
  const [progress] = useState(() => new Animated.Value(0));
  const [motion, setMotion] = useState(false);
  useEffect(() => {
    let live = true;
    let changed = false;
    const listener = AccessibilityInfo.addEventListener("reduceMotionChanged", (reduce) => {
      changed = true;
      setMotion(!reduce);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (live && !changed) setMotion(!reduce);
    }).catch(() => {});
    return () => { live = false; listener.remove(); };
  }, []);
  useEffect(() => {
    if (!motion) return;
    const animation = Animated.loop(Animated.timing(progress, {
      toValue: 1,
      duration: 1600,
      useNativeDriver: Platform.OS !== "web",
      isInteraction: false,
    }));
    animation.start();
    return () => { animation.stop(); progress.setValue(0); };
  }, [motion, progress]);
  return <Animated.View accessible={false} style={[style.dot, motion && {
    opacity: progress.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, 0.45, 1] }),
  }]} />;
}

/** The prominent in-call banner; nothing while no recording is pending or running. */
export function RecordingBannerView({ view, onWithdraw, busy }: {
  view: CallRecordingView | null;
  /** Offered to a person who consented to a pending or running recording. */
  onWithdraw?: () => void;
  busy?: boolean;
}) {
  const banner = recordingBanner(view);
  if (!banner) return null;
  const live = banner.tone === "live";
  const urgent = live || banner.tone === "error";
  return (
    <Box style={[style.banner, live ? style.live : banner.tone === "error" ? style.failed : style.pending]}>
      {/* Announced when it appears or changes (role and live region). */}
      <Box
        accessible
        accessibilityRole={urgent ? "alert" : "summary"}
        accessibilityLabel={`${banner.title}. ${banner.detail}`}
        accessibilityLiveRegion={urgent ? "assertive" : "polite"}
        style={style.bannerText}
      >
        <Box style={style.bannerHead}>
          {live && (view?.noticeOnly ? <RecordingDot /> : <Box accessible={false} style={style.dot} />)}
          <Text style={style.bannerTitle}>{banner.title}</Text>
        </Box>
        <Text style={style.bannerDetail}>{banner.detail}</Text>
      </Box>
      {onWithdraw && (
        <Action
          title="Withdraw consent"
          accessibilityLabel="Withdraw consent"
          disabled={busy}
          onPress={onWithdraw}
        />
      )}
    </Box>
  );
}

/**
 * The call's recording status: read when the call screen opens, on call
 * events of its room (call_recording_changed included), and after each
 * action. An older server (no route, no field) shows nothing.
 */
export function useCallRecording(company: string, callId: string, conversationId: string | undefined, initial: unknown) {
  // Keyed by call: the call screen host outlives one call.
  const key = `${company}|${callId}`;
  const [read, setRead] = useState<{ key: string; status: CallRecordingStatus } | null>(null);
  const status: CallRecordingStatus =
    read?.key === key ? read.status : { recording: readRecording(initial), canRecord: false, available: false };
  const sequence = useRef(0);
  /** Shows the view an action returned until the next read. */
  const show = useCallback(
    (view: CallRecordingView) =>
      setRead((old) => ({
        key,
        status: { ...(old?.key === key ? old.status : { canRecord: false, available: false }), recording: view },
      })),
    [key],
  );
  const refresh = useCallback(async () => {
    if (!company || !callId) return;
    const mine = ++sequence.current;
    const generation = client.generation;
    try {
      const next = await fetchRecordingStatus(company, callId);
      if (mine === sequence.current && generation === client.generation) setRead({ key: `${company}|${callId}`, status: next });
    } catch {
      // Keep the last view: a transient failure or an older server (404).
    }
  }, [company, callId]);
  useEffect(() => {
    if (!company || !callId) return;
    void refresh();
    let lease: RealtimeLease | null = null;
    try {
      lease = acquireRealtime(company);
    } catch {
      lease = null;
    }
    const stop = lease?.connection.onHint((hint) => {
      const ours = !conversationId || !hint.conversationId || hint.conversationId === conversationId;
      if (hint.kind === "refetch_required" || (ours && isCallEventKind(hint.eventKind))) void refresh();
    });
    return () => {
      sequence.current++;
      stop?.();
      lease?.release();
    };
  }, [company, callId, conversationId, refresh]);
  // Hints only make this faster: the status is re-read on a timer whatever
  // the socket says, so a missed hint never leaves a stale banner.
  const pollMs = recordingPollMs(status.recording);
  useEffect(() => {
    if (!company || !callId) return;
    const timer = setInterval(() => void refresh(), pollMs);
    return () => clearInterval(timer);
  }, [company, callId, refresh, pollMs]);
  return { status, show, refresh };
}

/** Banner, consent sheet and host controls of one call (inside the call screen). */
export function useCallRecordingPanel(company: string, callId: string, conversationId: string | undefined, initial: unknown) {
  const { status, show, refresh } = useCallRecording(company, callId, conversationId, initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const acting = useRef(false);
  const view = status.recording;
  async function run(action: () => Promise<CallRecordingView | null>) {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    setError("");
    try {
      const next = await action();
      if (next) show(next);
    } catch (e) {
      setError(message(e));
    } finally {
      acting.current = false;
      setBusy(false);
    }
    await refresh();
  }
  const record = () => void run(() => startRecording(company, callId, Crypto.randomUUID()));
  const stop = (id: string) => void run(() => stopRecording(company, callId, id));
  const decide = (id: string, decision: "granted" | "declined") => void run(() => answerRecordingConsent(company, callId, id, decision));
  const needsConsent = recordingNeedsConsent(view);
  const canWithdraw = recordingCanWithdraw(view);
  const banner = (
    <RecordingBannerView view={view} busy={busy} onWithdraw={canWithdraw ? () => decide(view.id, "declined") : undefined} />
  );
  const controls = (
    <>
      {!!error && (
        <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={style.callError}>
          {error}
        </Text>
      )}
      {needsConsent && <RecordingConsentSheet view={view} busy={busy} onAnswer={(decision) => decide(view.id, decision)} />}
      {status.canRecord && status.available && !recordingActive(view) && (
        <Action title="Record" accessibilityLabel="Record" disabled={busy} onPress={record} />
      )}
      {recordingActive(view) && view.canStop && view.state !== "stopping" && (
        <Action title="Stop recording" disabled={busy} onPress={() => stop(view.id)} />
      )}
    </>
  );
  return { view, banner, controls };
}

const style = {
  banner: { marginHorizontal: space.lg, padding: space.md, gap: space.xs, borderRadius: metrics.radius, borderWidth: 2 },
  live: { backgroundColor: "#3A1512", borderColor: "#FF5449" },
  pending: { backgroundColor: "#33290F", borderColor: "#F2B84B" },
  failed: { backgroundColor: "#3A1512", borderColor: "#FFDAD3" },
  bannerText: { gap: space.xs },
  bannerHead: { flexDirection: "row", alignItems: "center", gap: space.sm },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: "#FF5449" },
  bannerTitle: { color: mediaColors.label, fontSize: typeScale.body, fontWeight: "700" },
  bannerDetail: { color: "#F1F3F0", fontSize: typeScale.support },
  callError: { color: "#FFDAD3", textAlign: "center" },
} as const;
