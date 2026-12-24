// T038 on mobile: prejoin and lobby for members. The person checks the
// microphone (and camera for video) through the PrejoinDevices seam, then
// asks to join. The server decides: the host and admitted people go straight
// in (POST /start, then the room where the call is); everyone else waits in
// the lobby, which this sheet polls until the host decides. No call token is
// asked for before admission.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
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
import { useRecordingConsent } from "./features/calls/engine/useRecordingConsent";
import { ConsentSheet } from "./features/calls/incoming/ConsentSheet";
import { canOfferHandoff } from "../../shared/communication/callReconnect";
import {
  createLobbyWithdrawal,
  terminalLobbyError,
  terminalLobbyText,
} from "../../shared/communication/meetingPrejoinLifecycle";

function errorText(e: unknown, fallback: string) {
  if (e instanceof NativeApiError)
    return lobbyErrorText(e.code, e.message || fallback);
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
  const {
    company: workspaceCompany,
    call,
    device,
    session,
    policyEpoch,
    setCall,
  } = useWorkspace();
  const consent = useRecordingConsent();
  const devices = useRef<PrejoinDevices>(given ?? nativePrejoinDevices());
  const [camera, setCamera] = useState(roomKind === "video");
  const [muted, setMuted] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [check, setCheck] = useState<PrejoinResult | null>(null);
  const [lobby, setLobby] = useState<MeetingLobby | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [accessError, setAccessError] = useState("");
  const [terminal, setTerminal] = useState("");
  const [closing, setClosing] = useState(false);
  const [needsTest, setNeedsTest] = useState(false);
  const intent = useRef(false);
  const asking = useRef(false);
  const loadSequence = useRef(0);
  const reading = useRef(0);
  const lastLobbyState = useRef<MeetingLobby["you"]["state"] | undefined>(
    undefined,
  );
  const entering = useRef(false);
  const alive = useRef(true);
  const started = useRef(existingCallId);
  const terminalRef = useRef(false);
  const closingRef = useRef(false);
  const closePending = useRef(false);
  const leavingLobby = useRef(false);
  const [withdrawal] = useState(createLobbyWithdrawal);
  const [auth] = useState(() => ({
    token: client.token,
    endpoint: client.endpoint,
  }));
  const [handoff, setHandoff] = useState(false);
  const kind: MeetingCallKind =
    roomKind === "video" && camera ? "video" : "audio";
  const scope =
    company + ":" + session?.user.id + ":" + device + ":" + policyEpoch;
  const currentScope = useRef("");
  useLayoutEffect(() => {
    currentScope.current = workspaceCompany === company && !call ? scope : "";
    return () => {
      currentScope.current = "";
    };
  }, [workspaceCompany, company, call, scope]);
  const current = useCallback(
    () =>
      alive.current &&
      !closingRef.current &&
      !terminalRef.current &&
      !leavingLobby.current &&
      currentScope.current === scope &&
      auth.token === client.token &&
      auth.endpoint === client.endpoint,
    [scope, auth],
  );
  const leave = useCallback(async () => {
    if (auth.token !== client.token || auth.endpoint !== client.endpoint)
      return;
    await client.request(lobbyPaths.leave(company, meetingId), "POST", {
      occurrenceId,
    });
  }, [company, meetingId, occurrenceId, auth]);
  const stop = useCallback((message: string) => {
    terminalRef.current = true;
    intent.current = false;
    devices.current.release();
    setCheck(null);
    setTerminal(message);
  }, []);
  useEffect(() => {
    const mediaDevices = devices.current;
    alive.current = true;
    return () => {
      alive.current = false;
      intent.current = false;
      mediaDevices.release();
      void withdrawal.withdraw(leave).catch(() => undefined);
    };
  }, [withdrawal, leave]);

  useEffect(() => {
    if (terminal || closing || needsTest) return;
    let live = true;
    setCheck(null);
    void devices.current.check(kind).then((result) => {
      if (live && current()) setCheck(result);
    });
    return () => {
      live = false;
    };
  }, [kind, attempt, terminal, closing, needsTest, current]);

  const load = useCallback(
    () =>
      withdrawal.track(async () => {
        if (
          !current() ||
          (reading.current !== 0 && reading.current === loadSequence.current)
        )
          return;
        const sequence = ++loadSequence.current;
        reading.current = sequence;
        try {
          const next = parseMeetingLobby(
            await client.request<unknown>(
              lobbyPaths.view(company, meetingId, occurrenceId),
            ),
          );
          if (!next || next.lobby.occurrenceId !== occurrenceId)
            throw new Error("The lobby response could not be read. Retry.");
          if (sequence !== loadSequence.current) return;
          withdrawal.observe(next.you);
          if (current()) {
            const previous = lastLobbyState.current;
            lastLobbyState.current = next.you.state;
            setLobby(next);
            setAccessError("");
            const message = terminalLobbyText(next.you);
            if (message) stop(message);
            else if (previous === undefined && next.you.state === "waiting")
              intent.current = true;
            else if (
              (previous === "waiting" || previous === "admitted") &&
              (next.you.state === "removed" || next.you.state === "rejected")
            ) {
              intent.current = false;
              devices.current.release();
              setCheck(null);
              setNeedsTest(true);
            }
          }
        } catch (e) {
          if (current() && sequence === loadSequence.current) {
            const message = terminalLobbyError(e);
            if (message) stop(message);
            else
              setAccessError(
                errorText(e, "The lobby could not be loaded. Retry."),
              );
          }
        } finally {
          if (reading.current === sequence) reading.current = 0;
        }
      }),
    [company, meetingId, occurrenceId, withdrawal, current, stop],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const enter = useCallback(
    (via: "token" | "handoff" = "token") =>
      withdrawal.track(async () => {
        if (entering.current || !current() || !check?.ok || accessError) return;
        entering.current = true;
        // Consume this admission intent before any await. Polling an admitted
        // lobby after a refusal may offer Retry but cannot start again by itself.
        intent.current = false;
        setBusy(true);
        setNotice("");
        try {
          if (!device || !supportsNativeCalls())
            throw new Error(
              "Install a Workspace build with calling support and retry.",
            );
          devices.current.release();
          setCheck(null);
          const id =
            started.current ??
            (
              await client.request<{ callId?: string }>(
                meetingPaths.start(company, meetingId),
                "POST",
                {
                  occurrenceId,
                  callKind: roomKind,
                },
              )
            ).callId;
          if (typeof id !== "string" || !id)
            throw new Error("The meeting call could not be opened. Retry.");
          if (!current()) return;
          started.current = id;
          const connection = await answerNativeCall(
            company,
            device,
            id,
            roomKind,
            {
              ...check,
              audioOnly: !camera || check.audioOnly,
              ...(muted || check.startMuted ? { startMuted: true } : {}),
            },
            current,
            (status) =>
              current() ? consent.ask(status) : Promise.resolve("dismissed"),
            via,
          );
          if (!current()) return;
          withdrawal.joined();
          setCall(connection);
          onJoined(conversationId);
        } catch (e) {
          if (!current()) return;
          const message = terminalLobbyError(e);
          if (message) {
            stop(message);
            return;
          }
          setHandoff(canOfferHandoff((e as { code?: string })?.code));
          setNotice(errorText(e, "The meeting could not be joined. Retry."));
          if (!canOfferHandoff((e as { code?: string })?.code))
            started.current = undefined;
          setCheck(null);
          setNeedsTest(true);
          void load();
        } finally {
          entering.current = false;
          if (alive.current && !closingRef.current) setBusy(false);
        }
      }),
    [
      company,
      meetingId,
      occurrenceId,
      conversationId,
      roomKind,
      camera,
      check,
      onJoined,
      load,
      current,
      consent.ask,
      device,
      setCall,
      withdrawal,
      muted,
      accessError,
      stop,
    ],
  );

  const waiting = lobby?.you.state === "waiting";
  useEffect(() => {
    if (
      !waiting ||
      !lobby?.you.canRequest ||
      lobby.pollAfterMs === 0 ||
      terminal ||
      closing
    )
      return;
    const timer = setInterval(
      () => void load(),
      pollMs ?? lobby?.pollAfterMs ?? 3000,
    );
    return () => clearInterval(timer);
  }, [
    waiting,
    load,
    pollMs,
    lobby?.pollAfterMs,
    lobby?.you.canRequest,
    terminal,
    closing,
  ]);
  useEffect(() => {
    if (intent.current && lobby?.you.canRequest && canEnterNow(lobby.you))
      void enter();
  }, [lobby, enter]);

  function ask() {
    return withdrawal.track(async () => {
      if (asking.current || entering.current || !current()) return;
      asking.current = true;
      withdrawal.request();
      ++loadSequence.current;
      setBusy(true);
      setNotice("");
      try {
        const next = parseMeetingLobby(
          await client.request<unknown>(
            lobbyPaths.join(company, meetingId),
            "POST",
            { occurrenceId },
          ),
        );
        if (next) withdrawal.observe(next.you);
        if (!current()) return;
        intent.current = true;
        if (next) {
          lastLobbyState.current = next.you.state;
          setLobby(next);
          setAccessError("");
          const message = terminalLobbyText(next.you);
          if (message) stop(message);
        } else {
          intent.current = false;
          setNotice("Could not confirm admission. Try again.");
        }
      } catch (e) {
        if (current()) {
          const message = terminalLobbyError(e);
          if (message) stop(message);
          else setNotice(errorText(e, "You could not ask to join. Retry."));
        }
      } finally {
        asking.current = false;
        if (alive.current && !closingRef.current) setBusy(false);
      }
    });
  }

  async function withdraw() {
    intent.current = false;
    leavingLobby.current = true;
    ++loadSequence.current;
    setBusy(true);
    try {
      await withdrawal.withdraw(leave);
    } catch (e) {
      setNotice(errorText(e, "The request could not be withdrawn. Retry."));
    } finally {
      leavingLobby.current = false;
      await load();
      if (alive.current) setBusy(false);
    }
  }

  function dismiss() {
    if (closePending.current) return;
    closePending.current = true;
    closingRef.current = true;
    intent.current = false;
    setClosing(true);
    setBusy(true);
    devices.current.release();
    setCheck(null);
    consent.dismiss();
    void withdrawal
      .withdraw(leave)
      .then(onClose, (error) => {
        if (alive.current)
          setNotice(
            errorText(
              error,
              "The request could not be withdrawn. Retry closing.",
            ),
          );
      })
      .finally(() => {
        closePending.current = false;
        if (alive.current) setBusy(false);
      });
  }

  const you = lobby?.you;
  const direct = you ? canEnterNow(you) : false;
  return (
    <Sheet title={`Join · ${title}`} onClose={dismiss} busy={closing && busy}>
      {!!notice && <StatusNotice tone="error">{notice}</StatusNotice>}
      {!!accessError && !terminal && (
        <StatusNotice
          tone="error"
          action={
            <Action
              title="Retry lobby"
              disabled={busy || closing}
              onPress={() => void load()}
            />
          }
        >
          {accessError}
        </StatusNotice>
      )}
      {!!call && (
        <StatusNotice>
          Leave your current call before joining this meeting.
        </StatusNotice>
      )}
      {!terminal && !closing && (
        <>
          <Text style={ui.subtitle}>
            {roomKind === "audio"
              ? "Microphone and audio"
              : "Microphone and camera"}
          </Text>
          {roomKind === "audio" && (
            <Text style={copyStyle.text}>
              Listen through your current audio output. You can change the
              speaker during the call.
            </Text>
          )}
          {check === null && !needsTest && (
            <Text style={copyStyle.text}>
              {roomKind === "audio"
                ? "Checking your microphone…"
                : "Checking your microphone and camera…"}
            </Text>
          )}
          {check && !check.ok && (
            <StatusNotice tone="error">{check.blocking}</StatusNotice>
          )}
          {!!check?.warning && (
            <Text style={copyStyle.text}>{check.warning}</Text>
          )}
          {check?.ok && !check.audioOnly && (
            <Text style={copyStyle.text}>
              Microphone{camera ? " and camera" : ""} ready.
            </Text>
          )}
          <Box style={ui.row}>
            {roomKind === "video" && (
              <Action
                title={camera ? "Join without camera" : "Join with camera"}
                disabled={busy}
                selected={!camera}
                onPress={() => setCamera((c) => !c)}
              />
            )}
            <Action
              title={muted ? "Join with microphone" : "Join muted"}
              disabled={busy}
              selected={muted}
              onPress={() => setMuted((value) => !value)}
            />
            <Action
              title="Test again"
              disabled={busy}
              onPress={() => {
                setNotice("");
                setNeedsTest(false);
                setAttempt((n) => n + 1);
                void load();
              }}
            />
          </Box>
        </>
      )}
      <Text style={ui.subtitle}>Lobby</Text>
      {closing ? (
        <StatusNotice>
          Withdraw your request before leaving the lobby.
        </StatusNotice>
      ) : terminal ? (
        <StatusNotice>{terminal}</StatusNotice>
      ) : you && !accessError ? (
        <Text style={copyStyle.text}>
          {roomKind === "audio" && you.state === "none" && !lobby?.lobby.locked
            ? "Check your microphone, then join."
            : lobbyYouText(you, !!lobby?.lobby.locked)}
        </Text>
      ) : (
        !accessError && (
          <Text style={copyStyle.text}>Checking meeting access…</Text>
        )
      )}
      {!terminal &&
        !closing &&
        (you?.state === "waiting" ? (
          <Action
            title="Leave the lobby"
            disabled={busy}
            onPress={() => void withdraw()}
          />
        ) : handoff ? (
          <Action
            primary
            title="Move call to this device"
            disabled={
              busy || !!call || !!accessError || !check?.ok || !you?.canRequest
            }
            onPress={() => void enter("handoff")}
          />
        ) : (
          <Action
            primary
            title={
              direct
                ? "Join now"
                : you?.state === "rejected" || you?.state === "removed"
                  ? "Ask again"
                  : "Join meeting"
            }
            disabled={
              busy ||
              !!call ||
              !!accessError ||
              !check?.ok ||
              !you ||
              !you.canRequest
            }
            onPress={() => void (direct ? enter() : ask())}
          />
        ))}
      <ConsentSheet view={consent.view} onAnswer={consent.answer} />
    </Sheet>
  );
}
