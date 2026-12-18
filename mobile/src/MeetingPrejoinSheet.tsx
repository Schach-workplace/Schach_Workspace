// T038 on mobile: prejoin and lobby for members. The person checks the
// microphone (and camera for video) through the PrejoinDevices seam, then
// asks to join. The server decides: the host and admitted people go straight
// in (POST /start, then the room where the call is); everyone else waits in
// the lobby, which this sheet polls until the host decides. No call token is
// asked for before admission.
import { useCallback, useEffect, useRef, useState } from "react";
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
}) {
  const devices = useRef<PrejoinDevices>(given ?? nativePrejoinDevices());
  const [camera, setCamera] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [check, setCheck] = useState<PrejoinResult | null>(null);
  const [lobby, setLobby] = useState<MeetingLobby | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [asked, setAsked] = useState(false);
  const entering = useRef(false);
  const kind: MeetingCallKind = camera ? "video" : "audio";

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
  useEffect(() => () => devices.current.release(), []);

  const load = useCallback(async () => {
    try {
      const next = parseMeetingLobby(await client.request<unknown>(lobbyPaths.view(company, meetingId, occurrenceId)));
      if (next) setLobby(next);
    } catch (e) {
      setNotice(errorText(e, "The lobby could not be loaded. Retry."));
    }
  }, [company, meetingId, occurrenceId]);
  useEffect(() => {
    void load();
  }, [load]);

  const enter = useCallback(async () => {
    if (entering.current) return;
    entering.current = true;
    setBusy(true);
    setNotice("");
    try {
      devices.current.release();
      await client.request(meetingPaths.start(company, meetingId), "POST", {
        occurrenceId,
        callKind: check?.audioOnly ? "audio" : kind,
      });
      onJoined(conversationId);
    } catch (e) {
      entering.current = false;
      setNotice(errorText(e, "The meeting could not be joined. Retry."));
      void load();
    } finally {
      setBusy(false);
    }
  }, [company, meetingId, occurrenceId, conversationId, kind, check, onJoined, load]);

  const waiting = lobby?.you.state === "waiting";
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void load(), pollMs ?? lobby?.pollAfterMs ?? 3000);
    return () => clearInterval(timer);
  }, [waiting, load, pollMs, lobby?.pollAfterMs]);
  useEffect(() => {
    if (asked && lobby && canEnterNow(lobby.you)) void enter();
  }, [asked, lobby, enter]);

  async function ask() {
    setBusy(true);
    setNotice("");
    try {
      const next = parseMeetingLobby(await client.request<unknown>(lobbyPaths.join(company, meetingId), "POST", { occurrenceId }));
      setAsked(true);
      if (next) setLobby(next);
    } catch (e) {
      setNotice(errorText(e, "You could not ask to join. Retry."));
    } finally {
      setBusy(false);
    }
  }

  async function withdraw() {
    setBusy(true);
    try {
      await client.request(lobbyPaths.leave(company, meetingId), "POST", { occurrenceId });
      setAsked(false);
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
    <Sheet title={`Join · ${title}`} onClose={onClose} busy={busy}>
      {!!notice && <StatusNotice tone="error">{notice}</StatusNotice>}
      <Text style={ui.subtitle}>Microphone and camera</Text>
      {check === null && <Text style={copyStyle.text}>Checking your microphone and camera…</Text>}
      {check && !check.ok && <StatusNotice tone="error">{check.blocking}</StatusNotice>}
      {!!check?.warning && <Text style={copyStyle.text}>{check.warning}</Text>}
      {check?.ok && !check.audioOnly && <Text style={copyStyle.text}>Microphone{camera ? " and camera" : ""} ready.</Text>}
      <Box style={ui.row}>
        <Action title={camera ? "Join without camera" : "Join with camera"} selected={!camera} onPress={() => setCamera((c) => !c)} />
        <Action title="Test again" disabled={busy} onPress={() => setAttempt((n) => n + 1)} />
      </Box>
      <Text style={ui.subtitle}>Lobby</Text>
      {you && <Text style={copyStyle.text}>{lobbyYouText(you, !!lobby?.lobby.locked)}</Text>}
      {you?.state === "waiting" ? (
        <Action title="Leave the lobby" disabled={busy} onPress={() => void withdraw()} />
      ) : (
        <Action
          primary
          title={direct ? "Join now" : you?.state === "rejected" || you?.state === "removed" ? "Ask again" : "Join meeting"}
          disabled={busy || !check?.ok || !you || !you.canRequest}
          onPress={() => void (direct ? enter() : ask())}
        />
      )}
    </Sheet>
  );
}
