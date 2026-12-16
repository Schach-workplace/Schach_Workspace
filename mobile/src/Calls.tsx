import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { FlatList, Modal, NativeModules, Platform, Pressable as NativePressable, ScrollView, StyleSheet } from "react-native";
import { Pressable, Text, TextInput, Box } from "./GluestackUI";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Crypto from "expo-crypto";
import * as ImagePicker from "expo-image-picker";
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
import { Track } from "livekit-client";
import { requestRecordingPermissionsAsync } from "expo-audio";
import { client } from "./client";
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
  rosterSummary,
  supportsPushToTalk,
  type HuddleState,
} from "../../shared/communication/huddles";
import { joinNativeHuddle, useHuddle } from "./huddle";
import { usePushToTalk } from "./pushToTalk";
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

export async function requestCallPermissions(kind: string) {
  const microphone = await requestRecordingPermissionsAsync();
  if (!microphone.granted)
    throw new Error(
      microphone.canAskAgain === false
        ? "Microphone access is off for Workspace. Enable it in device Settings to join calls."
        : "Microphone permission is required to join a call.",
    );
  if (kind !== "video") return;
  const camera = await ImagePicker.requestCameraPermissionsAsync();
  if (!camera.granted)
    throw new Error(
      camera.canAskAgain === false
        ? "Camera access is off for Workspace. Enable it in device Settings to join video calls, or start an audio call instead."
        : "Camera permission is required for video calls. Allow camera access, or start an audio call instead.",
    );
}

function stopNativeCall() {
  void AudioSession.stopAudioSession();
  if (Platform.OS === "android") NativeModules.SchachCallService?.stop();
}

export async function connectNativeCall(
  company: string,
  deviceId: string,
  id: string,
  kind: string,
  permissionsGranted = false,
) {
  const { token, endpoint } = client;
  // The system permission prompt can background the app and invalidate the
  // read generation while keeping the same authenticated account.
  if (!permissionsGranted) await requestCallPermissions(kind);
  if (!token || token !== client.token || endpoint !== client.endpoint)
    throw new Error("The account changed during call setup.");
  const generation = client.generation;
  const check = () => {
    if (generation !== client.generation || token !== client.token)
      throw new Error("Company or session changed during call setup.");
  };
  try {
    const connection = await client.request<CallConnection>(
      `/companies/${company}/calls/${id}/token`, "POST", { deviceId, lifecycleReports: true },
    );
    if (connection.call.kind !== kind) await requestCallPermissions(connection.call.kind);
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
    return { ...connection, deviceId };
  } catch (e) {
    stopNativeCall();
    throw e;
  }
}

export async function startNativeChatCall(company: string, conversation: string, device: string, kind: CallKind, retryKey: string, isCurrent: () => boolean) {
  const { token, endpoint } = client;
  if (Platform.OS === "android" && !NativeModules.SchachCallService)
    throw new Error("Install the current native development build to use calling.");
  await requestCallPermissions(kind);
  if (!isCurrent() || !token || token !== client.token || endpoint !== client.endpoint)
    throw new Error("The account changed during call setup.");
  const attempt = createPendingCall("", company, conversation, kind, retryKey);
  const { id } = await client.request<{ id: string }>(attempt.path, "POST", attempt.body);
  if (!isCurrent()) throw new Error("The conversation changed during call setup.");
  return connectNativeCall(company, device, id, kind, true);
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

/**
 * Push-to-talk for a huddle or voice room (T034.04), shown only where the
 * platform supports it. The native input handler is the hold button below
 * (press in -> talk, press out -> mute) plus the background release in
 * usePushToTalk. The microphone switch is the T032 seam (pushToTalk.ts).
 */
function PushToTalkControls() {
  const { localParticipant } = useLocalParticipant();
  const controller = usePushToTalk(localParticipant, true);
  if (!controller) return null;
  return (
    <Box style={callStyles.controls}>
      <Action
        title={controller.enabled ? "Push to talk: on" : "Push to talk: off"}
        accessibilityLabel="Push to talk"
        selected={controller.enabled}
        onPress={() => void controller.setEnabled(!controller.enabled)}
      />
      {controller.enabled && (
        <NativePressable
          accessibilityRole="button"
          accessibilityLabel="Hold to talk"
          accessibilityState={{ selected: controller.talking }}
          onPressIn={() => void controller.press()}
          onPressOut={() => void controller.release()}
          style={[callStyles.holdToTalk, controller.talking && callStyles.holdToTalkActive]}
        >
          <Text style={callStyles.holdToTalkText}>{controller.talking ? "Talking…" : "Hold to talk"}</Text>
        </NativePressable>
      )}
    </Box>
  );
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
  const place = state.voiceRoom ? "voice room" : "huddle";
  const summary = badge && session
    ? `${rosterSummary(session.roster, nameOf)} ${session.occupied === 1 ? "is" : "are"} here.`
    : state.voiceRoom?.state === "archived"
      ? "This voice room is archived."
      : "Nobody is here yet. Joining rings nobody.";
  const join = session?.joined ? `Rejoin ${place}` : session || state.voiceRoom ? `Join ${place}` : "Start huddle";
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
        (session || state.voiceRoom?.state === "open") && (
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
  if (!w.call) return null;
  const connection = w.call;
  const video = connection.call.kind === "video";
  const chat = w.conversations.find((item) => item.id === connection.call.conversationId);
  const name = chat ? conversationName(chat, w.work?.people ?? []) : "Workspace";
  const session = isSessionCall(connection.call);
  // T034: only managers end a session for everyone (the server says so in
  // canEnd); its first joiner does not own it.
  const canEnd = connection.canEnd ?? (!session && !!connection.call.createdBy && connection.call.createdBy === w.session?.user.id);
  const pushToTalk = session && supportsPushToTalk(Platform.OS);
  const leave = (reason: "user_left" | "disconnected" = "user_left") => {
    void reporter?.report("left", reason);
    w.setCall(null);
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
        token={connection.token}
        serverUrl={connection.url}
        connect
        audio
        video={video}
        onConnected={() => setConnected(true)}
        onDisconnected={() => leave("disconnected")}
        onError={(e) => setError(e.message)}
      >
        <PrivacyCallState />
        {reporter && <LifecycleEvents reporter={reporter} />}
        <SafeAreaView style={callStyles.active} accessibilityViewIsModal>
          <StatusBar style="light" />
          <Box style={callStyles.activeHeader}>
            <Text style={callStyles.callTitle} accessibilityRole="header">
              {session ? (connection.call.mode === "voice_room" ? "Voice room" : "Huddle") : video ? "Video call" : "Audio call"}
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
            {!!error && <Text accessibilityRole="alert" style={callStyles.callError}>{error}</Text>}
            <Text style={callStyles.callMeta} accessibilityLiveRegion="polite">
              {connected ? "Connected" : "Connecting…"} · Recording off
            </Text>
            {pushToTalk && <PushToTalkControls />}
            <CallControls video={video} connected={connected} canEnd={canEnd} ending={ending} facing={facing} onFacingChange={setFacing} leave={() => leave()} end={() => void end()} />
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
        { kind: "audio" },
        (id, kind) => connectNativeCall(w.company, w.device, id, kind),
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
