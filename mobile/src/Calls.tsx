// The old call screen and the old Calls page. What they do lives in features/calls/engine; only the
// drawing is here.
import { useEffect, useMemo, useState } from "react";
import { resolveStyle, usePalette } from "./design/theme";
import { FlatList, Pressable as NativePressable } from "react-native";
import { Pressable, Text, TextInput, Box } from "./GluestackUI";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { client } from "./client";
import { parseCallMeeting } from "../../shared/communication/callPermissions";
import { CallModerationBar } from "./CallModerationBar";
import { createNoteDraft, type NoteDraft } from "./PrivateMeetingNotes";
import MeetingCallTools from "./MeetingCallTools";
import { confirmAction } from "./confirmAction";
import { NativeCallStage } from "./calls/devices/NativeCallStage";
import { NativeShareControl } from "./calls/devices/NativeShareControl";
import { NativeAudioRoutes } from "./calls/devices/NativeAudioRoutes";
import { MinimizeCallButton, NativeCallSurface, NativeMiniPlayer } from "./calls/stage/NativeMiniPlayer";
import { CallOutlet } from "./calls/stage/callOutlet";
import { BreakoutStatus } from "./CallBreakouts";
import {
  huddleBadge,
  huddleTitle,
  rosterSummary,
  type HuddleState,
} from "../../shared/communication/huddles";
import { VoiceRoomManager } from "./VoiceRoomManager";
import { NativeStagePanel } from "./StagePanel";
import { NativeWebinar } from "./NativeWebinar";
import { useWorkspace, type Conversation } from "./Workspace";
import { copy as copyStyle } from "./copy";
import { useCallRecordingPanel } from "./CallRecording";
import { useCallCaptionsPanel } from "./CallCaptions";
import { useRecordingConsentPrompt } from "./RecordingConsent";
import { recordingActive, recordingStateLabel } from "../../shared/communication/callRecording";
import { Action, PersonAvatar, Sheet, ui } from "./ConnectUI";
import { CallIconButton } from "./ConnectPresentation";
import { TelecomAudioRoutes } from "./callsNative/NativeCallSession";
import { conversationDisplayName as conversationName } from "../../shared/communication/identity";
import {
  EmptyState,
  ScreenHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
import { colors, mediaColors, metrics, space } from "./mobileTheme";
import { CallRoom } from "./features/calls/engine/CallRoom";
import { useCallRoom, type CallRoomState } from "./features/calls/engine/callRoomContext";
import type { CallKind } from "./features/calls/engine/callTypes";
import { callScope } from "./features/calls/engine/pendingCall";
import { useCallLauncher } from "./features/calls/engine/useCallLauncher";
import { useCallMedia } from "./features/calls/engine/useCallMedia";
import micIcon from "../assets/tabs/mic.png";
import micOffIcon from "../assets/tabs/mic-off.png";
import videoIcon from "../assets/tabs/video.png";
import videoOffIcon from "../assets/tabs/video-off.png";
import leaveIcon from "../assets/tabs/log-out.png";
import endIcon from "../assets/tabs/phone-off.png";
import switchCameraIcon from "../assets/tabs/switch-camera.png";

// CallRuntime.tsx and the old screens find the engine under this name.
export type { CallKind, CallStartPlan, PendingCall } from "./features/calls/engine/callTypes";
export { callScope, createPendingCall, pendingInScope, planCallStart } from "./features/calls/engine/pendingCall";
export { connectNativeCall, requestCallPermissions, startNativeChatCall } from "./features/calls/engine/connectCall";
export { callReporterFor, disconnectText } from "./features/calls/engine/callReporting";
export { ACTIVE_CALL_REFRESH_MS } from "./features/calls/engine/useCallLauncher";

function CallControls({ room }: { room: CallRoomState }) {
  const palette = usePalette();
  const w = useWorkspace();
  const { connection, video, listening, canEnd, ending, meeting, facing, deviceScope } = room;
  const { id: callId, kind } = connection.call;
  const media = useCallMedia(room);
  const { talk, talkOn } = media;
  const askToEnd = () =>
    confirmAction({
      title: "End meeting for all",
      description: "End this meeting for everyone?",
      confirmLabel: "End meeting",
    });
  return (
    <>
      {!!media.problem && (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
          style={callStyles.callError}
        >
          {media.problem}
        </Text>
      )}
      {/* T032.02/.03: grant-aware share with an always-visible stop. */}
      {video && !listening && <NativeShareControl kind={kind} publish={room.publish} connected={room.connected} />}
      <Box accessibilityLabel="Active call controls" style={callStyles.callTools}>
        {/* T043: a stage listener publishes nothing and gets no capture controls. */}
        {w.foreground && !listening && (
          <>
            {talkOn && talk ? (
              <NativePressable
                accessibilityRole="button"
                accessibilityLabel="Hold to talk"
                accessibilityState={{ selected: talk.talking }}
                testID="call-hold-to-talk"
                onPressIn={() => void talk.press()}
                onPressOut={() => void talk.release()}
                style={resolveStyle([callStyles.holdToTalk, talk.talking && callStyles.holdToTalkActive], palette)}
              >
                <Text style={[callStyles.holdToTalkText, talk.talking && { color: colors.onAccent }]}>{talk.talking ? "Talking…" : "Hold to talk"}</Text>
              </NativePressable>
            ) : (
              <CallIconButton
                disabled={media.changing}
                label={media.microphoneOn ? "Mute microphone" : "Unmute microphone"}
                icon={media.microphoneOn ? micIcon : micOffIcon}
                tone={media.microphoneOn ? "inCall" : "off"}
                testID="call-microphone"
                onPress={() => void media.toggleMicrophone()}
              />
            )}
            {talk && (
              <Action
                title={talkOn ? "Push to talk: on" : "Push to talk: off"}
                accessibilityLabel="Push to talk"
                selected={talkOn}
                onPress={() => void talk.setEnabled(!talkOn)}
              />
            )}
            {video && (
              <>
                <CallIconButton
                  disabled={media.changing}
                  label={media.cameraOn ? "Stop camera" : "Start camera"}
                  icon={media.cameraOn ? videoIcon : videoOffIcon}
                  tone={media.cameraOn ? "inCall" : "off"}
                  testID="call-camera"
                  onPress={() => void media.toggleCamera()}
                />
                <CallIconButton
                  disabled={!media.canSwitchCamera}
                  label={facing === "user" ? "Switch to rear camera" : "Switch to front camera"}
                  icon={switchCameraIcon}
                  tone="inCall"
                  testID="call-switch-camera"
                  onPress={() => void media.switchCamera()}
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
          fallback={<NativeAudioRoutes callId={callId} kind={kind} scope={deviceScope} onNotice={room.setDeviceNotice} visible={w.foreground} />}
        />
        <CallIconButton
          label="Leave call"
          icon={canEnd ? leaveIcon : endIcon}
          tone={canEnd ? "inCall" : "danger"}
          onPress={room.leave}
        />
        {canEnd && (
          <CallIconButton
            label={ending ? "Ending…" : meeting ? "End meeting for all" : "End call for everyone"}
            icon={endIcon}
            tone="danger"
            disabled={ending}
            onPress={() => void room.end(askToEnd)}
          />
        )}
      </Box>
    </>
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

/** The active call: its connection (CallRoom) and, inside it, its screen. */
export function ActiveCall() {
  const w = useWorkspace();
  const { call } = w;
  // A room move/minimize remounts the view. Keep notes only for this
  // signed-in person's active occurrence and clear on leave or account change.
  const occurrence = parseCallMeeting(call?.meeting)?.occurrenceId;
  const noteScope = occurrence ?? call?.call.id;
  const notes = useMemo(() => ({
    ...createNoteDraft(),
    scope: [w.company, w.session?.user.id, noteScope],
  }), [w.company, w.session?.user.id, noteScope]);
  useEffect(() => () => { notes.write(""); }, [notes]);
  if (!call) return null;
  return (
    <>
      {/* The room is outside the call screen: minimizing keeps it connected. */}
      <CallRoom>
        <ActiveCallScreen notes={notes} />
      </CallRoom>
      <CallOutlet />
    </>
  );
}

/**
 * Stays mounted while the call is minimized. The surface draws its children
 * in the call outlet, outside CallRoom: they get what they need as props.
 */
function ActiveCallScreen({ notes }: { notes: NoteDraft }) {
  const w = useWorkspace();
  const room = useCallRoom();
  const { connection, company, name, video, session, onStage, meeting, moderation, media, interruption, error, deviceNotice, minimized, facing, window: callWindow } = room;
  const { id: callId, kind, conversationId } = connection.call;
  // T044: recording banner, consent and host controls for this call.
  const recording = useCallRecordingPanel(w.company, callId, conversationId, connection.recording);
  // T045: live captions, their consent and the host's controls.
  const captions = useCallCaptionsPanel(w.company, callId, conversationId);
  const nameOf = (id: string) => w.work?.people?.find((person) => person.id === id)?.name;
  return (
    <NativeCallSurface
      minimized={minimized}
      onMinimize={() => callWindow.setMinimized(true)}
      share={{ kind, publish: room.publish, connected: room.connected }}
      style={callStyles.active}
      mini={
        <NativeMiniPlayer
          name={name}
          status={room.reconnecting || room.reconnectEnd ? room.status : interruption.notice || error || deviceNotice || media.notice || room.status}
          video={video && w.foreground}
          facing={facing}
          stage={{ view: callWindow.view, dispatch: callWindow.dispatch, memory: callWindow.memory, media, prioritizeShare: !!meeting }}
          hasCamera={video}
          cameraPaused={interruption.cameraPaused}
          corner={callWindow.corner}
          onCorner={callWindow.setCorner}
          onUserChanged={room.userChanged}
          onReturn={() => callWindow.setMinimized(false)}
          onLeave={room.leave}
        />
      }
    >
      <StatusBar style="light" />
      <Box style={callStyles.activeHeader}>
        <MinimizeCallButton onPress={() => callWindow.setMinimized(true)} />
        <Text style={callStyles.callTitle} accessibilityRole="header">
          {onStage ? "Stage" : session ? (connection.call.mode === "voice_room" ? "Voice room" : "Huddle") : meeting ? (video ? "Video meeting" : "Audio meeting") : video ? "Video call" : "Audio call"}
        </Text>
        <Text numberOfLines={2} style={callStyles.callMeta}>{name}</Text>
      </Box>
      {recording.banner}
      {captions.panel}
      {video && w.foreground ? (
        // T032.03/T041: speaker and gallery views, pin, pages.
        <NativeCallStage facing={facing} window={callWindow} media={media} prioritizeShare={!!meeting} />
      ) : onStage ? null : (
        <Box style={callStyles.audioStage} accessible={false}>
          <PersonAvatar name={name} />
        </Box>
      )}
      {onStage && !!conversationId && (
        <NativeStagePanel
          key={callId}
          company={w.company}
          conversation={conversationId}
          callId={callId}
          userId={w.session?.user.id ?? ""}
          foreground={w.foreground}
          nameOf={(id) => nameOf(id) ?? ""}
          onSources={room.setStageSources}
        />
      )}
      <Box style={callStyles.activeFooter}>
        {!!(media.failure || error) && (
          <Text accessibilityRole="alert" style={callStyles.callError}>{media.failure || error}</Text>
        )}
        <BreakoutStatus company={w.company} state={room.breakouts} textStyle={callStyles.callMeta} />
        {!media.failure && !!(interruption.notice || deviceNotice || media.notice || connection.prejoin?.warning) && (
          <Text style={callStyles.callMeta} accessibilityLiveRegion="polite">
            {interruption.notice || deviceNotice || media.notice || connection.prejoin?.warning}
          </Text>
        )}
        <Text style={callStyles.callMeta} accessibilityLiveRegion="polite">
          {room.status} · {recordingActive(recording.view) ? recordingStateLabel(recording.view.state) : "Recording off"}
        </Text>
        {/* T039: the person's own moderation state and "Unmute me". */}
        {meeting && company && (
          <>
            <CallModerationBar company={company} meetingId={meeting.meetingId} occurrenceId={meeting.occurrenceId} textStyle={callStyles.callMeta} />
            <MeetingCallTools notes={notes} company={company} meetingId={meeting.meetingId} occurrenceId={meeting.occurrenceId} title={name} userId={w.session?.user.id ?? ""} names={(id) => nameOf(id) ?? "Company member"} />
            {!!moderation.notice && <Text accessibilityRole="alert" style={callStyles.callError}>{moderation.notice}</Text>}
          </>
        )}
        {recording.controls}
        {captions.controls}
        <CallControls room={room} />
      </Box>
    </NativeCallSurface>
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

export default function Calls({
  focused = true,
  initialConversation,
  initialKind,
}: { focused?: boolean; initialConversation?: string; initialKind?: CallKind }) {
  const w = useWorkspace();
  const [pickerScope, setPickerScope] = useState("");
  const [pickedConversation, setPickedConversation] = useState<string>();
  const [chatDetails, setChatDetails] = useState<{
    key: string;
    conversation?: Conversation;
    viewer?: boolean;
  }>();
  const scope = callScope(
    client.endpoint,
    w.company,
    w.session?.user.id ?? "",
    w.policyEpoch,
  );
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

  // T044: a recorded call asks for consent here before joining.
  const recordingConsent = useRecordingConsentPrompt();
  const launcher = useCallLauncher({
    conversationId: selected?.id ?? "",
    blocked: callingBlocked,
    active: focused && w.foreground,
    ask: recordingConsent.ask,
  });
  const { busy, pending, conflict, handoff, huddle, loadError, unavailable } = launcher;
  const people = w.work?.people ?? [];
  const nameOf = (id: string) => (id === viewerId ? "You" : people.find((person) => person.id === id)?.name ?? "");
  const canStart = !busy && !w.call && !!w.device && !!selected && !callingBlocked;
  const activeCalls = launcher.running.filter((call) => !initialKind || call.kind === initialKind);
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
      {!!unavailable && selected && !callingBlocked && <StatusNotice tone="error">{unavailable}</StatusNotice>}
      {busy && <StatusNotice>Connecting to your call…</StatusNotice>}
      {recordingConsent.sheet}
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
          {conflict && (
            <Text style={copyStyle.text}>
              Retry or discard it before starting a {conflict.kind} call
              {conflict.conversationId !== pending.conversationId
                ? ` in ${title(conflict.conversationId)}`
                : ""}
              .
            </Text>
          )}
          <Box style={callStyles.controls}>
            <Action
              primary
              disabled={!!w.call || !w.device}
              title={`Retry ${pending.kind} call`}
              onPress={() => void launcher.retry()}
            />
            <Action title="Discard pending call" onPress={launcher.discard} />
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
                onPress={() => void launcher.start(kind)}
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
          onJoin={() => void launcher.joinRoom()}
        />
      )}
      {focused && w.foreground && selected && !w.call && huddle.state?.canManage && (
        <Surface>
          <VoiceRoomManager key={JSON.stringify([scope, selected.id, huddle.state.voiceRoom?.id, huddle.state.voiceRoom?.version])}
            company={w.company} conversation={selected.id} state={huddle.state} onChanged={huddle.reload} />
        </Surface>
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
              onPress={launcher.reload}
            />
          </Box>
          {!activeCalls.length && !loadError && (
            <Text style={mobileUI.secondary} accessibilityLiveRegion="polite">
              {launcher.loaded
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
              onPress={() => void launcher.join(c)}
            />
          ))}
          {!!handoff && (activeCalls.some((c) => c.id === handoff.id) || huddle.state?.session?.call.id === handoff.id) && (
            <>
              <Text style={mobileUI.secondary} accessibilityLiveRegion="polite">
                You are in this call on another device.
              </Text>
              <Action
                title="Move call here"
                primary
                disabled={busy || !!w.call || !w.device}
                onPress={() => void launcher.moveHere(handoff)}
              />
            </>
          )}
          {!!loadError && <StatusNotice tone="error">{loadError}</StatusNotice>}
        </Surface>
      )}
      <Text style={mobileUI.secondary}>
        When a host starts recording, a recording indicator stays visible to everyone in the call.
      </Text>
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
    backgroundColor: mediaColors.stage,
  },
  activeHeader: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    gap: space.xs,
    alignItems: "center",
  },
  callTitle: { ...mobileUI.sectionTitle, color: mediaColors.label, textAlign: "center" },
  callMeta: { ...mobileUI.secondary, color: mediaColors.muted, textAlign: "center" },
  callError: { ...mobileUI.secondary, color: "#FFDAD3", textAlign: "center" },
  audioStage: { flex: 1, alignItems: "center", justifyContent: "center" },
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
