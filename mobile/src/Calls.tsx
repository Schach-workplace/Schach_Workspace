import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  FlatList,
  NativeModules,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "./ButtonCompat";
import * as Crypto from "expo-crypto";
import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import {
  AudioSession,
  LiveKitRoom,
  VideoTrack,
  isTrackReference,
  useLocalParticipant,
  useRoomContext,
  useTracks,
} from "@livekit/react-native";
import { Track } from "livekit-client";
import { requestRecordingPermissionsAsync } from "expo-audio";
import { client } from "./client";
import {
  useWorkspace,
  type CallConnection,
  type Conversation,
} from "./Workspace";
import { copy as copyStyle } from "./copy";
import { Action, PersonAvatar, Sheet, ui } from "./ConnectUI";
import { conversationName } from "./ConnectList";
import {
  EmptyState,
  ScreenHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
import { colors, metrics, space } from "./mobileTheme";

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

function message(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

function Tracks({ kind }: { kind: string }) {
  const w = useWorkspace();
  const tracks = useTracks([Track.Source.Camera, Track.Source.ScreenShare]);
  const {
    localParticipant,
    isMicrophoneEnabled,
    isCameraEnabled,
    lastMicrophoneError,
    lastCameraError,
  } = useLocalParticipant();
  const [toggling, setToggling] = useState<"" | "microphone" | "camera">("");
  const [problem, setProblem] = useState("");
  async function toggle(device: "microphone" | "camera") {
    setToggling(device);
    setProblem("");
    try {
      if (device === "microphone")
        await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
      else await localParticipant.setCameraEnabled(!isCameraEnabled);
    } catch (e) {
      const text = `Could not change the ${device}: ${message(e)}`;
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
  const visibleTracks = tracks.filter(isTrackReference);
  return (
    <View style={copyStyle.stack}>
      {visibleTracks.length > 0 && (
        <ScrollView
          horizontal
          contentContainerStyle={{ gap: space.sm }}
          accessibilityLabel="Call video feeds"
        >
          {visibleTracks.map((t) => (
            <VideoTrack
              key={t.publication.trackSid}
              trackRef={t}
              style={{ width: 168, aspectRatio: 4 / 3 }}
            />
          ))}
        </ScrollView>
      )}
      <View style={ui.row}>
        <Button
          disabled={!!toggling}
          title={isMicrophoneEnabled ? "Mute microphone" : "Unmute microphone"}
          onPress={() => void toggle("microphone")}
        />
        {kind === "video" && (
          <Button
            disabled={!!toggling}
            title={isCameraEnabled ? "Stop camera" : "Start camera"}
            onPress={() => void toggle("camera")}
          />
        )}
        <Button title="Use speaker" onPress={() => output("speaker")} />
        <Button
          title="Use headset / earpiece"
          onPress={() => output("earpiece")}
        />
      </View>
      {!!deviceError && (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
          style={ui.error}
        >
          {deviceError}
        </Text>
      )}
    </View>
  );
}

function PrivacyCallState() {
  const room = useRoomContext();
  const w = useWorkspace();
  const report = useEffectEvent((text: string) => w.setError(text));
  useEffect(() => {
    if (!w.foreground)
      void Promise.all([
        room.localParticipant.setCameraEnabled(false),
        room.localParticipant.setScreenShareEnabled(false),
      ]).catch((e) => report(e.message));
  }, [w.foreground, room]);
  return null;
}

export function ActiveCall() {
  const w = useWorkspace();
  const { height } = useWindowDimensions();
  useEffect(() => () => stopNativeCall(), [w.call?.call.id]);
  if (!w.call) return null;
  const connection = w.call;
  const leave = () => {
    w.setCall(null);
    stopNativeCall();
  };
  return (
    <LiveKitRoom
      token={connection.token}
      serverUrl={connection.url}
      connect
      audio
      video={connection.call.kind === "video"}
      onDisconnected={leave}
      onError={(e) => w.setError(e.message)}
    >
      <PrivacyCallState />
      <SafeAreaView
        edges={["left", "right", "bottom"]}
        style={[callStyles.active, { maxHeight: Math.floor(height * 0.65) }]}
      >
        <View style={callStyles.activeHeader}>
          <View style={callStyles.activeIdentity}>
            <Text style={mobileUI.sectionTitle} accessibilityRole="header">
              Active {connection.call.kind} call
            </Text>
            <Text style={mobileUI.secondary}>Recording off</Text>
          </View>
          <Button title="Leave call" onPress={leave} />
        </View>
        <ScrollView
          accessibilityLabel="Active call controls"
          keyboardShouldPersistTaps="handled"
          style={callStyles.activeBody}
          contentContainerStyle={copyStyle.stack}
        >
          {w.foreground && <Tracks kind={connection.call.kind} />}
          <Button
            title="End call for everyone"
            onPress={() =>
              void client
                .request(
                  `/companies/${w.company}/calls/${connection.call.id}/end`,
                  "POST",
                  { expectedVersion: connection.call.version },
                )
                .then(() => w.setCall(null))
                .catch((e) => w.setError(e.message))
            }
          />
        </ScrollView>
      </SafeAreaView>
    </LiveKitRoom>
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
  onClose,
}: {
  selected?: string;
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
      <View style={callStyles.search}>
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
      </View>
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
                w.select(item.id);
                onClose();
              }}
            >
              <PersonAvatar name={item.name} />
              <View style={mobileUI.recordBody}>
                <Text style={mobileUI.recordTitle}>{item.name}</Text>
                <Text style={mobileUI.secondary}>{item.type}</Text>
              </View>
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

export default function Calls({ focused = true }: { focused?: boolean }) {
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
  const selected = w.conversations.find(
    (c) => c.id === w.selected && !c.archived,
  );
  const title = (id: string) => {
    const conversation = w.conversations.find((c) => c.id === id);
    return conversation
      ? conversationName(conversation, w.work?.people ?? [])
      : "another conversation";
  };

  async function join(id: string, kind: string) {
    // System permission prompts move the app out of "active", which resets the
    // client generation. Ask first, then capture the generation, so a first
    // join after install is not refused as a company/session change.
    await requestCallPermissions(kind);
    const generation = client.generation;
    const check = () => {
      if (generation !== client.generation || !client.token)
        throw new Error("Company or session changed during call setup.");
    };
    try {
      const connection = await client.request<CallConnection>(
        `/companies/${w.company}/calls/${id}/token`,
        "POST",
        { deviceId: w.device },
      );
      if (connection.call.kind !== kind) {
        await requestCallPermissions(connection.call.kind);
      }
      check();
      if (Platform.OS === "android") {
        if (!NativeModules.SchachCallService)
          throw new Error(
            "Install the current native development build to use calling.",
          );
        await NativeModules.SchachCallService.start();
      }
      await AudioSession.configureAudio({ ios: { defaultOutput: "earpiece" } });
      await AudioSession.startAudioSession();
      check();
      w.setCall(connection);
    } catch (e) {
      stopNativeCall();
      throw e;
    }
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

  function start(kind: CallKind) {
    if (!selected || requesting.current || w.call || !w.device) return;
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

  const canStart = !busy && !w.call && !!w.device && !!selected && !selected.postingBlocked;
  const activeCalls = available.filter((call) => call.state === "active");
  return (
    <View style={copyStyle.stack}>
      <ScreenHeading title="Calls" />
      {!w.device && (
        <StatusNotice
          action={
            <View style={callStyles.controls}>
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
            </View>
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
      {busy && <StatusNotice>Connecting to your call…</StatusNotice>}
      {pending && !busy && (
        <View style={callStyles.recovery}>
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
          <View style={callStyles.controls}>
            <Action
              primary
              disabled={!!w.call || !w.device}
              title={`Retry ${pending.kind} call`}
              onPress={() => void run(pending)}
            />
            <Action
              title="Discard pending call"
              onPress={() => {
                setPendingCall(null);
                setConflict(null);
              }}
            />
          </View>
        </View>
      )}
      <Surface>
        <Text style={mobileUI.filterLabel}>Conversation</Text>
        <View style={callStyles.choiceHeader}>
          {selected ? (
            <View style={callStyles.identity}>
              <PersonAvatar name={title(selected.id)} />
              <View style={mobileUI.recordBody}>
                <Text style={mobileUI.sectionTitle} accessibilityRole="header">
                  {title(selected.id)}
                </Text>
                <Text style={mobileUI.secondary}>
                  {conversationType(selected)}
                </Text>
              </View>
            </View>
          ) : (
            <Text style={mobileUI.secondary}>
              Choose a conversation to start or join a call.
            </Text>
          )}
          <Action
            disabled={busy}
            title={selected ? "Change conversation" : "Choose conversation"}
            onPress={() => setPickerScope(scope)}
          />
        </View>
        {selected?.postingBlocked && (
          <Text style={mobileUI.secondary}>Calls are unavailable in this conversation.</Text>
        )}
        {selected && !selected.postingBlocked && (
          <View style={callStyles.controls}>
            <Action
              disabled={!canStart}
              title="Audio call"
              primary
              style={callStyles.callButton}
              onPress={() => start("audio")}
            />
            <Action
              disabled={!canStart}
              title="Video call"
              style={callStyles.callButton}
              onPress={() => start("video")}
            />
          </View>
        )}
      </Surface>
      {selected && !selected.postingBlocked && !w.call && (
        <Surface>
          <View style={callStyles.choiceHeader}>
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
          </View>
          {!activeCalls.length && !loadError && (
            <Text style={mobileUI.secondary} accessibilityLiveRegion="polite">
              {read.key === readKey
                ? "No calls in progress in this conversation."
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
          onClose={() => setPickerScope("")}
        />
      )}
    </View>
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
    padding: space.md,
    gap: space.sm,
    backgroundColor: colors.successSurface,
  },
  activeHeader: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  activeIdentity: { flexShrink: 1, minWidth: 0, gap: space.xs },
  activeBody: { flexGrow: 0, flexShrink: 1 },
  recovery: {
    padding: space.md,
    gap: space.sm,
    backgroundColor: colors.errorSurface,
    borderRadius: metrics.radius,
  },
} as const;
