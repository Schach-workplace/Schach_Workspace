import { useEffect, useRef, useState } from "react";
import { Modal, Vibration } from "react-native";
import { Text, Box } from "./GluestackUI";
import { SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { answerNativeCall, prejoinNativeCall, supportsNativeCalls } from "./CallRuntime";
import type { CallKind } from "./Calls";
import { client } from "./client";
import { acquireRealtime } from "./realtime";
import { isCallEventKind } from "../../shared/communication/events";
import { CALL_GONE_CODES } from "../../shared/communication/callLifecycle";
import { LOBBY_ANSWER_CODES, lobbyErrorText } from "../../shared/communication/meetingLobby";
import { CallIconButton } from "./ConnectPresentation";
import { PersonAvatar } from "./ConnectUI";
import { mediaColors, space, typeScale } from "./mobileTheme";
import { useWorkspace } from "./Workspace";
import { nativelyRinging } from "./callsNative/inApp";
import { useIosCallKitPresentsCalls } from "./callsNative/iosCallKitState";
import { useRecordingConsentPrompt } from "./RecordingConsent";
import phoneIcon from "../assets/tabs/phone.png";
import videoIcon from "../assets/tabs/video.png";
import endIcon from "../assets/tabs/phone-off.png";

const POLL_MS = 3000;
const HINTED_POLL_MS = 15000;

/** Why an answer could not be taken, when the invitation is gone (T028). */
export function goneMessage(error: unknown, callerName: string) {
  const { code, status } = (error ?? {}) as { code?: unknown; status?: unknown };
  if (code === "answered_elsewhere") return `The call from ${callerName} was answered on another device.`;
  // T038: a meeting's call, and the person is not admitted: say why.
  if (typeof code === "string" && LOBBY_ANSWER_CODES.includes(code)) return lobbyErrorText(code, "");
  if ((typeof code === "string" && CALL_GONE_CODES.includes(code)) || status === 404 || status === 410)
    return `The call from ${callerName} is no longer available.`;
  return undefined;
}

interface Invitation {
  id: string;
  kind: CallKind;
  callerName: string;
  conversationName?: string;
}

export default function IncomingCall() {
  const { session, company, policyEpoch } = useWorkspace();
  // T031: on an iPhone that rings through CallKit, CallKit is the only
  // incoming call screen (IosCallKitHost reports polled calls to it).
  const callKit = useIosCallKitPresentsCalls();
  if (!session || !company || !supportsNativeCalls() || callKit) return null;
  return <IncomingCallHost key={`${session.user.id}:${company}:${policyEpoch}`} />;
}

function IncomingCallHost() {
  const w = useWorkspace();
  const [calls, setCalls] = useState<Invitation[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ callId: string; message: string }>();
  const acting = useRef(false);
  // T044: a recorded call asks for consent on this screen before joining.
  const recordingConsent = useRecordingConsentPrompt();
  const dismissed = useRef(new Set<string>());
  const alive = useRef(true);
  // The call whose consent sheet is open stays on screen whatever a late
  // poll says: its answer is under way and waits for this decision.
  const [asking, setAsking] = useState<Invitation>();
  // T030: a call the OS call surface is ringing is answered there, not twice.
  const ring = w.foreground && !w.call ? asking ?? calls.find((call) => !nativelyRinging(call.id)) : undefined;
  const active = !!w.call;
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    if (!w.foreground || !w.device || active) return;
    let current = true;
    let pending = false;
    async function poll() {
      if (pending || acting.current) return;
      pending = true;
      const generation = client.generation;
      try {
        const { calls } = await client.request<{ calls: Invitation[] }>(`/companies/${w.company}/calls/incoming`);
        if (current && !acting.current && generation === client.generation) {
          setCalls(calls.filter((call) => !dismissed.current.has(call.id)));
        }
      } catch {
        if (current) setCalls([]);
      } finally {
        pending = false;
      }
    }
    // The company socket (T015) reports call events in any room at once,
    // so polling relaxes while it is open; it stays as the fallback.
    const lease = acquireRealtime(w.company);
    const base = () => (lease?.connection.status === "open" ? HINTED_POLL_MS : POLL_MS);
    let timer: ReturnType<typeof setInterval> | undefined;
    const arm = () => {
      if (timer) clearInterval(timer);
      timer = setInterval(() => void poll(), base());
    };
    const stops = lease
      ? [
          lease.connection.onHint((hint) => {
            if (hint.kind === "refetch_required" || isCallEventKind(hint.eventKind ?? "")) void poll();
          }),
          lease.connection.onStatus(() => {
            if (current) arm();
          }),
        ]
      : [];
    void poll();
    arm();
    return () => {
      current = false;
      if (timer) clearInterval(timer);
      for (const stop of stops) stop();
      lease?.release();
    };
  }, [w.foreground, w.company, w.device, active]);

  const invitationID = ring?.id;
  useEffect(() => {
    if (!invitationID) return;
    Vibration.vibrate([0, 350, 250, 350]);
    return () => Vibration.cancel();
  }, [invitationID]);

  if (!ring) return null;
  const invitation = ring;
  async function respond(answer: boolean) {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    setFailure(undefined);
    try {
      if (answer) {
        // T029.02: check the microphone (and camera, network) first: a
        // blocked device must not take the reservation, which would stop
        // the call ringing on the person's other devices.
        const check = await prejoinNativeCall(invitation.kind);
        if (!check.ok) throw new Error(check.blocking);
        // T028: take the answer reservation first, so the person's other
        // devices stop ringing at once; then join on this device.
        await client.request(`/companies/${w.company}/calls/${invitation.id}/answer`, "POST", { deviceId: w.device, lifecycleReports: true });
        const connection = await answerNativeCall(w.company, w.device, invitation.id, invitation.kind, check, undefined, (status) => {
          setAsking(invitation);
          return recordingConsent.ask(status);
        });
        if (alive.current) w.setCall(connection);
      } else {
        await client.request(`/companies/${w.company}/calls/${invitation.id}/decline`, "POST");
      }
      dismissed.current.add(invitation.id);
      setCalls((current) => current.filter((call) => call.id !== invitation.id));
    } catch (error) {
      const gone = goneMessage(error, invitation.callerName);
      if (gone) {
        // Answered on another device, expired or ended: stop ringing here.
        dismissed.current.add(invitation.id);
        setCalls((current) => current.filter((call) => call.id !== invitation.id));
        w.setError(gone);
        return;
      }
      setFailure({ callId: invitation.id, message: error instanceof Error ? error.message : "Could not respond to the call." });
    } finally {
      acting.current = false;
      setAsking(undefined);
      setBusy(false);
    }
  }

  const video = invitation.kind === "video";
  const decline = () => void respond(false);
  return (
    <Modal visible animationType="fade" presentationStyle="fullScreen" onRequestClose={decline}>
      <SafeAreaView style={style.screen} accessibilityViewIsModal>
        <StatusBar style="light" />
        <Box style={style.caller}>
          <Text accessibilityRole="header" style={style.meta}>Incoming {video ? "video" : "voice"} call</Text>
          <PersonAvatar name={invitation.callerName} />
          <Text style={style.name}>{invitation.callerName}</Text>
          {!!invitation.conversationName && <Text style={style.meta}>{invitation.conversationName}</Text>}
        </Box>
        {recordingConsent.sheet}
        {failure?.callId === invitation.id && <Text style={style.error} accessibilityRole="alert">{failure.message}</Text>}
        <Box style={style.controls}>
          <Box style={style.choice}>
            <CallIconButton label="Decline call" icon={endIcon} tone="danger" disabled={busy} onPress={decline} />
            <Text accessible={false} style={style.meta}>Decline</Text>
          </Box>
          <Box style={style.choice}>
            <CallIconButton label={`Answer ${video ? "video" : "voice"} call`} icon={video ? videoIcon : phoneIcon} tone="answer" disabled={busy} onPress={() => void respond(true)} />
            <Text accessible={false} style={style.meta}>{busy ? "Connecting…" : "Answer"}</Text>
          </Box>
        </Box>
      </SafeAreaView>
    </Modal>
  );
}

const style = {
  screen: { flex: 1, backgroundColor: mediaColors.stage, paddingHorizontal: space.xl, paddingBottom: space.xl },
  caller: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.lg },
  controls: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-evenly", gap: space.lg, paddingVertical: space.lg },
  choice: { alignItems: "center", gap: space.sm },
  name: { color: mediaColors.label, textAlign: "center", fontSize: typeScale.heading, fontWeight: "700" },
  meta: { color: mediaColors.muted, fontSize: typeScale.body, textAlign: "center" },
  error: { color: "#FFDAD3", textAlign: "center" },
} as const;
