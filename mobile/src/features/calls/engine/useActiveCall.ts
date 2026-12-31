// M8-T02.1: the life of a running call: reports, renewal, joining again, moving away, leaving, ending.
// One mount is one place of this person in one call; CallRoom.tsx gives every other place its own mount.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Platform } from "react-native";
import { callDevicePreferences, devicePreferenceScope } from "../../../../../shared/communication/callDevices";
import type { InterruptionController, InterruptionState } from "../../../../../shared/communication/callInterruptions";
import { createCallReporterLifetime } from "../../../../../shared/communication/callLifecycle";
import { callStatusLabel, isLocalMediaError } from "../../../../../shared/communication/callMedia";
import type { CallMediaSession, CallMediaState } from "../../../../../shared/communication/callMediaSession";
import { createRejoinBudget, disconnectMayRejoin, parseCallMeeting, tokenMayPublish } from "../../../../../shared/communication/callPermissions";
import {
  CALL_DISCONNECT_REASON,
  callDropReason,
  bindNativeCallBridge,
  callMovedAway,
  callReconnectMessage,
  createCallReconnector,
  initialCallMediaIntent,
  type CallReconnectEnd,
  type CallReconnector,
} from "../../../../../shared/communication/callReconnect";
import { isSessionCall, retryWhileBusy, supportsPushToTalk } from "../../../../../shared/communication/huddles";
import { conversationDisplayName } from "../../../../../shared/communication/identity";
import { joinedInAnotherTab } from "../../../../../shared/communication/stage";
import { holdCallAudio } from "../../../callAudio";
import { nativeCallBridge } from "../../../callBridge";
import { useNativeCallRoomSetup } from "../../../CallMedia";
import { callMovedSource } from "../../../callMoved";
import { loadNativeDevicePreferences } from "../../../calls/devices/nativeCallMedia";
import { useCallWindow } from "../../../calls/stage/useNativeStage";
import { client } from "../../../client";
import { useFeedback } from "../../../feedback";
import { useMeetingModeration } from "../../../useMeetingModeration";
import type { useCallBreakouts } from "../../meetings/tools/useBreakouts";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { CallConnection } from "../../shell/workspaceTypes";
import { useAudioRoutes } from "../sheets/useAudioRoutes";
import { callReporterFor, disconnectText } from "./callReporting";
import type { CameraFacing } from "./callTypes";
import { stopNativeCall } from "./connectCall";
import { grantPublishSources } from "./publishSources";

// T033: one platform bridge for the app (Telecom, CallKit, expo-network).
const callBridge = nativeCallBridge();

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** M8-T16: what the server allows since the call began, for example after a voice call became a video call. */
export interface ServerRights {
  video: boolean;
  /** undefined: the server did not say. What the token allows counts. */
  sources?: readonly string[];
}
const sameRights = (a: ServerRights, b: ServerRights) =>
  a.video === b.video && a.sources?.join() === b.sources?.join();

/** What a renewed or repeated join replaces: token, address and routes of the room, never the call itself. */
interface Grant {
  reservation: string;
  token: string;
  url: string;
  rtc?: unknown;
  publish?: unknown;
  meeting?: unknown;
  grantId?: string;
  microphone: boolean;
  camera: boolean;
}

export interface ActiveCallOptions {
  connection: CallConnection;
  breakouts: ReturnType<typeof useCallBreakouts>;
  /** T042: hands over what to do when the place could not be followed. */
  setPlaceLost: (lost: () => void) => void;
}

export function useActiveCall({ connection, breakouts, setPlaceLost }: ActiveCallOptions) {
  const w = useWorkspace();
  const callId = connection.call.id;
  const reservation = connection.participant?.reservationId;
  // T031: a call answered through CallKit carries its own company, which is
  // also the company of its reports, renewals and call_moved frames.
  const company = connection.companyId || w.company;
  const [connected, setConnected] = useState(false);
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState("");
  const [facing, setFacing] = useState<CameraFacing>("user");
  // T032.04: the interruption controller, told about the person's own toggles.
  const interruptions = useRef<InterruptionController | null>(null);
  const userChanged = useCallback((device: "microphone" | "camera") => interruptions.current?.userChanged(device), []);
  // T034.04 + T032.04: push-to-talk on keeps the microphone off after an interruption.
  const [pushToTalkOn, setPushToTalkOn] = useState(false);
  // T043: what the person may publish on a stage now, per call (none until
  // the stage panel has read it; the server enforces it).
  const [stageRights, setStageRights] = useState<{ call: string; sources: string[] }>({ call: "", sources: [] });
  const setStageSources = useCallback((sources: string[]) => setStageRights({ call: callId, sources }), [callId]);
  // The connection stays as it is: only the rights inside the room change, and nobody's camera starts by itself.
  const [rights, setRights] = useState<ServerRights>({ video: false });
  const setServerRights = useCallback(
    (next: ServerRights) =>
      // A video call never becomes a voice call again: such an answer is an old one
      setRights((old) => (sameRights(old, next) || (old.video && !next.video) ? old : next)),
    [],
  );
  // T032: remembered devices (camera facing, audio route) per user here.
  const deviceScope = w.session?.user.id ? devicePreferenceScope(client.endpoint ?? "", w.session.user.id) : "";
  const [deviceNotice, setDeviceNotice] = useState("");
  const [interruption, setInterruption] = useState<InterruptionState>({ interrupted: false, background: false, cameraPaused: false, notice: "" });
  useEffect(() => {
    if (!deviceScope) return;
    let live = true;
    void loadNativeDevicePreferences().then(() => {
      const remembered = callDevicePreferences.get(deviceScope).facing;
      if (live && remembered) setFacing(remembered);
    });
    return () => {
      live = false;
    };
  }, [deviceScope]);

  // T029: media supervision; "Connected" needs remote media, and a media
  // path that never connects is an actionable failure (QA-029-02).
  const media = useNativeCallRoomSetup(connection.call.kind, connection.rtc);
  const mediaControl = useRef<CallMediaSession | undefined>(undefined);
  const [mediaState, setMediaState] = useState<CallMediaState>({
    connected: false,
    remoteMedia: false,
    reconnecting: false,
    failure: "",
    notice: "",
  });
  // Read by the room's events: on a slow phone they come before the next drawing.
  const wasReconnecting = useRef(false);
  const linkLostAt = useRef<number | undefined>(undefined);
  // The media session keeps the first function it gets, so this one never changes.
  const onMediaState = useCallback((next: CallMediaState) => {
    // An error from before a reconnect says nothing about the call now.
    if (wasReconnecting.current && !next.reconnecting) setError("");
    wasReconnecting.current = next.reconnecting;
    linkLostAt.current = next.reconnecting ? (linkLostAt.current ?? Date.now()) : undefined;
    setMediaState(next);
  }, []);

  useEffect(() => {
    // T041: the call holds the audio; voice notes neither play nor record.
    void holdCallAudio();
    return () => stopNativeCall(callId);
  }, [callId]);

  const feedback = useFeedback();
  const left = useRef("");
  const closing = useRef(false);
  // T028: one reporter per reservation; leaving (any way) is reported once.
  const reporter = useMemo(() => callReporterFor(company, connection), [company, connection]);
  const [lifetime] = useState(createCallReporterLifetime);
  useEffect(() => {
    lifetime.mount(reporter);
    // A call cleared elsewhere (sign-out, company switch) reports app_closed;
    // the shared lifetime defers it so a remount is not a leave.
    return () => lifetime.unmount(reporter);
  }, [lifetime, reporter]);

  // T033: a provider drop renews the grant on the same reservation (same
  // reporter and sequence); the renewed grant only replaces token, URL and
  // relay routes of the room. handed_off ends the call here quietly.
  const [grant, setGrant] = useState<Grant | null>(null);
  const [mediaIntent] = useState(() => ({
    ...initialCallMediaIntent(),
    microphone: breakouts.startWith?.audio ?? !connection.prejoin?.startMuted,
  }));
  const [renewing, setRenewing] = useState(false);
  // While a renewal is on its way the room must not connect: LiveKitRoom
  // connects again on every render, and the old grant is still valid until the
  // renewal commits. The ref is read by the room's event handlers. Both name
  // the connection that waits, so another one never waits for it.
  const [awaiting, setAwaiting] = useState<CallConnection | null>(null);
  const awaitingRef = useRef<CallConnection | null>(null);
  const awaitGrant = useCallback(
    (waiting: boolean) => {
      awaitingRef.current = waiting ? connection : null;
      setAwaiting(awaitingRef.current);
    },
    [connection],
  );
  const [reconnectEnd, setReconnectEnd] = useState<CallReconnectEnd | null>(null);
  const reconnectEndRef = useRef<CallReconnectEnd | null>(null);
  const everConnected = useRef(false);
  // T039: joining again with a fresh token when the server no longer accepts
  // the one in use (a host restricted the person after it was issued); a few
  // times a minute at most.
  const [rejoinBudget] = useState(() => createRejoinBudget());
  const rejoining = useRef(false);

  // What handlers that outlive one render read. Set before any effect or event runs.
  const now = useRef<{ failed: boolean; pushToTalk: boolean; leave: () => void; onEnd: (end: CallReconnectEnd) => void }>({
    failed: false,
    pushToTalk: false,
    leave: () => {},
    onEnd: () => {},
  });
  // T030: a hang-up from the OS call surface leaves like the Leave button.
  // Stable, so the native session binding is not rebuilt on every render.
  // After a handoff the OS call is already over; the "moved" text stays until closed.
  const hangUp = useCallback(() => {
    if (!reconnectEndRef.current) now.current.leave();
  }, []);

  /** The fresh connection sends what this phone was sending: a muted
   * microphone stays muted, push-to-talk opens nothing by itself. */
  const applyGrant = useCallback(
    (next: CallConnection, to: string, rtc: unknown) =>
      setGrant({
        reservation: to,
        token: next.token,
        url: next.url,
        rtc,
        publish: next.publish ?? (next.meeting ? undefined : connection.publish),
        meeting: next.meeting ?? connection.meeting,
        grantId: next.grantId,
        microphone: mediaIntent.microphone && !now.current.pushToTalk,
        camera: mediaIntent.camera,
      }),
    [connection, mediaIntent],
  );

  // Created per mount (a remount gets a fresh one, never a disposed one) and
  // read by the room handlers through the ref.
  const reconnectorRef = useRef<CallReconnector | undefined>(undefined);
  useEffect(() => {
    awaitingRef.current = null;
    const deviceId = connection.deviceId;
    if (!company || !deviceId || !reservation) return undefined;
    const created = createCallReconnector<CallConnection>({
      callId,
      renew: (cause) =>
        // T030: a call request: the app going to the background (a locked
        // phone during a drop) does not cancel it, and a 403/404 ends this
        // call without resetting the company scope.
        client.requestCall<CallConnection>(`/companies/${company}/calls/${callId}/renew`, "POST", { deviceId, reservationId: reservation, cause }),
      onGrant: (next) => {
        applyGrant(next, reservation, next.rtc);
        awaitGrant(false);
      },
      onEnd: (end) => now.current.onEnd(end),
      onDrop: () => {
        setRenewing(true);
        void reporter?.report("reconnecting", "network_lost");
      },
      errorInfo: (e) => {
        const error = e as { status?: unknown; code?: unknown } | null;
        return {
          status: typeof error?.status === "number" ? error.status : undefined,
          code: typeof error?.code === "string" ? error.code : undefined,
        };
      },
      bridge: callBridge,
    });
    reconnectorRef.current = created;
    const unbind = bindNativeCallBridge(callBridge, created);
    return () => {
      unbind();
      created.dispose();
      if (reconnectorRef.current === created) reconnectorRef.current = undefined;
    };
  }, [company, connection, callId, reservation, reporter, awaitGrant, applyGrant]);
  // T033: the call moved to another of the person's devices (realtime
  // call_moved): end quietly at once instead of reconnecting.
  useEffect(() => {
    if (!company || !connection.deviceId) return undefined;
    const own = { callId, deviceId: connection.deviceId, deviceEpoch: connection.participant?.deviceEpoch };
    return callMovedSource(company)((frame) => {
      if (!callMovedAway(frame, own) || closing.current) return;
      const reconnector = reconnectorRef.current;
      if (reconnector) reconnector.movedAway();
      else {
        callBridge.reportHandedOff(own.callId);
        now.current.onEnd("handed_off");
      }
    });
  }, [company, connection, callId]);

  const renewed = grant && grant.reservation === (reservation ?? "") ? grant : null;
  const renewedMedia = useNativeCallRoomSetup(connection.call.kind, renewed?.rtc ?? connection.rtc);
  const meeting = parseCallMeeting(renewed?.meeting ?? connection.meeting);
  const moderation = useMeetingModeration(meeting ? company : "", meeting?.meetingId ?? "", meeting?.occurrenceId ?? "");
  const occurrenceId = meeting?.occurrenceId;
  const meetingEnded = !!moderation.state?.ended;
  const setWorkspaceCall = w.setCall;
  useEffect(() => {
    if (!occurrenceId || !meetingEnded || closing.current) return;
    closing.current = true;
    reporter?.stop();
    setWorkspaceCall(null);
  }, [occurrenceId, meetingEnded, reporter, setWorkspaceCall]);

  // T041.01: full screen or mini-player, and the stage view, for this call.
  const callWindow = useCallWindow(callId);
  const video = connection.call.kind === "video" || rights.video;
  // One owner of the sound for the whole call, also while it is small. The Sound sheet reads it from here.
  const sound = useAudioRoutes({ callId, kind: video ? "video" : connection.call.kind, scope: deviceScope, onNotice: setDeviceNotice });
  const chat = w.conversations.find((item) => item.id === connection.call.conversationId);
  const name = chat ? conversationDisplayName(chat, w.work?.people ?? []) : "Workspace";
  const session = isSessionCall(connection.call);
  // T034: only managers end a session for everyone (the server says so in
  // canEnd); its first joiner does not own it.
  const canEnd = meeting
    ? !!moderation.state?.me.canEndForAll
    : (connection.canEnd ?? (!session && !!connection.call.createdBy && connection.call.createdBy === w.session?.user.id));
  const onStage = !!connection.call.stage;
  const stageSources = stageRights.call === callId ? stageRights.sources : [];
  const listening = onStage && !stageSources.includes("microphone");
  // T039: one moderated list (the server narrows both the same way): what the
  // grant may publish now, and the meeting the call belongs to.
  const sources = grantPublishSources(renewed ?? connection);
  const allowed = meeting ? sources : (rights.sources ?? sources);
  const publish = onStage ? { sources: stageSources } : allowed ? { sources: allowed } : undefined;

  const leave = (reason: "user_left" | "disconnected" = "user_left") => {
    closing.current = true;
    reconnectorRef.current?.dispose();
    left.current = callId;
    void reporter?.report("left", reason);
    w.setCall(null);
  };
  // T041: why the call went away by itself, once it finally leaves.
  const notifyDisconnected = (reason: unknown) => {
    const text = disconnectText(name, reason);
    if (!feedback(text, "warning")) w.setError(text);
  };
  // T039: a token the server no longer accepts: a fresh one for this device
  // (the same reservation), in place like a T033 renewal.
  // T043: the same mechanism for a stage, whose role change ends a
  // connection the same way; a stage join waits out a busy stage.
  const tryRejoin = (reason?: number) => {
    const deviceId = connection.deviceId || w.device;
    if ((!meeting && !onStage) || !company || !deviceId || closing.current || !disconnectMayRejoin(reason) || !rejoinBudget.take()) return false;
    rejoining.current = true;
    awaitGrant(true);
    setConnected(false);
    const grantId = renewed?.grantId ?? connection.grantId;
    const path = `/companies/${company}/calls/${callId}/token`;
    const fetchToken = onStage
      ? retryWhileBusy(() =>
          client.requestCall<CallConnection>(path, "POST", { deviceId, lifecycleReports: true, stage: true, ...(grantId ? { rejoinOf: grantId } : {}) }),
        )
      : client.requestCall<CallConnection>(path, "POST", { deviceId, lifecycleReports: true });
    void fetchToken
      .then((next) => {
        if (closing.current) return;
        if (next.participant?.reservationId !== reservation) {
          // T043: a new reservation (the old one lapsed). Reports name the
          // reservation, and the old one is already over.
          rejoining.current = false;
          awaitGrant(false);
          reporter?.stop();
          w.setCall({ ...connection, ...next });
          return;
        }
        applyGrant(next, reservation ?? "", next.rtc ?? connection.rtc);
        awaitGrant(false);
      })
      .catch((e: unknown) => {
        rejoining.current = false;
        awaitGrant(false);
        if (closing.current) return;
        // T043: another client with this registration has the place. Both
        // hold one reservation, so a leave reported here would end the other.
        if (joinedInAnotherTab(e)) reporter?.stop();
        leave("disconnected");
        w.setError(e instanceof Error ? e.message : "The call could not be joined again.");
      });
    return true;
  };
  const onEnd = (end: CallReconnectEnd) => {
    setRenewing(false);
    if (end === "handed_off") {
      reconnectEndRef.current = end;
      reporter?.stop();
      // The bridge ended this call in Telecom or CallKit; what is left of its
      // audio (LiveKit's session, the foreground service) ends too.
      stopNativeCall(callId);
      setReconnectEnd(end);
      return;
    }
    // T042: a renewal refused because the person was moved: follow them.
    if (connection.place) {
      void breakouts.disconnected(connection.token);
      return;
    }
    leave("disconnected");
    // T041: the renewal could not bring the call back: say so, full screen
    // or minimized.
    notifyDisconnected(undefined);
  };
  useLayoutEffect(() => {
    now.current = { failed: !!mediaState.failure, pushToTalk: pushToTalkOn, leave: () => leave(), onEnd };
    // T042: the place could not be followed, or the room ended without a move.
    setPlaceLost(() => {
      leave("disconnected");
      notifyDisconnected(undefined);
    });
  });

  /** Ends the call for everyone. A meeting ends only after `ask` answered true. */
  async function end(ask: () => Promise<boolean>) {
    if (ending) return;
    setEnding(true);
    setError("");
    try {
      if (meeting) {
        const confirmed = await ask();
        if (!confirmed || closing.current) return;
        if (await moderation.run("end-for-all", "end_for_all")) {
          reporter?.stop();
          leave();
        }
        return;
      }
      await client.request(`/companies/${company}/calls/${callId}/end`, "POST", {
        expectedVersion: connection.call.version,
      });
      reporter?.stop();
      leave();
    } catch (e) {
      setError(message(e));
    } finally {
      setEnding(false);
    }
  }

  const onConnected = () => {
    setConnected(true);
    rejoining.current = false;
    everConnected.current = true;
    setRenewing(false);
    reconnectorRef.current?.connected();
  };
  // @livekit/react-native types the handler without arguments; the
  // shared useLiveKitRoom passes the provider's DisconnectReason.
  const onDisconnected = (...args: unknown[]) => {
    const reason = callDropReason(typeof args[0] === "number" ? args[0] : undefined, wasReconnecting.current);
    // A failed join stays on screen with its explanation until Leave.
    if (now.current.failed || reconnectEndRef.current || closing.current || awaitingRef.current || left.current === callId) return;
    // T042: a move is under way; in a breakout room the place decides
    // (a refused token, a move, or the end of the rooms).
    if (breakouts.joining()) return;
    if (connection.place?.place === "room") {
      void breakouts.disconnected(connection.token, reason);
      return;
    }
    // T043: on a stage the token path comes first: it re-admits a
    // lapsed seat (a new reservation) and never evicts another tab of
    // this device (rejoinOf), which a renewal of the device would.
    if (onStage && tryRejoin(reason)) return;
    // T033: after a connection, a provider drop renews the grant.
    const reconnector = reconnectorRef.current;
    if (everConnected.current && reconnector && reconnector.dropped(reason, linkLostAt.current) === "renew") {
      awaitGrant(true);
      return;
    }
    // T039: a token the server no longer accepts: join again first.
    if (tryRejoin(reason)) return;
    // T042: in a meeting the person may have been moved.
    if (connection.place) {
      void breakouts.disconnected(connection.token, reason);
      return;
    }
    leave("disconnected");
    // The call screen or card goes away: say why (T041).
    notifyDisconnected(reason);
  };
  const onError = (e: Error) => {
    if (awaitingRef.current || breakouts.joining()) return;
    // T039: no failed-join screen while joining again, nor for a token
    // refused as outdated (the disconnect joins again).
    if (rejoining.current || ((meeting || onStage) && /call_token_outdated|call_seat_lapsed/.test(e.message))) return;
    const reconnector = reconnectorRef.current;
    // A microphone or camera that cannot be opened is not a failed join.
    if (reconnector?.state === "rejoining" && !isLocalMediaError(e)) {
      if (reconnector.dropped(CALL_DISCONNECT_REASON.JOIN_FAILURE) === "renew") awaitGrant(true);
      return;
    }
    mediaControl.current?.connectError(e);
    setError(e.message);
  };
  // LiveKitRoom connects again for a new handler, and that stops a repair of the
  // link that is under way. So it gets one function for the whole call.
  const latestError = useRef(onError);
  useLayoutEffect(() => {
    latestError.current = onError;
  });
  const onRoomError = useCallback((e: Error) => latestError.current(e), []);

  // The phone knows at once that it has no internet, the link only after some
  // seconds. "Wi-Fi without internet" does not count: the call may still run.
  const { strip } = useConnection();
  const phoneOffline = !strip?.server && (strip?.state === "off" || strip?.state === "noSignal");
  const reconnecting = mediaState.reconnecting || renewing || (connected && phoneOffline);

  const mayUseMicrophone = !onStage && tokenMayPublish(sources, "microphone");
  const mayUseCamera = !onStage && tokenMayPublish(sources, "camera");
  const startMicrophone = renewed ? renewed.microphone : (breakouts.startWith?.audio ?? !connection.prejoin?.startMuted);
  const startCamera = renewed ? renewed.camera : !!breakouts.startWith?.video;
  // A failed join and a call moved to another device (T033) need the full
  // screen: their explanation and Leave.
  const minimized = callWindow.minimized && !mediaState.failure && !reconnectEnd;

  /** For screens, through useCallRoom(). */
  const state = {
    connection,
    company,
    name,
    video,
    /** T034: a huddle or voice room. It rings nobody. */
    session,
    /** T043: a stage. Most people only listen. */
    onStage,
    listening,
    setStageSources,
    /** M8-T16: the server told new rights for this call. */
    setServerRights,
    /** Where the call plays. */
    sound,
    meeting,
    moderation,
    breakouts,
    publish,
    connected: connected && !renewing && !reconnectEnd,
    reconnecting,
    status: reconnectEnd
      ? callReconnectMessage(reconnectEnd)
      : callStatusLabel({
          failed: !!mediaState.failure,
          reconnecting,
          ringing: false,
          remoteMedia: mediaState.remoteMedia,
        }),
    reconnectEnd,
    media: mediaState,
    interruption,
    error,
    /** What happened to the sound or the camera of this phone. */
    deviceNotice,
    setDeviceNotice,
    deviceScope,
    facing,
    setFacing,
    userChanged,
    /** Push to talk can be offered. */
    pushToTalk: session && !onStage && supportsPushToTalk(Platform.OS),
    pushToTalkOn,
    setPushToTalkOn,
    window: callWindow,
    minimized,
    leave: () => leave(),
    canEnd: canEnd && !reconnectEnd,
    ending,
    end,
  };
  return {
    state,
    /** For LiveKitRoom. */
    room: {
      token: renewed?.token ?? connection.token,
      serverUrl: renewed?.url ?? connection.url,
      // A failed join disconnects the room (T029, QA-029-02), as on the web;
      // so does a handoff to another device (T033).
      connect: !mediaState.failure && !reconnectEnd && awaiting !== connection,
      // T039: never a source the token may not publish (a muted person
      // joins muted).
      // T043: on a stage nothing is published until the person turns it on.
      // T042: after a move, the microphone as it was.
      audio: mayUseMicrophone && startMicrophone,
      // Audio first (T029.03): the camera follows the microphone. A renewal
      // restores a camera that was on, with the same facing.
      video: mayUseCamera && startCamera ? { facingMode: facing } : false,
      options: media.options,
      // T033: a renewed grant brings fresh relay credentials.
      connectOptions: renewedMedia.connectOptions,
      onConnected,
      onDisconnected,
      onError: onRoomError,
    },
    /** For the helpers inside the room. */
    helpers: {
      joined: connected,
      // T039: a camera the grant may not publish is never switched on.
      // T043: on a stage the camera, too, waits for the person's own click.
      // T042: a camera that was off before a move stays off.
      audioOnly: !mayUseCamera || !!connection.prejoin?.audioOnly || breakouts.startWith?.video === false,
      rtc: media.rtc,
      reporter,
      onMediaState,
      mediaControl,
      interruptions,
      setInterruption,
      // A listener's microphone never comes back after an interruption.
      keepMicrophoneOff: pushToTalkOn || listening,
      mediaIntent,
      hangUp,
    },
  };
}
