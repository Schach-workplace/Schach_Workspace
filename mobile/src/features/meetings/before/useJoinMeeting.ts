// M9-T09.1: the steps before a meeting: check the devices, ask, wait, join, or move the call to this phone.
// The server decides who comes in. No call token is asked for before that. The rules are those of the old
// MeetingPrejoinSheet, which stays in use until M9-T19.
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { canOfferHandoff } from "../../../../../shared/communication/callReconnect";
import {
  canEnterNow,
  lobbyPaths,
  parseMeetingLobby,
  type MeetingCallKind,
  type MeetingLobby,
  type PrejoinResult,
} from "../../../../../shared/communication/meetingLobby";
import {
  createLobbyWithdrawal,
  terminalLobbyError,
  terminalLobbyText,
} from "../../../../../shared/communication/meetingPrejoinLifecycle";
import { meetingPaths } from "../../../../../shared/communication/meetings";
import { answerNativeCall, supportsNativeCalls } from "../../../CallRuntime";
import { client, NativeApiError } from "../../../client";
import { useRecordingConsent } from "../../calls/engine/useRecordingConsent";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { meetingRefusalWords } from "../meetingWords";
import { joinDevices, joinWith, type JoinCheck, type JoinDevices } from "./deviceCheck";

const POLL_MS = 3000;
/** After this time the page says that the host does not answer. */
const LONG_WAIT_MS = 120_000;

type Via = "token" | "handoff";

const codeOf = (e: unknown) => (e as { code?: string } | null)?.code;
const words = (e: unknown, fallback: string) =>
  e instanceof NativeApiError ? meetingRefusalWords(e.code, e.message || fallback) : (e as Error)?.message || fallback;

export interface JoinMeetingOptions {
  company: string;
  meetingId: string;
  occurrenceId: string;
  conversationId: string;
  roomKind?: MeetingCallKind;
  /** The call of this date, when it already runs. */
  callId?: string;
  onJoined: (conversationId: string) => void;
  /** The request was taken back and the page can go away. */
  onClose: () => void;
  /** Gives back what the preview uses. It is awaited before the call takes over. */
  releasePreview?: () => Promise<unknown>;
  devices?: JoinDevices;
  pollMs?: number;
}

/** The caller gives the page a key of company, meeting and date. */
export function useJoinMeeting({
  company,
  meetingId,
  occurrenceId,
  conversationId,
  roomKind = "video",
  callId,
  onJoined,
  onClose,
  releasePreview,
  devices = joinDevices,
  pollMs,
}: JoinMeetingOptions) {
  const { company: openCompany, call, device, session, policyEpoch, setCall } = useWorkspace();
  const consent = useRecordingConsent();
  const [camera, setCamera] = useState(roomKind === "video");
  const [muted, setMuted] = useState(false);
  const [withoutMicrophone, setWithoutMicrophone] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [check, setCheck] = useState<JoinCheck | null>(null);
  // The devices were given back. The next check begins with a tap of the person.
  const [needsTest, setNeedsTest] = useState(false);
  const [lobby, setLobby] = useState<MeetingLobby | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [accessError, setAccessError] = useState("");
  const [ended, setEnded] = useState("");
  const [closing, setClosing] = useState(false);
  const [handoff, setHandoff] = useState(false);
  const [limited, setLimited] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [waitingSince, setWaitingSince] = useState(0);

  // The person wants to come in: the page joins by itself, once, when it is allowed
  const intent = useRef<Via | null>(null);
  const asking = useRef(false);
  const entering = useRef(false);
  const sequence = useRef(0);
  const reading = useRef(0);
  const lastState = useRef<MeetingLobby["you"]["state"] | undefined>(undefined);
  const alive = useRef(true);
  const started = useRef(callId);
  const isEnded = useRef(false);
  const isClosing = useRef(false);
  const closePending = useRef(false);
  const leaving = useRef(false);
  const [withdrawal] = useState(createLobbyWithdrawal);
  const [auth] = useState(() => ({ token: client.token, endpoint: client.endpoint }));

  const kind: MeetingCallKind = roomKind === "video" && camera ? "video" : "audio";
  const inCall = !!call;
  const scope = `${company}:${session?.user.id}:${device}:${policyEpoch}`;
  const currentScope = useRef("");
  const givePreviewBack = useRef(releasePreview);
  useLayoutEffect(() => {
    givePreviewBack.current = releasePreview;
  });
  useLayoutEffect(() => {
    currentScope.current = openCompany === company && !inCall ? scope : "";
    return () => {
      currentScope.current = "";
    };
  }, [openCompany, company, inCall, scope]);

  const current = useCallback(
    () =>
      alive.current &&
      !isClosing.current &&
      !isEnded.current &&
      !leaving.current &&
      currentScope.current === scope &&
      auth.token === client.token &&
      auth.endpoint === client.endpoint,
    [scope, auth],
  );
  const release = useCallback(async () => {
    devices.release();
    await givePreviewBack.current?.();
  }, [devices]);
  const leave = useCallback(async () => {
    if (auth.token !== client.token || auth.endpoint !== client.endpoint) return;
    await client.request(lobbyPaths.leave(company, meetingId), "POST", { occurrenceId });
  }, [company, meetingId, occurrenceId, auth]);
  const stop = useCallback(
    (message: string) => {
      isEnded.current = true;
      intent.current = null;
      void release();
      setCheck(null);
      setEnded(message);
    },
    [release],
  );

  // Leaving the page takes back the request
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      intent.current = null;
      void release();
      void withdrawal.withdraw(leave).catch(() => undefined);
    };
  }, [withdrawal, leave, release]);

  useEffect(() => {
    if (ended || closing || needsTest || inCall) return;
    let live = true;
    void devices.check(kind).then((result) => {
      if (live && current()) setCheck(result);
    });
    return () => {
      live = false;
    };
  }, [devices, kind, attempt, ended, closing, needsTest, inCall, current]);

  /** The answer, when it is the newest one and still counts. */
  const load = useCallback(
    () =>
      withdrawal.track(async (): Promise<MeetingLobby | undefined> => {
        if (!current() || (reading.current !== 0 && reading.current === sequence.current)) return;
        const mine = ++sequence.current;
        reading.current = mine;
        try {
          const next = parseMeetingLobby(
            await client.request<unknown>(lobbyPaths.view(company, meetingId, occurrenceId)),
          );
          if (!next || next.lobby.occurrenceId !== occurrenceId) throw new Error("The meeting could not be read. Try again.");
          if (mine !== sequence.current) return;
          withdrawal.observe(next.you);
          if (!current()) return;
          const previous = lastState.current;
          const { state } = next.you;
          lastState.current = state;
          setLobby(next);
          setNow(Date.now());
          setWaitingSince((since) => (state === "waiting" ? since || Date.now() : 0));
          setAccessError("");
          const message = terminalLobbyText(next.you);
          if (message) stop(message);
          else if (previous === undefined && state === "waiting") intent.current = "token";
          else if ((previous === "waiting" || previous === "admitted") && (state === "removed" || state === "rejected")) {
            intent.current = null;
            void release();
            setCheck(null);
            setNeedsTest(true);
          }
          return next;
        } catch (e) {
          if (!current() || mine !== sequence.current) return;
          const message = terminalLobbyError(e);
          if (message) stop(message);
          else setAccessError(words(e, "The meeting could not be loaded. Try again."));
        } finally {
          if (reading.current === mine) reading.current = 0;
        }
      }),
    [company, meetingId, occurrenceId, withdrawal, current, stop, release],
  );
  useEffect(() => {
    if (!inCall) void load();
  }, [load, inCall]);

  const enter = (via: Via, media: PrejoinResult | null) =>
    withdrawal.track(async () => {
      if (entering.current || !current() || !media || accessError) return;
      entering.current = true;
      // One wish, one try. After a refusal only a new tap starts again.
      intent.current = null;
      setBusy(true);
      setNotice("");
      try {
        if (!device || !supportsNativeCalls()) throw new Error("This version of the app has no calls. Install the newest one.");
        setCheck(null);
        await release();
        const id =
          started.current ??
          (
            await client.request<{ callId?: string }>(meetingPaths.start(company, meetingId), "POST", {
              occurrenceId,
              callKind: roomKind,
            })
          ).callId;
        if (typeof id !== "string" || !id) throw new Error("The meeting could not be opened. Try again.");
        if (!current()) return;
        started.current = id;
        const connection = await answerNativeCall(
          company,
          device,
          id,
          roomKind,
          { ...media, audioOnly: !camera || media.audioOnly, ...(muted || media.startMuted ? { startMuted: true } : {}) },
          current,
          (status) => (current() ? consent.ask(status) : Promise.resolve("dismissed")),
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
        const elsewhere = canOfferHandoff(codeOf(e));
        setHandoff(elsewhere);
        setNotice(elsewhere ? "" : words(e, "You could not join. Try again."));
        if (!elsewhere) started.current = undefined;
        setCheck(null);
        setNeedsTest(true);
        void load();
      } finally {
        entering.current = false;
        if (alive.current && !isClosing.current) setBusy(false);
      }
    });

  const you = lobby?.you;
  const direct = !!you && canEnterNow(you);
  const enterWhenAllowed = useEffectEvent(() => {
    if (intent.current && direct) void enter(intent.current, joinWith(check, withoutMicrophone));
  });
  useEffect(() => {
    enterWhenAllowed();
  }, [lobby, check, withoutMicrophone, accessError]);

  const waiting = you?.state === "waiting";
  const polls = waiting && you.canRequest && lobby?.pollAfterMs !== 0 && !ended && !closing;
  const pollEvery = pollMs ?? lobby?.pollAfterMs ?? POLL_MS;
  useEffect(() => {
    if (!polls) return;
    const timer = setInterval(() => void load(), pollEvery);
    return () => clearInterval(timer);
  }, [polls, load, pollEvery]);

  const retryIn = you?.retryAt ? Math.max(0, Math.ceil((Date.parse(you.retryAt) - now) / 1000)) : 0;
  const ticks = !ended && (waiting || retryIn > 0);
  useEffect(() => {
    if (!ticks) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticks]);

  const testAgain = () => {
    setNotice("");
    setCheck(null);
    setNeedsTest(false);
    setAttempt((n) => n + 1);
    void load();
  };

  const ask = () =>
    withdrawal.track(async () => {
      if (asking.current || entering.current || !current()) return;
      asking.current = true;
      withdrawal.request();
      ++sequence.current;
      setBusy(true);
      setNotice("");
      try {
        const next = parseMeetingLobby(
          await client.request<unknown>(lobbyPaths.join(company, meetingId), "POST", { occurrenceId }),
        );
        if (next) withdrawal.observe(next.you);
        if (!current()) return;
        if (!next) {
          setNotice("We do not know if the host got your request. Try again.");
          return;
        }
        intent.current = "token";
        lastState.current = next.you.state;
        setLobby(next);
        setNow(Date.now());
        setWaitingSince(next.you.state === "waiting" ? Date.now() : 0);
        setAccessError("");
        const message = terminalLobbyText(next.you);
        if (message) stop(message);
      } catch (e) {
        if (!current()) return;
        const message = terminalLobbyError(e);
        if (message) {
          stop(message);
          return;
        }
        if (codeOf(e) === "lobby_request_limited") {
          // The same code stands for "too soon" and for "five times". Only the first one has a time.
          const view = await load();
          if (!current()) return;
          if (view && !view.you.retryAt) {
            setLimited(true);
            return;
          }
        }
        setNotice(words(e, "You could not ask to join. Try again."));
      } finally {
        asking.current = false;
        if (alive.current && !isClosing.current) setBusy(false);
      }
    });

  /** Joins, or asks the host first. */
  const join = ({ via = "token", noMicrophone = false }: { via?: Via; noMicrophone?: boolean } = {}) => {
    if (noMicrophone) setWithoutMicrophone(true);
    if (retryIn > 0) return;
    if (needsTest) testAgain();
    if (!direct) {
      void ask();
      return;
    }
    // After a new check the page goes on by itself
    intent.current = via;
    if (!needsTest) void enter(via, joinWith(check, withoutMicrophone || noMicrophone));
  };

  async function stopWaiting() {
    intent.current = null;
    leaving.current = true;
    ++sequence.current;
    setBusy(true);
    setNotice("");
    try {
      await withdrawal.withdraw(leave);
    } catch (e) {
      setNotice(words(e, "Your request could not be taken back. Try again."));
    } finally {
      leaving.current = false;
      await load();
      if (alive.current) setBusy(false);
    }
  }

  function close() {
    if (closePending.current) return;
    closePending.current = true;
    isClosing.current = true;
    intent.current = null;
    setClosing(true);
    setBusy(true);
    void release();
    setCheck(null);
    consent.dismiss();
    void withdrawal
      .withdraw(leave)
      .then(onClose, (e: unknown) => {
        if (alive.current) setNotice(words(e, "Your request could not be taken back. Go back once more."));
      })
      .finally(() => {
        closePending.current = false;
        if (alive.current) setBusy(false);
      });
  }

  return {
    camera,
    setCamera: (on: boolean) => {
      setCheck(null);
      setCamera(on);
    },
    muted,
    setMuted,
    /** What the phone allows. null: not known now. */
    check,
    checking: !check && !needsTest && !ended && !closing && !inCall,
    testAgain,
    lobby,
    /** The page could not read the meeting. `retry` reads it again. */
    accessError,
    retry: () => void load(),
    /** Joining works without asking somebody. */
    direct,
    waiting,
    /** The host does not answer for two minutes. */
    longWait: waiting && !!waitingSince && now - waitingSince >= LONG_WAIT_MS,
    /** The host said no, or took the person out of the meeting. */
    turnedAway: you?.state === "rejected" || you?.state === "removed" ? you.state : undefined,
    /** Seconds until the person may ask again. */
    retryIn,
    /** The person asked five times. */
    limited,
    /** Why joining is over for good, "" while it is possible. */
    ended,
    closing,
    /** The person is in this meeting on another device. */
    handoff,
    inCall,
    leaveOtherCall: () => setCall(null),
    /** Why the last step did not work. */
    notice,
    busy,
    join,
    stopWaiting,
    close,
    consent,
  };
}
