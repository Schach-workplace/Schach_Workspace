import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { FlatList, Modal, NativeModules, Platform, Pressable as NativePressable } from "react-native";
import { Pressable, Text, TextInput, Box } from "./GluestackUI";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Crypto from "expo-crypto";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import {
  AudioSession,
  LiveKitRoom,
  useLocalParticipant,
  useRoomContext,
} from "@livekit/react-native";
import { Track } from "livekit-client";
import { client } from "./client";
import { nativePrejoin } from "./callPrejoin";
import { NativeCallMediaMonitor, useNativeCallRoomSetup } from "./CallMedia";
import { NativeCallStage } from "./calls/devices/NativeCallStage";
import { NativeShareControl } from "./calls/devices/NativeShareControl";
import { NativeAudioRoutes } from "./calls/devices/NativeAudioRoutes";
import { NativeCallInterruptions } from "./calls/devices/NativeCallInterruptions";
import { loadNativeDevicePreferences } from "./calls/devices/nativeCallMedia";
import { callDevicePreferences, devicePreferenceScope } from "../../shared/communication/callDevices";
import type { InterruptionController, InterruptionState } from "../../shared/communication/callInterruptions";
import { callStatusLabel, type PrejoinResult } from "../../shared/communication/callMedia";
import type { CallMediaSession, CallMediaState } from "../../shared/communication/callMediaSession";
import { useCommunicationReadiness } from "./communicationReadiness";
import { featureUnavailableMessage } from "../../shared/communication/readiness";
import {
  CALL_GONE_CODES,
  bindCallLifecycleRoom,
  callReporterForConnection,
  createCallReporterLifetime,
  type CallReporter,
} from "../../shared/communication/callLifecycle";
import {
  huddleBadge,
  huddleTitle,
  isSessionCall,
  retryWhileBusy,
  rosterSummary,
  supportsPushToTalk,
  type HuddleState,
} from "../../shared/communication/huddles";
import { joinNativeHuddle, useHuddle } from "./huddle";
import { NativeStagePanel, NativeWebinar } from "./StagePanel";
import { createStageRejoins, joinedInAnotherTab } from "../../shared/communication/stage";
import { usePushToTalk } from "./pushToTalk";
import { nativeMicrophoneSwitch } from "./calls/devices/microphoneSwitch";
import {
  useWorkspace,
  type CallConnection,
  type Conversation,
} from "./Workspace";
import { copy as copyStyle } from "./copy";
import { Action, PersonAvatar, Sheet, ui } from "./ConnectUI";
import { CallIconButton } from "./ConnectPresentation";
import { beginNativeCallAudio, endNativeCallAudio } from "./callsNative/activeCall";
import { NativeCallSession, TelecomAudioRoutes } from "./callsNative/NativeCallSession";
import { conversationName } from "./ConnectList";
import {
  EmptyState,
  ScreenHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
import { colors, metrics, space } from "./mobileTheme";
import micIcon from "../assets/tabs/mic.png";
import micOffIcon from "../assets/tabs/mic-off.png";
import videoIcon from "../assets/tabs/video.png";
import videoOffIcon from "../assets/tabs/video-off.png";
import leaveIcon from "../assets/tabs/log-out.png";
import endIcon from "../assets/tabs/phone-off.png";
import switchCameraIcon from "../assets/tabs/switch-camera.png";

export type CallKind = "audio" | "video";

/**
 * A call start that has not completed. Its target path and body are frozen
 * when it is first created: a retry re-sends exactly the original kind,
 * conversation and retry key, never the user's current selection.
 */
export interface PendingCall {
  readonly scope: string;
  readonly conversationId: string;
  readonly kind: CallKind;
  readonly path: string;
  readonly body: Readonly<{ kind: CallKind; retryKey: string }>;
  readonly id?: string;
}

/** Company/session/access scope a pending attempt belongs to. */
export function callScope(
  endpoint: string,
  companyId: string,
  userId: string,
  policyEpoch: number,
) {
  return [endpoint, companyId, userId, policyEpoch].join("|");
}

export function createPendingCall(
  scope: string,
  companyId: string,
  conversationId: string,
  kind: CallKind,
  retryKey: string,
): PendingCall {
  return Object.freeze({
    scope,
    conversationId,
    kind,
    path: `/companies/${companyId}/conversations/${conversationId}/calls`,
    body: Object.freeze({ kind, retryKey }),
  });
}

/** The pending attempt that is still valid for the current company/session. */
export function pendingInScope(pending: PendingCall | null, scope: string) {
  return pending && pending.scope === scope ? pending : null;
}

export type CallStartPlan =
  | { type: "new" }
  | { type: "retry"; attempt: PendingCall }
  | { type: "conflict"; attempt: PendingCall };

/**
 * Decides what a tap on "Audio call" / "Video call" does. A pending attempt is
 * only reused for the same conversation and kind; any other request must be
 * resolved explicitly (retry the original or discard it).
 */
export function planCallStart(
  pending: PendingCall | null,
  scope: string,
  conversationId: string,
  kind: CallKind,
): CallStartPlan {
  const current = pendingInScope(pending, scope);
  if (!current) return { type: "new" };
  if (current.conversationId === conversationId && current.kind === kind)
    return { type: "retry", attempt: current };
  return { type: "conflict", attempt: current };
}


function stopNativeCall() {
  endNativeCallAudio();
  void AudioSession.stopAudioSession();
  if (Platform.OS === "android") NativeModules.SchachCallService?.stop();
}

/**
 * T029.02: the native prejoin check (microphone and camera permission,
 * camera presence, network); a blocking result throws its explanation. A
 * denied or missing camera does not throw: the call joins audio only with a
 * warning.
 */
export async function requestCallPermissions(kind: string) {
  const check = await nativePrejoin(kind);
  if (!check.ok) throw new Error(check.blocking);
  return check;
}

export async function connectNativeCall(
  company: string,
  deviceId: string,
  id: string,
  kind: string,
  // true: the caller already checked (older call sites); or the check itself.
  checked: boolean | PrejoinResult = false,
  // T030: the native answer's own scope (company and person still current).
  // Given, a read-generation change (the app backgrounded) does not abort
  // the join; without it the generation decides, as before.
  isCurrent?: () => boolean,
  // T043: the session is a stage; this build joins it muted.
  stage = false,
) {
  const { token, endpoint } = client;
  // The system permission prompt can background the app and invalidate the
  // read generation while keeping the same authenticated account.
  let prejoin: PrejoinResult =
    checked === true ? { ok: true, blocking: "", audioOnly: false, warning: "" } : checked || (await requestCallPermissions(kind));
  if (!token || token !== client.token || endpoint !== client.endpoint)
    throw new Error("The account changed during call setup.");
  const generation = client.generation;
  const check = () => {
    const current = isCurrent ? isCurrent() : generation === client.generation;
    if (!current || token !== client.token || endpoint !== client.endpoint)
      throw new Error("Company or session changed during call setup.");
  };
  try {
    // T030: a call request (contextual 403/404, not cancelled by the read
    // generation, bounded by its own timeout). A 403/404 here throws to the
    // caller (the catch below stops the native call first); it is not a
    // change of company access, so no global scope reset runs.
    const connection = await client.requestCall<CallConnection>(
      `/companies/${company}/calls/${id}/token`, "POST", { deviceId, lifecycleReports: true, ...(stage ? { stage: true } : {}) },
    );
    // T030: a check passed in ran before /answer and never runs again after
    // it; a call that turns out to be video then joins audio only.
    if (connection.call.kind !== kind)
      prejoin = typeof checked === "object" ? { ...prejoin, audioOnly: true } : await requestCallPermissions(connection.call.kind);
    check();
    // T030.03: Android Telecom owns audio focus and routing when it accepts
    // the call; otherwise the previous foreground service and AudioSession.
    const telecom = Platform.OS === "android" &&
      (await beginNativeCallAudio(company, id, connection.call.kind, !!connection.call.createdBy && connection.call.createdBy === client.userId));
    if (Platform.OS === "android" && !telecom) {
      if (!NativeModules.SchachCallService)
        throw new Error("Install the current native development build to use calling.");
      await NativeModules.SchachCallService.start();
    }
    if (!telecom) {
      await AudioSession.configureAudio({ ios: { defaultOutput: "earpiece" } });
      await AudioSession.startAudioSession();
    }
    check();
    // The token took this device's answer reservation (T028); reports name it.
    return { ...connection, deviceId, prejoin: { audioOnly: prejoin.audioOnly, warning: prejoin.warning } };
  } catch (e) {
    stopNativeCall();
    throw e;
  }
}

export async function startNativeChatCall(company: string, conversation: string, device: string, kind: CallKind, retryKey: string, isCurrent: () => boolean) {
  const { token, endpoint } = client;
  if (Platform.OS === "android" && !NativeModules.SchachCallService)
    throw new Error("Install the current native development build to use calling.");
  const check = await requestCallPermissions(kind);
  if (!isCurrent() || !token || token !== client.token || endpoint !== client.endpoint)
    throw new Error("The account changed during call setup.");
  const attempt = createPendingCall("", company, conversation, kind, retryKey);
  const { id } = await client.request<{ id: string }>(attempt.path, "POST", attempt.body);
  if (!isCurrent()) throw new Error("The conversation changed during call setup.");
  return connectNativeCall(company, device, id, kind, check);
}

function message(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

type CameraFacing = "user" | "environment";

function CallControls({ listening = false, video, callId, kind, publish, scope, onNotice, onUserChanged, pushToTalk = false, onPushToTalk, connected, canEnd, ending, facing, onFacingChange, leave, end }: {
  /** T043: a stage listener publishes nothing and gets no capture controls. */
  listening?: boolean;
  video: boolean;
  callId: string;
  kind: string;
  /** T032: the grant's publish block. */
  publish?: unknown;
  /** T032: where remembered devices are kept (server and user). */
  scope: string;
  onNotice: (text: string) => void;
  /** T032.04: the person toggled the microphone or camera (an interruption does not undo it). */
  onUserChanged?: (device: "microphone" | "camera") => void;
  /** T034.04: a huddle or voice room on a platform with push-to-talk. */
  pushToTalk?: boolean;
  /** Push-to-talk was turned on or off (the interruption controller keeps the microphone off). */
  onPushToTalk?: (enabled: boolean) => void;
  connected: boolean;
  canEnd: boolean;
  ending: boolean;
  facing: CameraFacing;
  onFacingChange: (facing: CameraFacing) => void;
  leave: () => void;
  end: () => void;
}) {
  const w = useWorkspace();
  const {
    localParticipant,
    isMicrophoneEnabled,
    isCameraEnabled,
    lastMicrophoneError,
    lastCameraError,
  } = useLocalParticipant();
  const [toggling, setToggling] = useState<"" | "microphone" | "camera" | "switch">("");
  const [problem, setProblem] = useState("");
  // T032 + T034 (batch 2): one microphone switch for the button and
  // push-to-talk; with push-to-talk on, the hold button replaces the
  // microphone button (one microphone control at a time).
  const userChanged = useRef(onUserChanged);
  userChanged.current = onUserChanged;
  const microphone = useMemo(
    () => nativeMicrophoneSwitch(localParticipant, () => userChanged.current?.("microphone")),
    [localParticipant],
  );
  const ptt = usePushToTalk(microphone, pushToTalk);
  const pttOn = !!ptt?.enabled;
  useEffect(() => onPushToTalk?.(pttOn), [pttOn, onPushToTalk]);
  useEffect(() => () => onPushToTalk?.(false), [onPushToTalk]);
  async function toggle(device: "microphone" | "camera") {
    setToggling(device);
    setProblem("");
    try {
      if (device === "microphone") await microphone.setMicrophoneEnabled(!isMicrophoneEnabled);
      else {
        onUserChanged?.(device);
        await localParticipant.setCameraEnabled(!isCameraEnabled, { facingMode: facing });
      }
    } catch (e) {
      const text = `Could not change the ${device}: ${message(e)}`;
      setProblem(text);
      w.setError(text);
    } finally {
      setToggling("");
    }
  }
  const camera = video ? localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack : undefined;
  async function switchCamera() {
    if (!camera || !isCameraEnabled || toggling) return;
    const next = facing === "user" ? "environment" : "user";
    setToggling("switch");
    setProblem("");
    try {
      await camera.restartTrack({ facingMode: next });
      onFacingChange(next);
      // T032.01: the chosen camera is remembered for the next call.
      if (scope) callDevicePreferences.set(scope, { facing: next });
    } catch (e) {
      const text = `Could not switch cameras: ${message(e)}`;
      setProblem(text);
      w.setError(text);
    } finally {
      setToggling("");
    }
  }
  const deviceError =
    problem ||
    (lastMicrophoneError && `Microphone: ${lastMicrophoneError.message}`) ||
    (lastCameraError && `Camera: ${lastCameraError.message}`) ||
    "";
  return (
    <>
      {!!deviceError && (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
          style={callStyles.callError}
        >
          {deviceError}
        </Text>
      )}
      {/* T032.02/.03: grant-aware share with an always-visible stop. */}
      {video && !listening && <NativeShareControl kind={kind} publish={publish} connected={connected} />}
      <Box accessibilityLabel="Active call controls" style={callStyles.callTools}>
        {w.foreground && !listening && (
          <>
            {pttOn && ptt ? (
              <NativePressable
                accessibilityRole="button"
                accessibilityLabel="Hold to talk"
                accessibilityState={{ selected: ptt.talking }}
                testID="call-hold-to-talk"
                onPressIn={() => void ptt.press()}
                onPressOut={() => void ptt.release()}
                style={[callStyles.holdToTalk, ptt.talking && callStyles.holdToTalkActive]}
              >
                <Text style={callStyles.holdToTalkText}>{ptt.talking ? "Talking…" : "Hold to talk"}</Text>
              </NativePressable>
            ) : (
              <CallIconButton
                disabled={!!toggling}
                label={isMicrophoneEnabled ? "Mute microphone" : "Unmute microphone"}
                icon={isMicrophoneEnabled ? micIcon : micOffIcon}
                tone={isMicrophoneEnabled ? "inCall" : "off"}
                testID="call-microphone"
                onPress={() => void toggle("microphone")}
              />
            )}
            {ptt && (
              <Action
                title={pttOn ? "Push to talk: on" : "Push to talk: off"}
                accessibilityLabel="Push to talk"
                selected={pttOn}
                onPress={() => void ptt.setEnabled(!pttOn)}
              />
            )}
            {video && (
              <>
                <CallIconButton
                  disabled={!!toggling}
                  label={isCameraEnabled ? "Stop camera" : "Start camera"}
                  icon={isCameraEnabled ? videoIcon : videoOffIcon}
                  tone={isCameraEnabled ? "inCall" : "off"}
                  testID="call-camera"
                  onPress={() => void toggle("camera")}
                />
                <CallIconButton
                  disabled={!camera || !isCameraEnabled || !!toggling}
                  label={facing === "user" ? "Switch to rear camera" : "Switch to front camera"}
                  icon={switchCameraIcon}
                  tone="inCall"
                  testID="call-switch-camera"
                  onPress={() => void switchCamera()}
                />
              </>
            )}
          </>
        )}
        {/* T032.01/.04: speaker, earpiece, headset and Bluetooth. Mounted for
            the whole call so headset changes are followed in the background;
            the buttons show in the foreground only. T030: when Android
            Telecom owns the call's audio, Telecom's endpoints replace them
            (one route owner). */}
        <TelecomAudioRoutes
          callId={callId}
          visible={w.foreground}
          fallback={<NativeAudioRoutes callId={callId} kind={kind} scope={scope} onNotice={onNotice} visible={w.foreground} />}
        />
        <CallIconButton
          label="Leave call"
          icon={canEnd ? leaveIcon : endIcon}
          tone={canEnd ? "inCall" : "danger"}
          onPress={leave}
        />
        {canEnd && (
          <CallIconButton
            label={ending ? "Ending call…" : "End call for everyone"}
            icon={endIcon}
            tone="danger"
            disabled={ending}
            onPress={end}
          />
        )}
      </Box>
    </>
  );
}

const isGone = (e: unknown) => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" && CALL_GONE_CODES.includes(code);
};

/** The participant reporter for this device's answer reservation (T028). */
export function callReporterFor(company: string, connection: CallConnection | null) {
  if (!company) return undefined;
  return callReporterForConnection(
    connection,
    (callId, body) => client.request(`/companies/${company}/calls/${callId}/participant`, "POST", body),
    isGone,
  );
}

/** Binds the LiveKit room of this call to the shared lifecycle reporter. */
function LifecycleEvents({ reporter }: { reporter: CallReporter }) {
  const room = useRoomContext();
  useEffect(() => bindCallLifecycleRoom(room, reporter), [room, reporter]);
  return null;
}

/** The room's huddle or voice room: title, occupied badge, roster and join. */
function HuddleCard({
  state,
  nameOf,
  disabled,
  onJoin,
}: {
  state: HuddleState | null;
  nameOf: (userId: string) => string;
  disabled: boolean;
  onJoin: () => void;
}) {
  if (!state) return null;
  const session = state.session;
  if (!state.voiceRoom && !session && !state.canJoin) return null;
  const badge = huddleBadge(state);
  const title = huddleTitle(state);
  // T043: a stage has an audience; only a moderator starts it.
  const stage = !!state.voiceRoom?.stage;
  const place = stage ? "stage" : state.voiceRoom ? "voice room" : "huddle";
  const speakers = session ? rosterSummary(session.roster, nameOf) : "";
  const summary = stage && session
    ? `${speakers ? `On stage or with you: ${speakers}. ` : ""}You join with your microphone off.`
    : stage && !state.canJoin && state.voiceRoom?.state === "open"
      ? "The stage has not started. A moderator starts it."
      : badge && session
        ? `${speakers} ${session.occupied === 1 ? "is" : "are"} here.`
        : state.voiceRoom?.state === "archived"
          ? "This voice room is archived."
          : "Nobody is here yet. Joining rings nobody.";
  const join = session?.joined ? `Rejoin ${place}` : stage && !session ? "Start stage" : session || state.voiceRoom ? `Join ${place}` : "Start huddle";
  return (
    <Surface>
      <Box style={callStyles.choiceHeader}>
        <Text style={mobileUI.sectionTitle} accessibilityRole="header">{title}</Text>
        {badge && (
          <Text style={callStyles.occupied} accessibilityLabel={badge.label}>
            {badge.occupied} here
          </Text>
        )}
      </Box>
      <Text style={mobileUI.secondary} accessibilityLiveRegion="polite">{summary}</Text>
      {state.canJoin ? (
        <Action primary disabled={disabled} title={join} onPress={onJoin} />
      ) : (
        (session || (state.voiceRoom?.state === "open" && !stage)) && (
          <Text style={mobileUI.secondary}>You can see who is here, but you cannot join in this conversation.</Text>
        )
      )}
    </Surface>
  );
}

export function ActiveCall() {
  const w = useWorkspace();
  const [connected, setConnected] = useState(false);
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState("");
  const [facing, setFacing] = useState<CameraFacing>("user");
  // T032.04: the interruption controller, told about the person's own toggles.
  const interruptions = useRef<InterruptionController | null>(null);
  // T034.04 + T032.04: push-to-talk on keeps the microphone off after an interruption.
  const [pushToTalkOn, setPushToTalkOn] = useState(false);
  // T043: what the person may publish on a stage now, per call (none until
  // the stage panel has read it; the server enforces it).
  const [stageRights, setStageRights] = useState<{ call: string; sources: string[] }>({ call: "", sources: [] });
  // T032: remembered devices (camera facing, audio route) per user here.
  const deviceScope = w.session?.user.id ? devicePreferenceScope(client.endpoint ?? "", w.session.user.id) : "";
  const [deviceNotice, setDeviceNotice] = useState("");
  const [interruption, setInterruption] = useState<InterruptionState>({ interrupted: false, background: false, notice: "" });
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
  const media = useNativeCallRoomSetup(w.call?.call.kind ?? "audio", w.call?.rtc);
  const mediaControl = useRef<CallMediaSession | undefined>(undefined);
  const [mediaState, setMediaState] = useState<CallMediaState>({
    connected: false,
    remoteMedia: false,
    reconnecting: false,
    failure: "",
    notice: "",
  });
  const failedRef = useRef(false);
  failedRef.current = !!mediaState.failure;
  const activeID = w.call?.call.id;
  useEffect(() => {
    if (activeID) return stopNativeCall;
  }, [activeID]);
  // T028: one reporter per reservation; leaving (any way) is reported once.
  const reporter = useMemo(() => callReporterFor(w.company, w.call), [w.company, w.call]);
  const lifetime = useRef(createCallReporterLifetime()).current;
  useEffect(() => {
    lifetime.mount(reporter);
    // A call cleared elsewhere (sign-out, company switch) reports app_closed;
    // the shared lifetime defers it so a remount is not a leave.
    return () => lifetime.unmount(reporter);
  }, [lifetime, reporter]);
  // T030: a hang-up from the OS call surface leaves like the Leave button.
  // Stable, so the native session binding is not rebuilt on every render.
  const leaveRef = useRef<() => void>(() => {});
  const hangUp = useCallback(() => leaveRef.current(), []);
  const onStageSources = useCallback((sources: string[]) => setStageRights({ call: activeID ?? "", sources }), [activeID]);
  // T043: a role change can end the stage connection (see
  // createStageRejoins): take a fresh token and connect again in place.
  const [rejoins] = useState(() => createStageRejoins());
  const [access, setAccess] = useState<{ of: string; token: string; url: string; grantId?: string }>({ of: "", token: "", url: "" });
  const [rejoining, setRejoining] = useState("");
  const rejoiningRef = useRef("");
  const activeCall = useRef(w.call);
  activeCall.current = w.call;
  if (!w.call) return null;
  const connection = w.call;
  const video = connection.call.kind === "video";
  const chat = w.conversations.find((item) => item.id === connection.call.conversationId);
  const name = chat ? conversationName(chat, w.work?.people ?? []) : "Workspace";
  const session = isSessionCall(connection.call);
  // T034: only managers end a session for everyone (the server says so in
  // canEnd); its first joiner does not own it.
  const canEnd = connection.canEnd ?? (!session && !!connection.call.createdBy && connection.call.createdBy === w.session?.user.id);
  const onStage = !!connection.call.stage;
  const stageSources = stageRights.call === connection.call.id ? stageRights.sources : [];
  const listening = onStage && !stageSources.includes("microphone");
  const pushToTalk = session && !onStage && supportsPushToTalk(Platform.OS);
  const leave = (reason: "user_left" | "disconnected" = "user_left") => {
    void reporter?.report("left", reason);
    w.setCall(null);
  };
  leaveRef.current = () => leave();
  const current = access.of === connection.token ? access : connection;
  async function rejoin() {
    const id = connection.call.id;
    // The person left, or another call took over, while the token was fetched.
    const still = () => activeCall.current === connection;
    rejoiningRef.current = id;
    setRejoining(id);
    setError("");
    try {
      const fresh = await retryWhileBusy(() =>
        client.requestCall<CallConnection>(`/companies/${w.company}/calls/${id}/token`, "POST", {
          deviceId: connection.deviceId, lifecycleReports: true, stage: true, ...(current.grantId ? { rejoinOf: current.grantId } : {}),
        }),
      );
      if (!still()) return;
      if (fresh.participant?.reservationId === connection.participant?.reservationId)
        setAccess({ of: connection.token, token: fresh.token, url: fresh.url, grantId: fresh.grantId });
      else {
        // Reports name the reservation; the old one is already over.
        reporter?.stop();
        w.setCall({ ...connection, ...fresh });
      }
    } catch (e) {
      // Another client with this registration has the place. Both hold one
      // reservation, so a leave reported here would end the other one.
      if (joinedInAnotherTab(e)) reporter?.stop();
      // Ended, removed or answered elsewhere.
      if (still()) leave("disconnected");
    } finally {
      rejoiningRef.current = "";
      setRejoining("");
    }
  }
  async function end() {
    if (ending) return;
    setEnding(true);
    setError("");
    try {
      await client.request(`/companies/${w.company}/calls/${connection.call.id}/end`, "POST", {
        expectedVersion: connection.call.version,
      });
      reporter?.stop();
      leave();
    } catch (e) {
      setError(message(e));
      setEnding(false);
    }
  }
  return (
    <Modal visible animationType="none" presentationStyle="fullScreen" onRequestClose={() => leave()}>
      <LiveKitRoom
        token={current.token}
        serverUrl={current.url}
        // A failed join disconnects the room (T029, QA-029-02), as on the web.
        connect={!mediaState.failure && rejoining !== connection.call.id}
        // T043: on a stage nothing is published until the person turns it on.
        audio={!onStage}
        // Audio first (T029.03): the camera follows the microphone.
        video={false}
        options={media.options}
        connectOptions={media.connectOptions}
        onConnected={() => setConnected(true)}
        onDisconnected={() => {
          // A failed join stays on screen with its explanation until Leave.
          if (failedRef.current || rejoiningRef.current === connection.call.id) return;
          if (onStage && rejoins.allow()) void rejoin();
          else leave("disconnected");
        }}
        onError={(e) => {
          // The refused connect that the rejoin is already replacing.
          if (rejoiningRef.current === connection.call.id) return;
          mediaControl.current?.connectError(e);
          setError(e.message);
        }}
      >
        <NativeCallMediaMonitor
          kind={connection.call.kind}
          audioOnly={onStage || !!connection.prejoin?.audioOnly}
          rtc={media.rtc}
          reporter={reporter}
          onState={setMediaState}
          control={mediaControl}
        />
        {/* T032.04: phone calls, Siri, audio focus, background and rotation. */}
        <NativeCallInterruptions
          kind={connection.call.kind}
          foreground={w.foreground}
          reporter={reporter}
          controller={interruptions}
          onState={setInterruption}
          // A listener's microphone never comes back after an interruption.
          pushToTalk={pushToTalkOn || listening}
        />
        {reporter && <LifecycleEvents reporter={reporter} />}
        <NativeCallSession callId={connection.call.id} onHangUp={hangUp} />
        <SafeAreaView style={callStyles.active} accessibilityViewIsModal>
          <StatusBar style="light" />
          <Box style={callStyles.activeHeader}>
            <Text style={callStyles.callTitle} accessibilityRole="header">
              {onStage ? "Stage" : session ? (connection.call.mode === "voice_room" ? "Voice room" : "Huddle") : video ? "Video call" : "Audio call"}
            </Text>
            <Text numberOfLines={2} style={callStyles.callMeta}>{name}</Text>
          </Box>
          {video && w.foreground ? (
            // T032.03: speaker/gallery layouts with pin and share recovery.
            <NativeCallStage facing={facing} />
          ) : onStage ? null : (
            <Box style={callStyles.audioStage} accessible={false}>
              <PersonAvatar name={name} />
            </Box>
          )}
          {onStage && !!connection.call.conversationId && (
            <NativeStagePanel
              key={connection.call.id}
              company={w.company}
              conversation={connection.call.conversationId}
              callId={connection.call.id}
              userId={w.session?.user.id ?? ""}
              foreground={w.foreground}
              nameOf={(id) => w.work?.people?.find((person) => person.id === id)?.name ?? ""}
              onSources={onStageSources}
            />
          )}
          <Box style={callStyles.activeFooter}>
            {!!(mediaState.failure || error) && (
              <Text accessibilityRole="alert" style={callStyles.callError}>{mediaState.failure || error}</Text>
            )}
            {!mediaState.failure && !!(interruption.notice || deviceNotice || mediaState.notice || connection.prejoin?.warning) && (
              <Text style={callStyles.callMeta} accessibilityLiveRegion="polite">
                {interruption.notice || deviceNotice || mediaState.notice || connection.prejoin?.warning}
              </Text>
            )}
            <Text style={callStyles.callMeta} accessibilityLiveRegion="polite">
              {callStatusLabel({
                failed: !!mediaState.failure,
                reconnecting: mediaState.reconnecting || !!rejoining,
                ringing: false,
                remoteMedia: mediaState.remoteMedia,
              })} · Recording off
            </Text>
            <CallControls listening={listening} video={video} callId={connection.call.id} kind={connection.call.kind} publish={onStage ? { sources: stageSources } : connection.publish} scope={deviceScope} onNotice={setDeviceNotice} onUserChanged={(device) => interruptions.current?.userChanged(device)} pushToTalk={pushToTalk} onPushToTalk={setPushToTalkOn} connected={connected} canEnd={canEnd} ending={ending} facing={facing} onFacingChange={setFacing} leave={() => leave()} end={() => void end()} />
          </Box>
        </SafeAreaView>
      </LiveKitRoom>
    </Modal>
  );
}

function conversationType(conversation: Conversation) {
  if (conversation.kind === "dm") return "Direct message";
  if (conversation.kind === "channel")
    return conversation.public ? "Company channel" : "Private channel";
  return "Group";
}

function CallConversationPicker({
  selected,
  onSelect,
  onClose,
}: {
  selected?: string;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const w = useWorkspace();
  const [query, setQuery] = useState("");
  const normalized = query.trim().toLocaleLowerCase();
  const people = w.work?.people ?? [];
  const rows = w.conversations
    .filter((conversation) => !conversation.archived)
    .map((conversation) => ({
      id: conversation.id,
      name: conversationName(conversation, people),
      type: conversationType(conversation),
    }))
    .filter((row) => row.name.toLocaleLowerCase().includes(normalized));
  return (
    <Sheet title="Choose a conversation" onClose={onClose} scroll={false}>
      <Box style={callStyles.search}>
        <Text accessible={false} style={mobileUI.filterLabel}>
          Search conversations
        </Text>
        <TextInput
          accessibilityLabel="Search conversations"
          placeholder="Enter a person or conversation name"
          placeholderTextColor={colors.secondary}
          value={query}
          onChangeText={setQuery}
          autoCorrect={false}
          returnKeyType="search"
          style={[ui.input, callStyles.searchInput]}
        />
      </Box>
      <FlatList
        data={rows}
        keyExtractor={(row) => row.id}
        style={callStyles.choices}
        showsVerticalScrollIndicator={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => {
          const isSelected = selected === item.id;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${item.name}, ${item.type}`}
              accessibilityState={{ selected: isSelected }}
              style={({ pressed }) => [
                mobileUI.record,
                (isSelected || pressed) && callStyles.selectedChoice,
              ]}
              onPress={() => {
                onSelect(item.id);
                onClose();
              }}
            >
              <PersonAvatar name={item.name} />
              <Box style={mobileUI.recordBody}>
                <Text style={mobileUI.recordTitle}>{item.name}</Text>
                <Text style={mobileUI.secondary}>{item.type}</Text>
              </Box>
              {isSelected && (
                <Text accessible={false} style={mobileUI.eyebrow}>
                  ✓
                </Text>
              )}
            </Pressable>
          );
        }}
        ListEmptyComponent={
          <EmptyState
            title={
              normalized ? "No matching conversations" : "No conversations yet"
            }
            description={
              normalized && w.listMore
                ? "Try another name or load more conversations."
                : normalized
                  ? "Try another name."
                  : "Start or join a conversation in Chats."
            }
          />
        }
        ListFooterComponent={
          w.listMore ? (
            <Action
              title="Load more conversations"
              onPress={w.loadMoreConversations}
            />
          ) : undefined
        }
      />
    </Sheet>
  );
}

/** How often active calls are re-read while the Calls screen is focused. */
export const ACTIVE_CALL_REFRESH_MS = 10000;

export default function Calls({
  focused = true,
  initialConversation,
  initialKind,
}: { focused?: boolean; initialConversation?: string; initialKind?: CallKind }) {
  const w = useWorkspace();
  // Active-call reads are keyed by company and conversation so a result from
  // a previous selection is never shown for the current one.
  const [read, setRead] = useState<{
    key: string;
    calls: { id: string; kind: string; state: string; mode?: string }[];
    error: string;
  }>({ key: "", calls: [], error: "" });
  const [pendingCall, setPendingCall] = useState<PendingCall | null>(null);
  const [conflict, setConflict] = useState<{
    kind: CallKind;
    conversationId: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pickerScope, setPickerScope] = useState("");
  const [pickedConversation, setPickedConversation] = useState<string>();
  const [chatDetails, setChatDetails] = useState<{
    key: string;
    conversation?: Conversation;
    viewer?: boolean;
  }>();
  const requesting = useRef(false);
  const loadSequence = useRef(0);
  const scope = callScope(
    client.endpoint,
    w.company,
    w.session?.user.id ?? "",
    w.policyEpoch,
  );
  // Attempts from another company, session or access epoch are discarded.
  const pending = pendingInScope(pendingCall, scope);
  const visibleConflict = pending ? conflict : null;
  const requestedId = pickedConversation ?? initialConversation ?? w.selected;
  const listed = w.conversations.find((c) => c.id === requestedId);
  const needsDetails = !listed && !!requestedId && requestedId === initialConversation;
  const detailsKey = scope + "|" + requestedId;
  const details = chatDetails?.key === detailsKey ? chatDetails : undefined;
  const conversation = listed ?? details?.conversation;
  const selected = conversation?.archived ? undefined : conversation;
  const callingBlocked = !!selected?.postingBlocked || w.work?.me?.role === "viewer" || !!details?.viewer;
  const viewerId = w.session?.user.id;

  // A conversation opened from search or a notification can be outside the loaded list.
  useEffect(() => {
    if (!focused || !w.foreground || !needsDetails) return;
    const generation = client.generation;
    let current = true;
    void client.request<{ conversation: Conversation; members: { userId: string; role: string }[] }>(
      `/companies/${w.company}/conversations/${encodeURIComponent(requestedId)}`,
    ).then((data) => {
      if (current && generation === client.generation && data.conversation.id === requestedId) {
        setChatDetails({
          key: detailsKey,
          conversation: data.conversation,
          viewer: data.members.some((member) => member.userId === viewerId && member.role === "viewer"),
        });
      }
    }).catch(() => {
      if (current && generation === client.generation) setChatDetails({ key: detailsKey });
    });
    return () => { current = false; };
  }, [focused, w.foreground, needsDetails, w.company, requestedId, detailsKey, viewerId]);

  const title = (id: string) => {
    const conversation = selected?.id === id ? selected : w.conversations.find((c) => c.id === id);
    return conversation
      ? conversationName(conversation, w.work?.people ?? [])
      : "another conversation";
  };

  async function join(id: string, kind: string) {
    w.setCall(await connectNativeCall(w.company, w.device, id, kind));
  }

  async function run(attempt: PendingCall) {
    if (requesting.current) return;
    requesting.current = true;
    setBusy(true);
    setConflict(null);
    setPendingCall(attempt);
    try {
      let current = attempt;
      if (!current.id) {
        const item = await client.request<{ id: string }>(
          current.path,
          "POST",
          current.body,
        );
        current = Object.freeze({ ...current, id: item.id });
        setPendingCall((p) => (p === attempt ? current : p));
      }
      await join(current.id!, current.kind);
      setPendingCall((p) => (p === attempt || p === current ? null : p));
    } catch (e) {
      w.setError(message(e));
    } finally {
      requesting.current = false;
      setBusy(false);
    }
  }

  // T034: join (or start) the room's huddle or voice room session. Nobody is
  // rung; the T028 token takes this device's reservation.
  async function joinSession() {
    if (!selected || requesting.current || w.call || !w.device) return;
    if (!(await admit("calls")) || requesting.current) return;
    requesting.current = true;
    setBusy(true);
    try {
      const { connection } = await joinNativeHuddle(
        (path, method, body) => client.request(path, method, body),
        w.company,
        selected.id,
        w.device,
        { kind: "audio", ...(huddle.state?.voiceRoom?.stage || huddle.state?.session?.call.stage ? { stage: true as const } : {}) },
        (id, kind, stage) => connectNativeCall(w.company, w.device, id, kind, false, undefined, stage),
      );
      w.setCall(connection);
    } catch (error) {
      w.setError(message(error));
    } finally {
      requesting.current = false;
      setBusy(false);
    }
    void reloadHuddle();
  }

  async function joinAvailable(id: string, kind: string) {
    if (requesting.current || w.call || !w.device) return;
    // A press re-reads readiness before staying blocked (see useCommunicationReadiness).
    if (!(await admit("calls")) || requesting.current) return;
    requesting.current = true;
    setBusy(true);
    try {
      await join(id, kind);
    } catch (error) {
      w.setError(message(error));
    } finally {
      requesting.current = false;
      setBusy(false);
    }
  }

  async function start(kind: CallKind) {
    if (!selected || callingBlocked || requesting.current || w.call || !w.device) return;
    if (!(await admit("calls")) || requesting.current) return;
    const plan = planCallStart(pendingCall, scope, selected.id, kind);
    if (plan.type === "conflict") {
      setConflict({ kind, conversationId: selected.id });
      return;
    }
    void run(
      plan.type === "retry"
        ? plan.attempt
        : createPendingCall(
            scope,
            w.company,
            selected.id,
            kind,
            Crypto.randomUUID(),
          ),
    );
  }

  const selectedId = selected?.id ?? "";
  const { readiness, admit } = useCommunicationReadiness(w.company, focused && w.foreground && !!selectedId);
  // Shown while the server reports calling unavailable; controls stay pressable
  // so a press can re-check once an operator fixes the dependency.
  const callsUnavailable = featureUnavailableMessage(readiness, "calls");
  const readKey = scope + "|" + selectedId;
  const available = read.key === readKey ? read.calls : [];
  const loadError = read.key === readKey ? read.error : "";
  async function load() {
    if (!focused || !w.foreground || !selectedId) return;
    const key = readKey;
    const sequence = ++loadSequence.current;
    const generation = client.generation;
    try {
      const v = await client.request<{ calls: typeof available }>(
        `/companies/${w.company}/conversations/${selectedId}/calls`,
      );
      if (sequence !== loadSequence.current || generation !== client.generation)
        return;
      setRead({ key, calls: v.calls, error: "" });
    } catch (e) {
      if (sequence === loadSequence.current && generation === client.generation)
        setRead((old) => ({
          key,
          calls: old.key === key ? old.calls : [],
          error: `Could not refresh active calls: ${message(e)}`,
        }));
    }
  }
  const loadEvent = useEffectEvent(load);
  const invalidateLoad = useEffectEvent(() => {
    loadSequence.current++;
  });
  useEffect(() => {
    if (!focused || !w.foreground || !selectedId) return;
    const tick = () => void loadEvent();
    tick();
    const timer = setInterval(tick, ACTIVE_CALL_REFRESH_MS);
    return () => {
      invalidateLoad();
      clearInterval(timer);
    };
  }, [focused, w.foreground, readKey, selectedId, w.call?.call.id]);

  const huddle = useHuddle(w.company, selectedId, focused && w.foreground && !!selectedId, w.call?.call.id);
  const reloadHuddle = huddle.reload;
  const people = w.work?.people ?? [];
  const nameOf = (id: string) => (id === viewerId ? "You" : people.find((person) => person.id === id)?.name ?? "");
  const canStart = !busy && !w.call && !!w.device && !!selected && !callingBlocked;
  // Huddle and voice room sessions are joined from their card, never listed
  // (or rung) as ordinary calls.
  const activeCalls = available.filter(
    (call) => call.state === "active" && !isSessionCall(call) && (!initialKind || call.kind === initialKind),
  );
  const kinds = initialKind ? [initialKind] : (["audio", "video"] as const);
  return (
    <Box style={copyStyle.stack}>
      <ScreenHeading title={initialKind === "audio" ? "Audio call" : initialKind === "video" ? "Video call" : "Calls"} />
      {!w.device && (
        <StatusNotice
          action={
            <Box style={callStyles.controls}>
              <Action
                title="Register this device"
                primary
                onPress={() =>
                  void w
                    .registerDevice(false)
                    .catch((e) => w.setError(e.message))
                }
              />
              <Action
                title="Open Account"
                onPress={() => router.push("/account")}
              />
            </Box>
          }
        >
          This device is not registered for calls. Register it to start or join
          a call.
        </StatusNotice>
      )}
      {!!w.call && (
        <StatusNotice tone="success">
          You’re in a call. Use the active call controls to continue.
        </StatusNotice>
      )}
      {!!callsUnavailable && selected && !callingBlocked && <StatusNotice tone="error">{callsUnavailable}</StatusNotice>}
      {busy && <StatusNotice>Connecting to your call…</StatusNotice>}
      {pending && !busy && (
        <Box style={callStyles.recovery}>
          <Text
            style={copyStyle.text}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
          >
            Your {pending.kind} call in {title(pending.conversationId)} did not
            start.
          </Text>
          {visibleConflict && (
            <Text style={copyStyle.text}>
              Retry or discard it before starting a {visibleConflict.kind} call
              {visibleConflict.conversationId !== pending.conversationId
                ? ` in ${title(visibleConflict.conversationId)}`
                : ""}
              .
            </Text>
          )}
          <Box style={callStyles.controls}>
            <Action
              primary
              disabled={!!w.call || !w.device}
              title={`Retry ${pending.kind} call`}
              onPress={() =>
                void admit("calls").then((ok) => {
                  if (ok) return run(pending);
                })
              }
            />
            <Action
              title="Discard pending call"
              onPress={() => {
                setPendingCall(null);
                setConflict(null);
              }}
            />
          </Box>
        </Box>
      )}
      <Surface>
        <Text style={mobileUI.filterLabel}>Conversation</Text>
        <Box style={callStyles.choiceHeader}>
          {selected ? (
            <Box style={callStyles.identity}>
              <PersonAvatar name={title(selected.id)} />
              <Box style={mobileUI.recordBody}>
                <Text style={mobileUI.sectionTitle} accessibilityRole="header">
                  {title(selected.id)}
                </Text>
                <Text style={mobileUI.secondary}>
                  {conversationType(selected)}
                </Text>
              </Box>
            </Box>
          ) : (
            <Text style={mobileUI.secondary}>
              {initialKind
                ? needsDetails && !details
                  ? "Loading conversation…"
                  : "This conversation is unavailable for calls."
                : "Choose a conversation to start or join a call."}
            </Text>
          )}
          {!initialKind && (
            <Action
              disabled={busy}
              title={selected ? "Change conversation" : "Choose conversation"}
              onPress={() => setPickerScope(scope)}
            />
          )}
        </Box>
        {selected && callingBlocked && (
          <Text style={mobileUI.secondary}>Calls are unavailable in this conversation.</Text>
        )}
        {selected && !callingBlocked && (
          <Box style={callStyles.controls}>
            {kinds.map((kind) => (
              <Action
                key={kind}
                disabled={!canStart}
                title={initialKind ? `Start ${kind} call` : kind === "audio" ? "Audio call" : "Video call"}
                primary={!!initialKind || kind === "audio"}
                style={callStyles.callButton}
                onPress={() => void start(kind)}
              />
            ))}
          </Box>
        )}
      </Surface>
      {selected && !w.call && (
        <HuddleCard
          state={huddle.state}
          nameOf={nameOf}
          disabled={busy || !!w.call || !w.device || callingBlocked}
          onJoin={() => void joinSession()}
        />
      )}
      {selected && !w.call && !!huddle.state?.voiceRoom?.stage && (
        <NativeWebinar
          key={selected.id}
          company={w.company}
          conversation={selected.id}
          userId={viewerId ?? ""}
          foreground={focused && w.foreground}
          nameOf={nameOf}
        />
      )}
      {selected && !callingBlocked && !w.call && (
        <Surface>
          <Box style={callStyles.choiceHeader}>
            <Text style={mobileUI.sectionTitle} accessibilityRole="header">
              Calls in progress
            </Text>
            <Action
              title="Refresh"
              accessibilityLabel="Refresh active calls"
              quiet
              disabled={busy}
              onPress={() => void load()}
            />
          </Box>
          {!activeCalls.length && !loadError && (
            <Text style={mobileUI.secondary} accessibilityLiveRegion="polite">
              {read.key === readKey
                ? initialKind ? `No ${initialKind} calls in progress.` : "No calls in progress in this conversation."
                : "Checking for calls…"}
            </Text>
          )}
          {activeCalls.map((c) => (
            <Action
              key={c.id}
              disabled={busy || !!w.call || !w.device}
              title={`Join ${c.kind} call`}
              primary
              onPress={() => void joinAvailable(c.id, c.kind)}
            />
          ))}
          {!!loadError && <StatusNotice tone="error">{loadError}</StatusNotice>}
        </Surface>
      )}
      <Text style={mobileUI.secondary}>Workspace does not record calls.</Text>
      {focused && w.foreground && pickerScope === scope && (
        <CallConversationPicker
          selected={selected?.id}
          onSelect={setPickedConversation}
          onClose={() => setPickerScope("")}
        />
      )}
    </Box>
  );
}

const callStyles = {
  choiceHeader: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  identity: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    flexGrow: 1,
    flexBasis: 175,
    minWidth: 0,
  },
  controls: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  callButton: { flexGrow: 1, flexBasis: 110 },
  occupied: {
    color: colors.onAccent,
    backgroundColor: colors.accent,
    borderRadius: metrics.radius,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    fontWeight: "600",
  },
  holdToTalk: {
    minHeight: metrics.touch,
    minWidth: 160,
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: metrics.radius,
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  holdToTalkActive: { backgroundColor: colors.accent },
  holdToTalkText: { color: colors.text, fontWeight: "600" },
  choices: { flex: 1 },
  search: { gap: space.xs },
  searchInput: { marginVertical: 0 },
  selectedChoice: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  active: {
    flex: 1,
    backgroundColor: colors.text,
  },
  activeHeader: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    gap: space.xs,
    alignItems: "center",
  },
  callTitle: { ...mobileUI.sectionTitle, color: colors.onAccent, textAlign: "center" },
  callMeta: { ...mobileUI.secondary, color: "#D7DFD9", textAlign: "center" },
  callError: { ...mobileUI.secondary, color: "#FFDAD3", textAlign: "center" },
  audioStage: { flex: 1, alignItems: "center", justifyContent: "center" },
  videoStage: { flex: 1, backgroundColor: "#111914", alignItems: "center", justifyContent: "center" },
  previewTray: { position: "absolute", bottom: space.md, right: space.md, left: space.md },
  previews: { flexGrow: 1, justifyContent: "flex-end", gap: space.sm },
  secondaryVideo: { width: 100, aspectRatio: 3 / 4, backgroundColor: colors.text, borderRadius: metrics.radius },
  callTools: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: space.sm },
  activeFooter: {
    padding: space.lg,
    gap: space.sm,
  },
  recovery: {
    padding: space.md,
    gap: space.sm,
    backgroundColor: colors.errorSurface,
    borderRadius: metrics.radius,
  },
} as const;
