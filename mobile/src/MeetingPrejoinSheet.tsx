// T038 on mobile: prejoin and lobby for members. The person checks the
// microphone (and camera for video) through the PrejoinDevices seam, then
// asks to join. The server decides: the host and admitted people go straight
// in (POST /start, then the room where the call is); everyone else waits in
// the lobby, which this sheet polls until the host decides. No call token is
// asked for before admission.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Text, Box } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { StatusNotice } from "./MobileUI";
import { client, NativeApiError } from "./client";
import { copy as copyStyle } from "./copy";
import { meetingPaths } from "../../shared/communication/meetings";
import {
  canEnterNow,
  lobbyErrorText,
  lobbyPaths,
  lobbyYouText,
  parseMeetingLobby,
  type MeetingCallKind,
  type MeetingLobby,
  type PrejoinDevices,
  type PrejoinResult,
} from "../../shared/communication/meetingLobby";
import { nativePrejoinDevices } from "./prejoinDevices";
import { answerNativeCall, supportsNativeCalls } from "./CallRuntime";
import { useWorkspace } from "./Workspace";
import { useRecordingConsentPrompt } from "./RecordingConsent";
import { canOfferHandoff } from "../../shared/communication/callReconnect";

function errorText(e: unknown, fallback: string) {
  if (e instanceof NativeApiError) return lobbyErrorText(e.code, e.message || fallback);
  return (e as Error)?.message || fallback;
}

export default function MeetingPrejoinSheet({
  company,
  meetingId,
  occurrenceId,
  conversationId,
  title,
  onJoined,
  onClose,
  devices: given,
  pollMs,
  roomKind = "video",
  existingCallId,
}: {
  company: string;
  meetingId: string;
  occurrenceId: string;
  conversationId: string;
  title: string;
  onJoined: (conversationId: string) => void;
  onClose: () => void;
  devices?: PrejoinDevices;
  pollMs?: number;
  roomKind?: MeetingCallKind;
  existingCallId?: string;
}) {
  const { company: workspaceCompany, call, device, session, policyEpoch, setCall } = useWorkspace();
  const consent = useRecordingConsentPrompt();
  const devices = useRef<PrejoinDevices>(given ?? nativePrejoinDevices());
  const [camera, setCamera] = useState(roomKind === "video");
  const [attempt, setAttempt] = useState(0);
  const [check, setCheck] = useState<PrejoinResult | null>(null);
  const [lobby, setLobby] = useState<MeetingLobby | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const intent = useRef(false);
  const asking = useRef(false);
  const loadSequence = useRef(0);
  const entering = useRef(false);
  const alive = useRef(true);
  const started = useRef(existingCallId);
  const [handoff, setHandoff] = useState(false);
  const kind: MeetingCallKind = roomKind === "video" && camera ? "video" : "audio";
  const scope = company + ":" + session?.user.id + ":" + device + ":" + policyEpoch;
  const currentScope = useRef("");
  useLayoutEffect(() => {
    currentScope.current = workspaceCompany === company && !call ? scope : "";
    return () => { currentScope.current = ""; };
  }, [workspaceCompany, company, call, scope]);
  const current = useCallback(() => alive.current && currentScope.current === scope, [scope]);
  useEffect(() => {
    const mediaDevices = devices.current;
    alive.current = true;
    return () => {
      alive.current = false;
      intent.current = false;
      mediaDevices.release();
    };
  }, []);

  useEffect(() => {
    let live = true;
    setCheck(null);
    void devices.current.check(kind).then((result) => {
      if (live) setCheck(result);
    });
    return () => {
      live = false;
    };
  }, [kind, attempt]);

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    try {
      const next = parseMeetingLobby(await client.request<unknown>(lobbyPaths.view(company, meetingId, occurrenceId)));
      if (next && alive.current && sequence === loadSequence.current) setLobby(next);
    } catch (e) {
      if (alive.current && sequence === loadSequence.current) setNotice(errorText(e, "The lobby could not be loaded. Retry."));
    }
  }, [company, meetingId, occurrenceId]);
  useEffect(() => {
    void load();
  }, [load]);

  const enter = useCallback(async (via: "token" | "handoff" = "token") => {
    if (entering.current || !current() || !check?.ok) return;
    entering.current = true;
    // Consume this admission intent before any await. Polling an admitted
    // lobby after a refusal may offer Retry but cannot start again by itself.
    intent.current = false;
    setBusy(true);
    setNotice("");
    try {
      if (!device || !supportsNativeCalls()) throw new Error("Install a Workspace build with calling support and retry.");
      devices.current.release();
      const id = started.current ?? (await client.request<{ callId?: string }>(meetingPaths.start(company, meetingId), "POST", {
        occurrenceId, callKind: roomKind,
      })).callId;
      if (typeof id !== "string" || !id) throw new Error("The meeting call could not be opened. Retry.");
      if (!current()) return;
      started.current = id;
      const connection = await answerNativeCall(company, device, id, roomKind,
        { ...check, audioOnly: !camera || check.audioOnly }, current, consent.ask, via);
      if (!current()) return;
      setCall(connection);
      onJoined(conversationId);
    } catch (e) {
      if (!alive.current) return;
      setHandoff(canOfferHandoff((e as { code?: string })?.code));
      setNotice(errorText(e, "The meeting could not be joined. Retry."));
      if (!canOfferHandoff((e as { code?: string })?.code)) started.current = undefined;
      void load();
    } finally {
      entering.current = false;
      setBusy(false);
    }
  }, [company, meetingId, occurrenceId, conversationId, roomKind, camera, check, onJoined, load, current, consent.ask, device, setCall]);

  const waiting = lobby?.you.state === "waiting";
  useEffect(() => {
    if (!waiting || !lobby?.you.canRequest || lobby.pollAfterMs === 0) return;
    const timer = setInterval(() => void load(), pollMs ?? lobby?.pollAfterMs ?? 3000);
    return () => clearInterval(timer);
  }, [waiting, load, pollMs, lobby?.pollAfterMs, lobby?.you.canRequest]);
  useEffect(() => {
    if (intent.current && lobby?.you.canRequest && canEnterNow(lobby.you)) void enter();
  }, [lobby, enter]);

  async function ask() {
    if (asking.current || entering.current || !current()) return;
    asking.current = true;
    ++loadSequence.current;
    setBusy(true);
    setNotice("");
    try {
      const next = parseMeetingLobby(await client.request<unknown>(lobbyPaths.join(company, meetingId), "POST", { occurrenceId }));
      if (!current()) return;
      intent.current = true;
      if (next) setLobby(next);
      else {
        intent.current = false;
        setNotice("Could not confirm admission. Try again.");
      }
    } catch (e) {
      setNotice(errorText(e, "You could not ask to join. Retry."));
    } finally {
      asking.current = false;
      setBusy(false);
    }
  }

  async function withdraw() {
    intent.current = false;
    ++loadSequence.current;
    setBusy(true);
    try {
      await client.request(lobbyPaths.leave(company, meetingId), "POST", { occurrenceId });
      await load();
    } catch (e) {
      setNotice(errorText(e, "The request could not be withdrawn. Retry."));
    } finally {
      setBusy(false);
    }
  }

  const you = lobby?.you;
  const direct = you ? canEnterNow(you) : false;
  return (
    <Sheet title={`Join · ${title}`} onClose={() => {
      intent.current = false;
      alive.current = false;
      if (waiting) void client.request(lobbyPaths.leave(company, meetingId), "POST", { occurrenceId }).catch(() => {});
      onClose();
    }} busy={busy}>
      {!!notice && <StatusNotice tone="error" action={!lobby ? <Action title="Retry lobby" disabled={busy} onPress={() => void load()} /> : undefined}>{notice}</StatusNotice>}
      {!!call && <StatusNotice>Leave your current call before joining this meeting.</StatusNotice>}
      <Text style={ui.subtitle}>Microphone and camera</Text>
      {check === null && <Text style={copyStyle.text}>Checking your microphone and camera…</Text>}
      {check && !check.ok && <StatusNotice tone="error">{check.blocking}</StatusNotice>}
      {!!check?.warning && <Text style={copyStyle.text}>{check.warning}</Text>}
      {check?.ok && !check.audioOnly && <Text style={copyStyle.text}>Microphone{camera ? " and camera" : ""} ready.</Text>}
      <Box style={ui.row}>
        {roomKind === "video" && <Action title={camera ? "Join without camera" : "Join with camera"} disabled={busy} selected={!camera} onPress={() => setCamera((c) => !c)} />}
        <Action title="Test again" disabled={busy} onPress={() => setAttempt((n) => n + 1)} />
      </Box>
      <Text style={ui.subtitle}>Lobby</Text>
      {you && <Text style={copyStyle.text}>{lobbyYouText(you, !!lobby?.lobby.locked)}</Text>}
      {you && !you.canRequest && <StatusNotice>Joining is no longer available for this meeting.</StatusNotice>}
      {you?.state === "waiting" ? (
        <Action title="Leave the lobby" disabled={busy} onPress={() => void withdraw()} />
      ) : handoff ? (
        <Action primary title="Move call to this device" disabled={busy || !!call || !check?.ok || !you?.canRequest} onPress={() => void enter("handoff")} />
      ) : (
        <Action
          primary
          title={direct ? "Join now" : you?.state === "rejected" || you?.state === "removed" ? "Ask again" : "Join meeting"}
          disabled={busy || !!call || !check?.ok || !you || !you.canRequest}
          onPress={() => void (direct ? enter() : ask())}
        />
      )}
      {consent.sheet}
    </Sheet>
  );
}
