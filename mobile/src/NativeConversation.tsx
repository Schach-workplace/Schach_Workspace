import { attributedAuthor, automatedLabel } from "../../shared/communication/attribution";
import { ChatCallControls, ConversationTools, connectStyle, conversationType } from "./ConnectPresentation";
import type { CallKind } from "./Calls";
import { randomUUID } from "expo-crypto";
import { startChatCall, supportsNativeCalls } from "./CallRuntime";
import { useRecordingConsentPrompt } from "./RecordingConsent";
import ChatCallHistory, { chatEntries, isChatCall, type ChatEntry } from "./ChatCallHistory";
import NativeMeetingInvitationCard from "./NativeMeetingInvitationCard";
import { conversationParticipantNames } from "../../shared/communication/identity";
import {
  attachmentUnavailable,
  chatMediaBody,
  unavailableAttachmentLabel,
  unavailableAttachmentText,
  type AttachmentTransfer,
} from "../../shared/communication/media";
import { IntelligenceSheet } from "./IntelligenceLauncher";
import KeyboardFrame from "./KeyboardFrame";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { FlatList } from "react-native";
import { Pressable, Text, Box, Image } from "./GluestackUI";
import { colors } from "./mobileTheme";
import checkIcon from "../assets/tabs/check.png";
import checkCheckIcon from "../assets/tabs/check-check.png";
import { router, useLocalSearchParams } from "expo-router";
import { client } from "./client";
import { messageReceipt, receiptLabel } from "../../shared/communication/receipts";
import ReceiptSettings from "./ReceiptSettings";
import LastSeenSettings from "./LastSeenSettings";
import ExternalGuests, { ExternalChannelNotice } from "./ExternalGuests";
import { EXTERNAL_CHANNEL_BADGE, externalBadge, withExternalNames } from "../../shared/communication/externalChannels";
import RoomNotificationSettings from "./RoomNotificationSettings";
import {
  Page,
  useWorkspace,
  type Message,
  type Conversation,
} from "./Workspace";
import { Action, PersonAvatar, Sheet, ui } from "./ConnectUI";
import { conversationName, SearchSheet } from "./ConnectList";
import NativeComposer from "./NativeComposer";
import ChatRecording from "./ChatRecording";
import VoiceWaveforms from "./VoiceWaveforms";
import { threadClosedText } from "../../shared/communication/threads";
import { NativeThreadControls, NativeThreadList } from "./ThreadSheets";
import Media, { AttachmentProgress } from "./Media";
import { captureOwner, chatCaptureScope } from "./capture";
import ChatPicture from "./ChatPicture";
import Publication from "./PublicationSheet";
import LinkedWork from "./LinkedWork";
import { canSeeSessions } from "./sessionAccess";
import { ConversationSessions } from "./ConversationSessions";
import RoomAutomations from "./RoomAutomations";
import MeetingRecap from "./MeetingRecap";
import Structured from "./Structured";
import ChatControls from "./ChatControls";
import RichText from "./RichText";
import { useConnectCapabilities, useMessageFormat } from "./messageFormat";
import { ForwardSheet, ScheduledMessages, useScheduledMessages } from "./ScheduleForward";
import { forwardSourceText, omittedAttachmentsText } from "../../shared/communication/scheduling";
import { messageMentionTargets, messagePreview } from "../../shared/communication/richText";
import type { MessageLinkTarget } from "../../shared/communication/messageLink";
import ChannelDetails from "./ChannelDetails";
import CallRecordings from "./CallRecordings";
import CallTranscripts from "./CallTranscripts";
import {
  CHANNEL_TYPE_LABELS,
  channelType,
  type NavRoom,
} from "../../shared/communication/spaces";
import ConversationExport from "./ConversationExport";
import KnowledgeTabs, { KnowledgeLinkCards } from "./KnowledgeTabs";
import { ConversationActivity } from "./presence";
import { copy as copyStyle } from "./copy";
import { notAvailableText } from "./features/shell/accessRule";
import { conversationRights, readOnlyText } from "./features/chat/logic/conversationRights";
import { useConversationHistory, useHistoryEvents } from "./features/chat/logic/useConversationHistory";
import { useConversationRealtime } from "./features/chat/logic/useConversationRealtime";
import { useMessageJump } from "./features/chat/logic/useMessageJump";
import { useReadPosition, useReceipts } from "./features/chat/logic/useReceipts";
import { useSendMessage } from "./features/chat/logic/useSendMessage";
import { useSourceGuard, type OpenChat } from "./features/chat/logic/useSourceGuard";
import { useThread } from "./features/chat/logic/useThread";
export default function NativeConversation() {
  return <VoiceWaveforms><ConversationContent /></VoiceWaveforms>;
}

function displayBody(message: Message) {
  if (message.removed) return "Message removed";
  return chatMediaBody(message.body, message);
}

function ConversationContent() {
  const w = useWorkspace();
  const userId = w.session?.user.id ?? "";
  const chat: OpenChat = {
    company: w.company,
    conversation: w.selected,
    userId,
    foreground: w.foreground,
    policyEpoch: w.policyEpoch,
  };
  const { messageId: target, recordId } = useLocalSearchParams<{
    messageId?: string;
    recordId?: string;
  }>();
  const messageFormat = useMessageFormat(w.company, userId);
  // T027: scheduled send and forwarding, offered once the server advertises them.
  const capabilities = useConnectCapabilities(w.company, userId);
  const schedules = useScheduledMessages(w.company, userId, !!capabilities?.scheduledSend);
  const guard = useSourceGuard(chat);
  const { root } = guard;
  const { reply, actions, controls, publication, conversion, recordSource } = guard.picked;
  const position = useReadPosition<ChatEntry>(chat, target);
  const history = useConversationHistory({
    chat,
    guard,
    position,
    onBoundary: () => w.invalidatePrivateViews(),
  });
  const { conversation, members, mine, messages, calls, hasMore, olderBusy, error, setError, draftScope } = history;
  const entries = useMemo(
    () => chatEntries(messages, calls, hasMore).reverse(),
    [messages, calls, hasMore],
  );
  const receipts = useReceipts<ChatEntry>({
    chat,
    device: w.device ?? "",
    isAlive: guard.isAlive,
    history,
    position,
    hasEntries: entries.length > 0,
  });
  const threads = useThread({ guard, foreground: w.foreground, onFailed: history.sourceFailed });
  const { thread } = threads;
  const jump = useMessageJump({
    guard,
    selected: w.selected,
    target,
    indexOf: (messageId) => entries.findIndex((m) => m.id === messageId && !isChatCall(m)),
    history,
    position,
    thread: threads,
  });
  const sender = useSendMessage({ chat, guard, history, thread: threads, scheduleKey: schedules.key });
  useConversationRealtime({ chat, history, onReceipts: receipts.refresh });
  const { readOnly: disabled, reason, forum, forwardable, canExport, canMentionAll } = conversationRights({
    conversation,
    mine,
    companyRole: w.work?.me.role,
    foreground: w.foreground,
    forwarding: !!capabilities?.forwarding,
  });
  const [forwarding, setForwarding] = useState<Message | null>(null);
  const [startingCall, setStartingCall] = useState(false);
  // T044: a recorded call asks for consent in this chat before joining.
  const recordingConsent = useRecordingConsentPrompt();
  const [recapCall, setRecapCall] = useState("");
  const callAttempt = useRef<{ root: string; kind: CallKind; retryKey: string } | undefined>(undefined);
  const starting = useRef(false);
  const [settings, setSettings] = useState(false);
  const [assistance, setAssistance] = useState(false);
  const [search, setSearch] = useState(false);
  const [exporting, setExporting] = useState(false);
  // T048: the "Files and boards" sheet (a board link opens its board, also of another readable room).
  const [knowledge, setKnowledge] = useState<{ conversationId: string; boardId: string } | null>(null);
  const [records, setRecords] = useState(false);
  const [showMentions, setShowMentions] = useState(false);
  const [mediaRequested, setMedia] = useState(false);
  const [attachmentTransfer, setAttachmentTransfer] = useState<AttachmentTransfer | null>(null);
  const capture = captureOwner(chatCaptureScope(w.company, w.selected));
  const pendingPreview = useSyncExternalStore(capture.subscribe, capture.shouldPresentPreview);
  const media = mediaRequested || pendingPreview || attachmentTransfer !== null;
  const [playingRecording, setPlayingRecording] = useState("");
  const [picture, setPicture] = useState<{ messageId: string; imageId: string } | null>(null);
  function closeSheets() {
    setRecords(false);
    setForwarding(null);
    setPicture(null);
    setKnowledge(null);
    setRecapCall("");
    setSettings(false);
    setAssistance(false);
    setExporting(false);
    setSearch(false);
    setShowMentions(false);
    setMedia(false);
    setAttachmentTransfer(null);
  }
  useHistoryEvents(history, {
    sourcesChanged(changed, created) {
      const { ids, untouched } = guard.resetSources(changed, created, threads.sources);
      threads.sourcesChanged(ids, untouched);
    },
    applied: receipts.applied,
    roomClosed() {
      threads.drop();
      jump.drop();
      receipts.forget();
      closeSheets();
    },
  });
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active && recordId) setRecords(true);
    });
    return () => {
      active = false;
    };
  }, [recordId]);
  const roomTitle = (id?: string) => {
    const room = id ? w.conversations.find((c) => c.id === id) : undefined;
    return room ? conversationName(room, w.work?.people ?? []) : undefined;
  };
  // T052: external authors join the name map already labelled as external.
  const names = withExternalNames(conversationParticipantNames(conversation, w.work?.people ?? [], members), [
    ...messages,
    thread?.root,
    ...(thread?.messages ?? []),
  ]);
  const picturedMessage = picture && (
    messages.find((m) => m.id === picture.messageId) ??
    thread?.messages.find((m) => m.id === picture.messageId)
  );
  const activePicture = w.foreground &&
    picturedMessage &&
    !picturedMessage.removed &&
    picturedMessage.conversationId === w.selected &&
    picturedMessage.images?.find((image) => image.id === picture?.imageId);
  const attachments = (message: Message, layer: "history" | "thread" = "history") => w.foreground && !message.removed && message.mediaIds?.map((id) => {
    if (attachmentUnavailable(message, id))
      return (
        <Text key={id} style={ui.subtitle} accessibilityLabel={unavailableAttachmentLabel}>
          {unavailableAttachmentText}
        </Text>
      );
    const image = message.images?.find((file) => file.id === id);
    const recording = message.recordings?.find((file) => file.id === id);
    if (recording) {
      const key = layer + ":" + id;
      return (
        <ChatRecording
          key={id}
          company={w.company}
          conversation={w.selected}
          recording={recording}
          active={!media && playingRecording === key && (thread ? layer === "thread" : layer === "history")}
          onPlay={() => setPlayingRecording(key)}
          onDownload={() => void Media.download(w.company, w.selected, id).catch((e) => setError(e.message))}
        />
      );
    }
    return image ? (
      <Pressable
        key={id}
        accessibilityRole="button"
        accessibilityLabel="Open shared image"
        onPress={() => setPicture({ messageId: message.id, imageId: id })}
      >
        <ChatPicture company={w.company} conversation={w.selected} image={image} thumbnail />
      </Pressable>
    ) : (
      <Action
        key={id}
        title="Download attachment"
        onPress={() => void Media.download(w.company, w.selected, id).catch((e) => setError(e.message))}
      />
    );
  });
  const title = conversation
    ? conversationName(conversation, w.work?.people ?? [])
    : error === notAvailableText ? "Conversation" : "Checking access…";
  /** T021.03: a message link opens through the scoped thread read. */
  function openMessageLink(target: Partial<MessageLinkTarget> & { conversationId: string; messageId: string }) {
    if (target.companyId && target.companyId !== w.company) {
      w.setError("This message link belongs to another workspace. Switch workspace to open it.");
      return;
    }
    openOther(target.conversationId, target.messageId);
  }
  function openOther(id: string, messageId?: string) {
    w.select(id);
    router.replace({
      pathname: "/chat/[id]",
      params: { id, company: w.company, messageId },
    });
  }
  function openCalls(kind?: CallKind) {
    router.push({
      pathname: "/calls",
      params: { company: w.company, conversation: w.selected, kind },
    });
  }
  async function callChat(kind: CallKind) {
    if (disabled || w.call || starting.current) return;
    if (!supportsNativeCalls() || !w.device) {
      openCalls(kind);
      return;
    }
    starting.current = true;
    setStartingCall(true);
    const previous = callAttempt.current;
    const attempt = previous?.root === history.accessKey && previous.kind === kind
      ? previous
      : { root: history.accessKey, kind, retryKey: randomUUID() };
    callAttempt.current = attempt;
    try {
      const connection = await startChatCall(w.company, w.selected, w.device, kind, attempt.retryKey, guard.isSameChat, recordingConsent.ask);
      if (guard.isSameChat()) w.setCall(connection);
      callAttempt.current = undefined;
    } catch (error) {
      if (guard.isAlive()) w.setError(error instanceof Error ? error.message : "Could not start the call.");
    } finally {
      starting.current = false;
      setStartingCall(false);
    }
  }
  return (
    <Page scroll={false} safeBottom showCompanyHeader={false} fill>
      <KeyboardFrame>
        <Box style={connectStyle.chatHeader}>
          <Box style={connectStyle.chatIdentityRow}>
            {conversation && (
              <PersonAvatar name={conversation.kind === "channel" ? "#" : title} />
            )}
            <Box style={connectStyle.chatIdentity}>
              <Text accessibilityRole="header" numberOfLines={2} style={ui.title}>
                {title}
              </Text>
              {conversation && (
                <Text style={ui.subtitle}>
                  {conversation.kind === "channel" && !conversation.archived
                    ? CHANNEL_TYPE_LABELS[channelType(conversation as Conversation & NavRoom)!]
                    : conversationType(conversation)}{" "}
                  ·{" "}
                  {members.length}{" "}
                  {members.length === 1 ? "participant" : "participants"}
                </Text>
              )}
              {conversation?.externalShared && (
                <Text style={[ui.metadata, { fontWeight: "700" }]}>{EXTERNAL_CHANNEL_BADGE}</Text>
              )}
              {conversation?.kind === "channel" && !!conversation.topic && (
                <Text style={ui.subtitle} numberOfLines={2}>
                  {conversation.topic}
                </Text>
              )}
              {forum && (
                <Text style={ui.subtitle}>
                  This is a forum: each new message starts a topic.
                </Text>
              )}
            </Box>
            {!disabled && <ChatCallControls disabled={!!w.call || startingCall} onCall={(kind) => void callChat(kind)} />}
            {conversation && (
            <ConversationTools
              actions={[
                { title: "Details", open: () => setSettings(true) },
                { title: forum ? "Forum topics" : "Threads", open: () => threads.setListOpen(true) },
                { title: "AI Chat", testID: "workspace-ai-chat", disabled: !w.foreground, open: () => router.push({
                  pathname: "/ai-chat", params: { company: w.company },
                }) },
                { title: "Local assistance", open: () => setAssistance(true) },
                { title: "Files and boards", open: () => setKnowledge({ conversationId: w.selected, boardId: "" }) },
                ...(canExport ? [{
                  title: "Export messages",
                  open: () => setExporting(true),
                }] : []),
              ]}
              disabled={disabled}
              onSearch={() => setSearch(true)}
              onRecords={() => setRecords(true)}
              onMentions={() => setShowMentions(true)}
              onCall={() => openCalls()}
            />
            )}
          </Box>
        </Box>
        {exporting && canExport && conversation && (
          <ConversationExport
            root={root}
            version={conversation.version}
            messages={messages}
            timezone={w.work?.company?.timezone}
            current={() => history.isStill(conversation.version, "owner", mine?.epoch)}
            onClose={() => setExporting(false)}
          />
        )}
        {assistance && (
          <IntelligenceSheet
            onClose={() => setAssistance(false)}
            choices={messages.filter((m) => !m.removed).flatMap((m) => [
              {
                label: "Message: " + messagePreview(m.body, { format: m.format }),
                source: {
                  kind: "message" as const,
                  id: m.id,
                  conversationId: w.selected,
                  expectedRevision: m.revision,
                  selectedFieldSet: "body",
                },
              },
              ...(m.mediaIds ?? []).map((id) => ({
                label: "Attached audio from selected message",
                source: {
                  kind: "voice_media" as const,
                  id,
                  parentId: m.id,
                  conversationId: w.selected,
                  expectedRevision: m.revision,
                  selectedFieldSet: "audio",
                },
              })),
            ])}
          />
        )}
        {startingCall && !recordingConsent.sheet && <Text accessibilityLiveRegion="polite" style={ui.metadata}>Starting call…</Text>}
        {recordingConsent.sheet}
        {(!!jump.notice || jump.searching) && (
          <Box style={connectStyle.messageRow}>
            <Text accessibilityLiveRegion="polite" style={ui.subtitle}>
              {jump.searching ? "Finding the message…" : jump.notice}
            </Text>
            {!!jump.notice && <Action title="Dismiss" quiet onPress={jump.dismissNotice} />}
          </Box>
        )}
        {!!error && (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
            style={ui.error}
          >
            {error}
          </Text>
        )}
          <FlatList<ChatEntry>
            ref={position.listRef}
            data={entries}
            inverted={entries.length > 0}
            keyExtractor={(m) => m.id}
            style={ui.history}
            contentContainerStyle={[ui.historyBody, connectStyle.history]}
            maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 70 }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
            showsHorizontalScrollIndicator={false}
            viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
            {...receipts.list}
            onEndReachedThreshold={0.2}
            scrollEventThrottle={16}
            onScrollToIndexFailed={jump.onScrollToIndexFailed}
            ListFooterComponent={
              <Box style={copyStyle.stack}>
                {hasMore && (
                  <Action
                    title={
                      olderBusy
                        ? "Loading older messages…"
                        : "Load older messages"
                    }
                    busy={olderBusy}
                    onPress={() =>
                      void history.older().catch(history.olderFailed)
                    }
                  />
                )}
                {!entries.length && conversation && !error && (
                  <Box style={ui.empty}>
                    <Text accessibilityRole="header" style={ui.title}>
                      {disabled ? "No messages yet" : "Start the conversation"}
                    </Text>
                    <Text style={ui.subtitle}>
                      {conversation.public
                        ? "Messages are visible to all active company members."
                        : "Messages and files stay with conversation participants."}
                    </Text>
                  </Box>
                )}
              </Box>
            }
            renderItem={({ item: m, index }) => {
              const previous = entries[index + 1];
              const day = (!previous ||
                new Date(previous.createdAt).toDateString() !== new Date(m.createdAt).toDateString()) && (
                <Text style={ui.day}>
                  {new Date(m.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
                </Text>
              );
              if (isChatCall(m)) return (
                <Box key={m.id}>
                  {day}
                  <ChatCallHistory
                    call={m}
                    user={w.session?.user.id}
                    onCall={!disabled && !w.call && !startingCall && m.state !== "active" ? () => void callChat(m.kind) : undefined}
                    onRecap={() => setRecapCall(m.id)}
                  />
                </Box>
              );
              const name = names[m.senderId] ?? "Company member";
              const own = m.senderId === w.session?.user.id;
              const body = displayBody(m);
              const receipt = own && !m.removed ? messageReceipt(receipts.receiptView, m.sequence) : null;
              const receiptText = receiptLabel(receipt, conversation?.kind, (id) => names[id] ?? "Company member");
              return (
                <Box key={m.id}>
                  {day}
                  <Box
                    style={[
                      ui.message,
                      connectStyle.message,
                      own && connectStyle.ownMessage,
                    ]}
                  >
                    {!own && <PersonAvatar name={name} />}
                    <Box style={connectStyle.messageContent}>
                      <Box style={[connectStyle.messageRow, own && connectStyle.ownRow]}>
                        <Text style={ui.name}>{own ? "You" : m.external?.name ?? name}</Text>
                        {!!m.automation && !m.removed && (
                          <Text style={ui.metadata}>{automatedLabel(m.automation)}</Text>
                        )}
                        <Text style={ui.metadata}>
                          {m.external ? `${externalBadge(m.external)} · ` : ""}
                          {new Date(m.createdAt).toLocaleTimeString(undefined, {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                          {m.revision > 1 && !m.removed ? " · edited" : ""}
                        </Text>
                        {!body && !m.removed && (
                          <Pressable accessibilityRole="button" accessibilityLabel={`More actions for media from ${own ? "you" : name}`} style={connectStyle.mediaMenu} onPress={() => guard.pick("actions", m)}>
                            <Text accessible={false} style={ui.metadata}>⋯</Text>
                          </Pressable>
                        )}
                      </Box>
                      {!m.removed && m.format === "meeting-invitation" ? <NativeMeetingInvitationCard company={w.company} conversation={w.selected} message={m.id} foreground={w.foreground} /> : (body || m.replyToId) && <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={
                          m.removed
                            ? "Message removed"
                            : `${attributedAuthor(own ? "You" : name, m.automation)}: ${
                                (body === m.body
                                  ? messagePreview(body, { format: m.format, mentions: messageMentionTargets(m, names) }, 1000)
                                  : body) || "Media"
                              }`
                        }
                        accessibilityHint={
                          m.removed ? undefined : "Opens message actions."
                        }
                        disabled={m.removed}
                        onPress={() => guard.pick("actions", m)}
                        onLongPress={() => guard.pick("actions", m)}
                        style={({ pressed }) => [
                          ui.bubble,
                          connectStyle.bubble,
                          own ? ui.ownBubble : undefined,
                          own ? connectStyle.sentBubble : connectStyle.receivedBubble,
                          pressed && connectStyle.pressed,
                        ]}
                      >
                        {!!m.replyToId && (
                          <Text style={ui.subtitle}>↳ In a thread</Text>
                        )}
                        {m.forwardedFrom && !m.removed && (
                          <Text style={ui.subtitle}>
                            ↪ {m.forwardedFrom.accessible
                              ? forwardSourceText(m.forwardedFrom, roomTitle(m.forwardedFrom.conversationId))
                              : forwardSourceText(m.forwardedFrom)}
                            {m.forwardedFrom.omittedAttachments
                              ? ` · ${omittedAttachmentsText(m.forwardedFrom.omittedAttachments)}`
                              : ""}
                          </Text>
                        )}
                        <Box style={connectStyle.messageRow}>
                          {m.removed || body !== m.body ? (
                            <Text style={[ui.body, connectStyle.bubbleBody]}>
                              {body}
                            </Text>
                          ) : (
                            <Box style={connectStyle.bubbleBody}>
                              <RichText
                                body={body}
                                format={m.format}
                                mentions={messageMentionTargets(m, names)}
                                server={client.endpoint}
                                onMessageLink={openMessageLink}
                                textStyle={ui.body}
                              />
                            </Box>
                          )}
                          {!m.removed && (
                            <Text accessible={false} style={ui.metadata}>⋯</Text>
                          )}
                        </Box>
                      </Pressable>}
                      {!m.removed && body === m.body && (
                        <KnowledgeLinkCards
                          body={m.body}
                          companyId={w.company}
                          canOpenConversation={(id) => w.conversations.some((c) => c.id === id)}
                          onOpenBoard={(target) => setKnowledge(target)}
                        />
                      )}
                      {attachments(m)}
                      {receipt && (
                        <Box
                          accessible
                          accessibilityRole="image"
                          accessibilityLabel={receiptText}
                          accessibilityLiveRegion={m.sequence === receipts.lastOwnSequence ? "polite" : "none"}
                          style={connectStyle.messageReceipt}
                        >
                          {conversation?.kind !== "dm" && receipt.state === "seen" && (
                            <Text accessible={false} style={ui.metadata}>{receiptText}</Text>
                          )}
                          <Image
                            accessible={false}
                            testID="message-receipt-icon"
                            source={receipt.state === "sent" ? checkIcon : checkCheckIcon}
                            style={[
                              connectStyle.receiptIcon,
                              { tintColor: receipt.state === "seen" ? colors.receiptSeen : colors.secondary },
                            ]}
                          />
                        </Box>
                      )}
                    </Box>
                  </Box>
                </Box>
              );
            }}
          />
        {!!position.newCount && (
          <Action
            title={position.newCount + " new messages"}
            onPress={receipts.showNewest}
          />
        )}

        <Box>
          {attachmentTransfer && <AttachmentProgress transfer={attachmentTransfer} />}
          {conversation && !disabled && (
            <ConversationActivity
              company={w.company}
              room={draftScope.conversationId}
              draftScope={draftScope}
              names={names}
              peerId={conversation.kind === "dm" ? conversation.peerId : undefined}
            />
          )}
          {conversation &&
            (disabled ? (
              <>
              {capabilities?.scheduledSend && (
                <ScheduledMessages
                  company={w.company}
                  storeKey={schedules.key}
                  rows={schedules.rows}
                  conversationId={w.selected}
                  reload={schedules.reload}
                  editable={false}
                />
              )}
              <Text style={[ui.subtitle, connectStyle.readOnlyComposer]}>
                {reason && readOnlyText[reason]}
              </Text>
              </>
            ) : (
              <>
              {capabilities?.scheduledSend && (
                <ScheduledMessages
                  company={w.company}
                  storeKey={schedules.key}
                  rows={schedules.rows}
                  conversationId={w.selected}
                  reload={schedules.reload}
                />
              )}
              {!!sender.notice && (
                <Text accessibilityLiveRegion="polite" style={ui.subtitle}>
                  {sender.notice}
                </Text>
              )}
              {conversation?.externalShared && <ExternalChannelNotice />}
              <NativeComposer
                durable
                format={messageFormat}
                scope={draftScope}
                disabled={disabled}
                onSchedule={capabilities?.scheduledSend ? sender.schedule : undefined}
                reply={reply}
                onClearReply={() => sender.chooseReply(null)}
                members={members}
                names={names}
                canMentionAll={canMentionAll}
                onMedia={() => {
                  setPlayingRecording("");
                  setAttachmentTransfer(null);
                  setMedia(true);
                }}
                onSend={sender.send}
              />
              </>
            ))}
        </Box>
      </KeyboardFrame>
      {showMentions && (
        <Sheet
          title="Mentions in loaded history"
          scroll={false}
          onClose={() => setShowMentions(false)}
        >
          <Text style={copyStyle.text}>
            Only currently loaded history is included.
          </Text>
          <FlatList
            data={messages.filter(
              (m) =>
                !m.removed &&
                (m.mentionAll ||
                  m.mentionIds?.includes(w.session?.user.id ?? "")),
            )}
            keyExtractor={(m) => m.id}
            showsVerticalScrollIndicator={false}
            ListEmptyComponent={
              <Text style={copyStyle.text}>No mentions in loaded history.</Text>
            }
            renderItem={({ item: m }) => (
              <Action
                title={(m.mentionAll ? "@all · " : "") + messagePreview(m.body, { format: m.format })}
                onPress={() => {
                  setShowMentions(false);
                  openOther(w.selected, m.id);
                }}
              />
            )}
          />
          {hasMore && (
            <Action
              title="Load older mentions"
              disabled={olderBusy}
              onPress={() => void history.older().catch(history.failed)}
            />
          )}
        </Sheet>
      )}
      {!!recapCall && conversation && (
        <MeetingRecap key={recapCall} call={recapCall} onClose={() => setRecapCall("")} />
      )}
      {settings && conversation && (
        <Sheet title="Conversation details" onClose={() => setSettings(false)}>
          <LinkedWork
            key={guard.sourceEpoch}
            conversation={w.selected}
            onSource={(id) => {
              setSettings(false);
              openOther(w.selected, id);
            }}
          />
          {w.foreground && !w.call && !conversation.archived && conversation.kind === "channel" &&
            canSeeSessions(conversation.historyVisibility, conversation.permissions?.joined) && (
            <ConversationSessions company={w.company} conversation={conversation.id} userId={userId}
              foreground={w.foreground} nameOf={id => names[id] ?? "Company member"} />
          )}
          {conversation.kind !== "dm" && <RoomAutomations conversation={w.selected} />}
          <ChannelDetails
            conversation={conversation}
            onChanged={async () => {
              await w.refresh();
              await history.load();
            }}
          />
          {/* T044: this room's call recordings (hidden on older servers and when none). */}
          <CallRecordings company={w.company} conversationId={conversation.id} />
          {/* T045: this room's caption transcripts. */}
          <CallTranscripts company={w.company} conversationId={conversation.id} />
          <ChatControls
            conversation={conversation}
            members={members}
            message={null}
            onRefresh={async () => {
              await w.refresh();
              await history.load();
            }}
            onClose={() => setSettings(false)}
          />
          {conversation.kind !== "channel" && !conversation.public && (
            <ReceiptSettings limited={!receipts.seenByRoom} />
          )}
          {conversation.kind === "dm" && <LastSeenSettings />}
          <RoomNotificationSettings company={w.company} conversationId={conversation.id} />
          {conversation.kind === "channel" && (
            <ExternalGuests
              key={JSON.stringify([w.company, conversation.id])}
              fullHistoryAllowed={conversation.historyVisibility === "full"}
              company={w.company}
              conversationId={conversation.id}
              onChanged={async () => {
                await w.refresh();
                await history.load();
              }}
            />
          )}
        </Sheet>
      )}
      {knowledge && (
        <Sheet
          title={knowledge.conversationId === w.selected ? "Files and boards" : `Files and boards · ${roomTitle(knowledge.conversationId) ?? "another conversation"}`}
          onClose={() => setKnowledge(null)}
        >
          <KnowledgeTabs
            key={`${knowledge.conversationId}:${knowledge.boardId}`}
            companyId={w.company}
            userId={w.session?.user.id ?? ""}
            conversationId={knowledge.conversationId}
            initialBoardId={knowledge.boardId}
          />
        </Sheet>
      )}
      {search && (
        <SearchSheet
          conversation={w.selected}
          onClose={() => setSearch(false)}
          onOpen={(id, messageId) => {
            setSearch(false);
            openOther(id, messageId);
          }}
        />
      )}
      {media && (
        <Sheet
          title="Attachments & voice notes"
          compact
          busy={attachmentTransfer !== null}
          onClose={() => {
            capture.dismissPreview();
            setMedia(false);
          }}
        >
          {conversation?.externalShared && <ExternalChannelNotice />}
          <Media
            company={w.company}
            conversation={w.selected}
            disabled={disabled}
            onTransfer={setAttachmentTransfer}
            onSent={async () => {
              await history.load();
              setAttachmentTransfer(null);
              setMedia(false);
            }}
          />
        </Sheet>
      )}
      {activePicture && (
        <Sheet
          title="Image preview"
          onClose={() => setPicture(null)}
          keyboard={false}
          scroll={false}
        >
          <ChatPicture company={w.company} conversation={w.selected} image={activePicture} />
          <Action
            title="Download original"
            onPress={() => void Media.download(w.company, w.selected, activePicture.id).catch((e) => setError(e.message))}
          />
        </Sheet>
      )}
      {(records || recordSource) && (
        <Sheet
          title="Conversation records"
          onClose={() => {
            setRecords(false);
            guard.pick("recordSource", null);
          }}
        >
          <Structured
            source={recordSource}
            conversation={conversation ?? undefined}
            members={members}
            sourceReady={
              !disabled &&
              guard.isCurrent() &&
              !!recordSource &&
              !recordSource.removed &&
              recordSource.conversationId === conversation?.id
            }
            recordId={recordId}
            onClose={() => {
              setRecords(false);
              guard.pick("recordSource", null);
            }}
          />
        </Sheet>
      )}
      {publication && conversation && (
        <Sheet
          keyboard
          title="Publish selected message"
          onClose={() => guard.pick("publication", null)}
        >
          <Publication
            conversation={conversation}
            source={publication}
            onClose={() => guard.pick("publication", null)}
          />
        </Sheet>
      )}
      {conversion && conversation && (
        <Sheet
          keyboard
          title="Create task from message"
          onClose={() => guard.pick("conversion", null)}
        >
          <Publication
            only="task"
            conversation={conversation}
            source={conversion}
            onClose={() => guard.pick("conversion", null)}
          />
        </Sheet>
      )}
      {controls && conversation && (
        <Sheet
          title="Edit, reaction & reminder"
          onClose={() => guard.pick("controls", null)}
        >
          <ChatControls
            conversation={conversation}
            members={members}
            message={controls}
            format={messageFormat}
            onRefresh={history.load}
            onClose={() => guard.pick("controls", null)}
          />
        </Sheet>
      )}
      {threads.listOpen && conversation && !thread && (
        <Sheet
          title={forum ? "Forum topics" : "Threads"}
          onClose={() => threads.setListOpen(false)}
        >
          <NativeThreadList
            forum={forum}
            forumTags={conversation.forumTags ?? []}
            command={(path, method, body) => client.request(root + path, method, body)}
            names={names}
            preview={(m) =>
              m.removed
                ? "Message removed"
                : messagePreview(displayBody(m), { format: m.format, mentions: messageMentionTargets(m, names) }, 200) || "Media"
            }
            onOpen={(m) => {
              threads.setListOpen(false);
              void threads.open(m);
            }}
          />
        </Sheet>
      )}
      {threads.closed && !thread && (
        <Sheet
          compact
          title={threads.closed === "removed" ? "Thread closed" : "Thread unavailable"}
          onClose={threads.dismissClosed}
        >
          <Text accessibilityRole="alert" style={ui.body}>
            {threadClosedText(threads.closed)}
          </Text>
        </Sheet>
      )}
      {thread && !activePicture && !actions && !controls && (
        <Sheet
          keyboard
          scroll={false}
          title={forum ? "Topic" : "Thread"}
          onClose={threads.close}
        >
          {!messages.some((m) => m.id === thread.root.id) && (
            <Action
              title="Show in conversation"
              quiet
              onPress={() => {
                threads.close();
                jump.start(thread.root.id);
              }}
            />
          )}
          <NativeThreadControls
            summary={threads.summary}
            offeredTags={conversation?.forumTags ?? []}
            command={(path, method, body) => client.request(root + path, method, body)}
            onSummary={threads.summaryChanged}
          />
          {!!thread.root.automation && !thread.root.removed && (
            <Text style={ui.metadata}>{automatedLabel(thread.root.automation)}</Text>
          )}
          {!!displayBody(thread.root) && <Text style={ui.quote}>{displayBody(thread.root)}</Text>}
          {attachments(thread.root, "thread")}
          <FlatList
            data={thread.messages}
            keyExtractor={(m) => m.id}
            // Keep the first visible reply in place when older replies are prepended.
            maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
            ListHeaderComponent={
              thread.hasOlder ? (
                <Action
                  title={threads.olderBusy ? "Loading older replies…" : "Load older replies"}
                  quiet
                  disabled={threads.olderBusy}
                  onPress={() => void threads.loadOlder()}
                />
              ) : undefined
            }
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            ListEmptyComponent={
              <Text style={copyStyle.text}>
                No replies yet. Keep this discussion together.
              </Text>
            }
            renderItem={({ item: m }) => {
              const own = m.senderId === w.session?.user.id;
              return (
                <Box style={[connectStyle.message, own && connectStyle.ownMessage]}>
                  <Box style={[
                    ui.bubble,
                    connectStyle.bubble,
                    own && ui.ownBubble,
                    own ? connectStyle.sentBubble : connectStyle.receivedBubble,
                  ]}>
                    <Box style={connectStyle.messageRow}>
                      <Text style={ui.name}>
                        {own ? "You" : m.external?.name ?? names[m.senderId] ?? "Company member"}
                        {m.external ? ` · ${externalBadge(m.external)}` : ""}
                      </Text>
                      {!!m.automation && !m.removed && (
                        <Text style={ui.metadata}>{automatedLabel(m.automation)}</Text>
                      )}
                      {/* T021/T022: replies share the timeline's message actions. */}
                      {!m.removed && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`More actions for reply from ${own ? "you" : names[m.senderId] ?? "Company member"}`}
                          style={connectStyle.mediaMenu}
                          onPress={() => guard.pick("actions", m)}
                        >
                          <Text accessible={false} style={ui.metadata}>⋯</Text>
                        </Pressable>
                      )}
                    </Box>
                    {!!displayBody(m) &&
                      (m.removed || displayBody(m) !== m.body ? (
                        <Text style={ui.body}>{displayBody(m)}</Text>
                      ) : (
                        <RichText
                          body={m.body}
                          format={m.format}
                          mentions={messageMentionTargets(m, names)}
                          server={client.endpoint}
                          onMessageLink={openMessageLink}
                          textStyle={ui.body}
                        />
                      ))}
                    {attachments(m, "thread")}
                  </Box>
                </Box>
              );
            }}
          />
          {conversation?.externalShared && !disabled && <ExternalChannelNotice />}
          <NativeComposer
            durable
            format={messageFormat}
            scope={{ ...draftScope, threadRootId: thread.root.id }}
            disabled={disabled}
            reply={thread.root}
            members={members}
            names={names}
            canMentionAll={canMentionAll}
            onSend={sender.sendReply}
          />
        </Sheet>
      )}
      {forwarding && conversation && (
        <ForwardSheet
          company={w.company}
          message={forwarding}
          sourceConversationId={conversation.id}
          sourceTitle={conversationName(conversation, w.work?.people ?? [])}
          rooms={w.conversations}
          label={(room) => conversationName(room, w.work?.people ?? [])}
          onClose={() => setForwarding(null)}
          onForwarded={(destination) => {
            setForwarding(null);
            sender.setNotice(`Forwarded to ${conversationName(destination, w.work?.people ?? [])}.`);
          }}
        />
      )}
      {actions && (
        <Sheet title="Message actions" onClose={() => guard.pick("actions", null)}>
          {/* T021: links inside a bubble are reachable here, outside the bubble button. */}
          <Box style={ui.quote}>
            {displayBody(actions) === actions.body ? (
              <RichText
                body={actions.body}
                format={actions.format}
                mentions={messageMentionTargets(actions, names)}
                server={client.endpoint}
                onMessageLink={(target) => {
                  guard.pick("actions", null);
                  openMessageLink(target);
                }}
              />
            ) : (
              <Text numberOfLines={4}>{displayBody(actions)}</Text>
            )}
          </Box>
          <Box style={connectStyle.sheetSection}>
            <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Conversation</Text>
            <Action
              title="Reply"
              variant="tertiary"
              quiet={false}
              disabled={disabled}
              onPress={() => {
                sender.chooseReply(actions);
                guard.pick("actions", null);
              }}
            />
            <Action
              title="Open thread"
              onPress={() => {
                void threads.open(actions);
                guard.pick("actions", null);
              }}
            />
            {capabilities?.forwarding && !actions.removed && (
              <Action
                title="Forward"
                accessibilityLabel={forwardable ? "Forward" : "Forward (this conversation does not allow forwarding)"}
                disabled={!forwardable}
                onPress={() => {
                  setForwarding(actions);
                  guard.pick("actions", null);
                }}
              />
            )}
            <Action
              title="Save privately"
              onPress={() => {
                void client
                  .request(root + "/messages/" + actions.id + "/save", "POST", {
                    saved: true,
                  })
                  .catch((e) => setError(e.message));
                guard.pick("actions", null);
              }}
            />
            <Action
              title="Edit, reaction & reminder"
              onPress={() => {
                guard.pick("controls", actions);
                guard.pick("actions", null);
              }}
            />
          </Box>
          <Box style={connectStyle.sheetSection}>
            <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Work from this message</Text>
            <Action
              title="Request acknowledgement / poll / decision"
              disabled={disabled}
              onPress={() => {
                guard.pick("recordSource", actions);
                guard.pick("actions", null);
              }}
            />
            <Action
              title="Create task"
              disabled={disabled || actions.removed}
              onPress={() => {
                guard.pick("conversion", actions);
                guard.pick("actions", null);
              }}
            />
            <Action
              title="Publish request / expense draft"
              disabled={disabled || actions.removed}
              onPress={() => {
                guard.pick("publication", actions);
                guard.pick("actions", null);
              }}
            />
          </Box>
        </Sheet>
      )}
    </Page>
  );
}
