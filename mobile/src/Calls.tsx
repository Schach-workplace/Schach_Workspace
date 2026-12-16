import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { FlatList, Modal, NativeModules, Platform, ScrollView, StyleSheet } from "react-native";
import { Pressable, Text, TextInput, Box } from "./GluestackUI";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Crypto from "expo-crypto";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import {
  AudioSession,
  LiveKitRoom,
  VideoTrack,
  isTrackReference,
  useLocalParticipant,
  useRemoteParticipants,
  useRoomContext,
  useTracks,
} from "@livekit/react-native";
import { RoomEvent, Track } from "livekit-client";
import { client } from "./client";
import { nativePrejoin } from "./callPrejoin";
import { NativeCallMediaMonitor, useNativeCallRoomSetup } from "./CallMedia";
import {
  CALL_DISCONNECT_REASON,
  bindNativeCallBridge,
  callMovedAway,
  callReconnectMessage,
  canOfferHandoff,
  createCallReconnector,
  type CallReconnectEnd,
  type CallReconnector,
} from "../../shared/communication/callReconnect";
import { nativeCallBridge } from "./callBridge";
import { callMovedSource } from "./callMoved";
import { callStatusLabel, type PrejoinResult } from "../../shared/communication/callMedia";
import type { CallMediaSession, CallMediaState } from "../../shared/communication/callMediaSession";
import { useCommunicationReadiness } from "./communicationReadiness";
import { featureUnavailableMessage } from "../../shared/communication/readiness";
import {
  CALL_GONE_CODES,
  createCallReporter,
  type CallReporter,
} from "../../shared/communication/callLifecycle";
import {
  useWorkspace,
  type CallConnection,
  type Conversation,
} from "./Workspace";
import { copy as copyStyle } from "./copy";
import { Action, PersonAvatar, Sheet, ui } from "./ConnectUI";
import { CallIconButton } from "./ConnectPresentation";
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
import speakerIcon from "../assets/tabs/speaker.png";
import headphonesIcon from "../assets/tabs/headphones.png";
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

// T033: one platform bridge for the app (no-op system call reports until
// T030/T031 are merged; network changes from expo-network).
const callBridge = nativeCallBridge();

export async function connectNativeCall(
  company: string,
  deviceId: string,
  id: string,
  kind: string,
  // true: the caller already checked (older call sites); or the check itself.
  checked: boolean | PrejoinResult = false,
  // T033.03: "handoff" moves the person's live call to this device.
  via: "token" | "handoff" = "token",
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
    if (generation !== client.generation || token !== client.token)
      throw new Error("Company or session changed during call setup.");
  };
  try {
    const connection = await client.request<CallConnection>(
      `/companies/${company}/calls/${id}/${via}`, "POST", { deviceId },
    );
    if (connection.call.kind !== kind) prejoin = await requestCallPermissions(connection.call.kind);
    check();
    if (Platform.OS === "android") {
      if (!NativeModules.SchachCallService)
        throw new Error("Install the current native development build to use calling.");
      await NativeModules.SchachCallService.start();
    }
    await AudioSession.configureAudio({ ios: { defaultOutput: "earpiece" } });
    await AudioSession.startAudioSession();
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

function CallVideoFeeds({ facing }: { facing: CameraFacing }) {
  const remoteParticipants = useRemoteParticipants();
  const tracks = useTracks([Track.Source.Camera, Track.Source.ScreenShare])
    .filter(isTrackReference)
    .filter((track) => !track.publication.isMuted && !!track.publication.track);
  const primary = tracks.find((track) => !track.participant.isLocal && track.source === Track.Source.ScreenShare) ??
    tracks.find((track) => !track.participant.isLocal);
  const previews = tracks.filter((track) => track !== primary);
  return (
    <Box accessibilityLabel="Call video feeds" style={callStyles.videoStage}>
      {primary ? (
        <VideoTrack
          trackRef={primary}
          style={StyleSheet.absoluteFill}
          objectFit={primary.source === Track.Source.ScreenShare ? "contain" : "cover"}
        />
      ) : (
        <Text style={callStyles.callMeta} accessibilityLiveRegion="polite">
          {remoteParticipants.length ? "Their camera is off" : "Waiting for someone to join"}
        </Text>
      )}
      {previews.length > 0 && (
        <Box style={callStyles.previewTray}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={callStyles.previews}>
            {previews.map((track) => (
              <VideoTrack
                key={track.publication.trackSid}
                trackRef={track}
                style={callStyles.secondaryVideo}
                zOrder={1}
                objectFit={track.source === Track.Source.ScreenShare ? "contain" : "cover"}
                mirror={track.participant.isLocal && track.source === Track.Source.Camera && facing === "user"}
              />
            ))}
          </ScrollView>
        </Box>
      )}
    </Box>
  );
}

function CallControls({ video, connected, canEnd, ending, facing, onFacingChange, leave, end }: {
  video: boolean;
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
    isScreenShareEnabled,
    lastMicrophoneError,
    lastCameraError,
  } = useLocalParticipant();
  const [toggling, setToggling] = useState<"" | "microphone" | "camera" | "switch" | "screen">("");
  const [problem, setProblem] = useState("");
  const shareRequest = useRef(false);
  const canShare = useRef(false);
  useEffect(() => {
    canShare.current = w.foreground && connected;
    return () => { canShare.current = false; };
  }, [w.foreground, connected]);
  const screenShareSupported = video && Platform.OS === "android";
  async function toggleScreenShare() {
    if (!screenShareSupported || !canShare.current || shareRequest.current || toggling) return;
    shareRequest.current = true;
    setToggling("screen");
    setProblem("");
    const start = !isScreenShareEnabled;
    try {
      await localParticipant.setScreenShareEnabled(start, { audio: false });
      if (start && !canShare.current) await localParticipant.setScreenShareEnabled(false);
    } catch (e) {
      if (canShare.current) setProblem(`Could not change screen sharing: ${message(e)}`);
    } finally {
      shareRequest.current = false;
      setToggling("");
    }
  }
  async function toggle(device: "microphone" | "camera") {
    setToggling(device);
    setProblem("");
    try {
      if (device === "microphone")
        await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
      else await localParticipant.setCameraEnabled(!isCameraEnabled, { facingMode: facing });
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
    } catch (e) {
      const text = `Could not switch cameras: ${message(e)}`;
      setProblem(text);
      w.setError(text);
    } finally {
      setToggling("");
    }
  }
  function output(route: "speaker" | "earpiece") {
    void AudioSession.selectAudioOutput(route).catch((e) =>
      w.setError(`Could not change audio output: ${message(e)}`),
    );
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
      {screenShareSupported && w.foreground && (
        <Action
          title={isScreenShareEnabled ? "Stop sharing screen" : "Share screen"}
          disabled={!connected || (!!toggling && toggling !== "screen")}
          selected={isScreenShareEnabled}
          busy={toggling === "screen"}
          onPress={() => void toggleScreenShare()}
        />
      )}
      <Box accessibilityLabel="Active call controls" style={callStyles.callTools}>
        {w.foreground && (
          <>
            <CallIconButton
              disabled={!!toggling}
              label={isMicrophoneEnabled ? "Mute microphone" : "Unmute microphone"}
              icon={isMicrophoneEnabled ? micIcon : micOffIcon}
              tone={isMicrophoneEnabled ? "inCall" : "off"}
              testID="call-microphone"
              onPress={() => void toggle("microphone")}
            />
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
            <CallIconButton label="Use speaker" icon={speakerIcon} tone="inCall" onPress={() => output("speaker")} />
            <CallIconButton label="Use headset / earpiece" icon={headphonesIcon} tone="inCall" onPress={() => output("earpiece")} />
          </>
        )}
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

function PrivacyCallState() {
  const { localParticipant, isScreenShareEnabled } = useLocalParticipant();
  const w = useWorkspace();
  const report = useEffectEvent((text: string) => w.setError(text));
  useEffect(() => {
    if (!w.foreground)
      void localParticipant.setCameraEnabled(false).catch((e) => report(e.message));
  }, [w.foreground, localParticipant]);
  useEffect(() => {
    // Android's consent activity can temporarily background the app before a track exists.
    if (!w.foreground && isScreenShareEnabled)
      void localParticipant.setScreenShareEnabled(false).catch((e) => report(e.message));
  }, [w.foreground, localParticipant, isScreenShareEnabled]);
  return null;
}

const isGone = (e: unknown) => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" && CALL_GONE_CODES.includes(code);
};

/** The participant reporter for this device's answer reservation (T028). */
export function callReporterFor(company: string, connection: CallConnection | null) {
  const reservationId = connection?.participant?.reservationId;
  if (!connection || !company || !connection.deviceId || !reservationId) return undefined;
  return createCallReporter(
    { deviceId: connection.deviceId, reservationId },
    (body) => client.request(`/companies/${company}/calls/${connection.call.id}/participant`, "POST", body),
    isGone,
  );
}

/**
 * Reports what this device observes, apart from signaling (which the server
 * sees at the transport gateway): local media published, the first remote
 * audio and video track, and reconnects. Mirrors the web CallRoom.
 */
function LifecycleEvents({ reporter }: { reporter: CallReporter }) {
  const room = useRoomContext();
  useEffect(() => {
    const published = () => void reporter.report("media_active");
    const subscribed = (track: { kind?: string }) => {
      if (track.kind === Track.Kind.Audio) void reporter.report("first_audio");
      else if (track.kind === Track.Kind.Video) void reporter.report("first_video");
    };
    const reconnecting = () => void reporter.report("reconnecting", "network_lost");
    const reconnected = () => void reporter.report("media_active");
    room.on(RoomEvent.LocalTrackPublished, published);
    room.on(RoomEvent.TrackSubscribed, subscribed);
    room.on(RoomEvent.Reconnecting, reconnecting);
    room.on(RoomEvent.Reconnected, reconnected);
    return () => {
      room.off(RoomEvent.LocalTrackPublished, published);
      room.off(RoomEvent.TrackSubscribed, subscribed);
      room.off(RoomEvent.Reconnecting, reconnecting);
      room.off(RoomEvent.Reconnected, reconnected);
    };
  }, [room, reporter]);
  return null;
}

export function ActiveCall() {
  const w = useWorkspace();
  const [connected, setConnected] = useState(false);
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState("");
  const [facing, setFacing] = useState<CameraFacing>("user");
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
  const live = useRef<CallReporter | undefined>(undefined);
  useEffect(() => {
    live.current = reporter;
    // Deferred so a remount with the same reporter does not read as a leave;
    // a call cleared elsewhere (sign-out, company switch) reports app_closed.
    return () => {
      live.current = undefined;
      setTimeout(() => {
        if (live.current !== reporter) void reporter?.report("left", "app_closed");
      }, 0);
    };
  }, [reporter]);
  // T033: a provider drop renews the grant on the same reservation (same
  // reporter and sequence); the renewed grant only replaces token, URL and
  // relay routes of the room. handed_off ends the call here quietly.
  const [grant, setGrant] = useState<{ reservation: string; token: string; url: string; rtc?: unknown } | null>(null);
  const [renewing, setRenewing] = useState(false);
  const [reconnectEnd, setReconnectEnd] = useState<CallReconnectEnd | null>(null);
  const reconnectEndRef = useRef<CallReconnectEnd | null>(null);
  const everConnected = useRef(false);
  const closing = useRef(false);
  const onEndRef = useRef<(end: CallReconnectEnd) => void>(() => {});
  const company = w.company;
  const current = w.call;
  // Created per mount (a remount gets a fresh one, never a disposed one) and
  // read by the room handlers through the ref.
  const reconnectorRef = useRef<CallReconnector | undefined>(undefined);
  useEffect(() => {
    const reservationId = current?.participant?.reservationId;
    const deviceId = current?.deviceId;
    if (!current || !company || !deviceId || !reservationId) return undefined;
    const created = createCallReconnector<CallConnection>({
      callId: current.call.id,
      renew: (cause) =>
        client.request<CallConnection>(`/companies/${company}/calls/${current.call.id}/renew`, "POST", { deviceId, reservationId, cause }),
      onGrant: (next) => setGrant({ reservation: reservationId, token: next.token, url: next.url, rtc: next.rtc }),
      onEnd: (end) => onEndRef.current(end),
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
  }, [company, current, reporter]);
  // T033: the call moved to another of the person's devices (realtime
  // call_moved): end quietly at once instead of reconnecting.
  useEffect(() => {
    if (!current || !company || !current.deviceId) return undefined;
    const own = { callId: current.call.id, deviceId: current.deviceId, deviceEpoch: current.participant?.deviceEpoch };
    return callMovedSource(company)((frame) => {
      if (!callMovedAway(frame, own) || closing.current) return;
      const reconnector = reconnectorRef.current;
      if (reconnector) reconnector.movedAway();
      else onEndRef.current("handed_off");
    });
  }, [company, current]);
  const renewed = grant && grant.reservation === current?.participant?.reservationId ? grant : null;
  const renewedMedia = useNativeCallRoomSetup(current?.call.kind ?? "audio", renewed?.rtc ?? current?.rtc);
  if (!w.call) return null;
  const connection = w.call;
  const video = connection.call.kind === "video";
  const chat = w.conversations.find((item) => item.id === connection.call.conversationId);
  const name = chat ? conversationName(chat, w.work?.people ?? []) : "Workspace";
  const canEnd = connection.canEnd ?? (!!connection.call.createdBy && connection.call.createdBy === w.session?.user.id);
  const leave = (reason: "user_left" | "disconnected" = "user_left") => {
    closing.current = true;
    reconnectorRef.current?.dispose();
    void reporter?.report("left", reason);
    w.setCall(null);
  };
  onEndRef.current = (end) => {
    setRenewing(false);
    if (end === "handed_off") {
      reconnectEndRef.current = end;
      reporter?.stop();
      setReconnectEnd(end);
      return;
    }
    leave("disconnected");
  };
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
        token={renewed?.token ?? connection.token}
        serverUrl={renewed?.url ?? connection.url}
        // A failed join disconnects the room (T029, QA-029-02), as on the web;
        // so does a handoff to another device (T033).
        connect={!mediaState.failure && !reconnectEnd}
        audio
        // Audio first (T029.03): the camera follows the microphone.
        video={false}
        options={media.options}
        // T033: a renewed grant brings fresh relay credentials.
        connectOptions={renewedMedia.connectOptions}
        onConnected={() => {
          setConnected(true);
          everConnected.current = true;
          setRenewing(false);
          reconnectorRef.current?.connected();
        }}
        // @livekit/react-native types the handler without arguments; the
        // shared useLiveKitRoom passes the provider's DisconnectReason.
        onDisconnected={(...args: unknown[]) => {
          const reason = typeof args[0] === "number" ? args[0] : undefined;
          // A failed join stays on screen with its explanation until Leave.
          if (failedRef.current || reconnectEndRef.current || closing.current) return;
          // T033: after a connection, a provider drop renews the grant.
          const reconnector = reconnectorRef.current;
          if (everConnected.current && reconnector && reconnector.dropped(reason) === "renew") return;
          leave("disconnected");
        }}
        onError={(e) => {
          const reconnector = reconnectorRef.current;
          if (reconnector?.state === "rejoining") {
            reconnector.dropped(CALL_DISCONNECT_REASON.JOIN_FAILURE);
            return;
          }
          mediaControl.current?.connectError(e);
          setError(e.message);
        }}
      >
        <NativeCallMediaMonitor
          kind={connection.call.kind}
          audioOnly={!!connection.prejoin?.audioOnly}
          rtc={media.rtc}
          reporter={reporter}
          onState={setMediaState}
          control={mediaControl}
        />
        <PrivacyCallState />
        {reporter && <LifecycleEvents reporter={reporter} />}
        <SafeAreaView style={callStyles.active} accessibilityViewIsModal>
          <StatusBar style="light" />
          <Box style={callStyles.activeHeader}>
            <Text style={callStyles.callTitle} accessibilityRole="header">
              {video ? "Video call" : "Audio call"}
            </Text>
            <Text numberOfLines={2} style={callStyles.callMeta}>{name}</Text>
          </Box>
          {video && w.foreground ? (
            <CallVideoFeeds facing={facing} />
          ) : (
            <Box style={callStyles.audioStage} accessible={false}>
              <PersonAvatar name={name} />
            </Box>
          )}
          <Box style={callStyles.activeFooter}>
            {!!(mediaState.failure || error) && (
              <Text accessibilityRole="alert" style={callStyles.callError}>{mediaState.failure || error}</Text>
            )}
            {!mediaState.failure && !!(mediaState.notice || connection.prejoin?.warning) && (
              <Text style={callStyles.callMeta} accessibilityLiveRegion="polite">
                {mediaState.notice || connection.prejoin?.warning}
              </Text>
            )}
            <Text style={callStyles.callMeta} accessibilityLiveRegion="polite">
              {reconnectEnd
                ? callReconnectMessage(reconnectEnd)
                : callStatusLabel({
                    failed: !!mediaState.failure,
                    reconnecting: mediaState.reconnecting || renewing,
                    ringing: false,
                    remoteMedia: mediaState.remoteMedia,
                  })} · Recording off
            </Text>
            <CallControls video={video} connected={connected} canEnd={canEnd && !reconnectEnd} ending={ending} facing={facing} onFacingChange={setFacing} leave={() => leave()} end={() => void end()} />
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
    calls: { id: string; kind: string; state: string }[];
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

  async function joinAvailable(id: string, kind: string) {
    if (requesting.current || w.call || !w.device) return;
    // A press re-reads readiness before staying blocked (see useCommunicationReadiness).
    if (!(await admit("calls")) || requesting.current) return;
    requesting.current = true;
    setBusy(true);
    setHandoff(null);
    try {
      await join(id, kind);
    } catch (error) {
      // T033: the person is in this call on another device: offer to move it.
      if (canOfferHandoff((error as { code?: string } | null)?.code)) setHandoff({ id, kind });
      else w.setError(message(error));
    } finally {
      requesting.current = false;
      setBusy(false);
    }
  }

  // T033.03: explicit transfer of the person's live call to this phone.
  const [handoff, setHandoff] = useState<{ id: string; kind: string } | null>(null);
  async function moveHere(id: string, kind: string) {
    if (requesting.current || w.call || !w.device) return;
    requesting.current = true;
    setBusy(true);
    try {
      w.setCall(await connectNativeCall(w.company, w.device, id, kind, false, "handoff"));
      setHandoff(null);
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

  const canStart = !busy && !w.call && !!w.device && !!selected && !callingBlocked;
  const activeCalls = available.filter((call) => call.state === "active" && (!initialKind || call.kind === initialKind));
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
          {!!handoff && activeCalls.some((c) => c.id === handoff.id) && (
            <>
              <Text style={mobileUI.secondary} accessibilityLiveRegion="polite">
                You are in this call on another device.
              </Text>
              <Action
                title="Move call here"
                primary
                disabled={busy || !!w.call || !w.device}
                onPress={() => void moveHere(handoff.id, handoff.kind)}
              />
            </>
          )}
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
