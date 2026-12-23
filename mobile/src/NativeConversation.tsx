import { attributedAuthor, automatedLabel } from "../../shared/communication/attribution";
import { ChatCallControls, ConversationTools, connectStyle, conversationType } from "./ConnectPresentation";
import type { CallKind } from "./Calls";
import { randomUUID } from "expo-crypto";
import { startChatCall, supportsNativeCalls } from "./CallRuntime";
import { useRecordingConsentPrompt } from "./RecordingConsent";
import ChatCallHistory, { chatEntries, isChatCall, type ChatCall, type ChatEntry } from "./ChatCallHistory";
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
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Platform, FlatList } from "react-native";
import { Pressable, Text, Box, Image } from "./GluestackUI";
import { colors } from "./mobileTheme";
import checkIcon from "../assets/tabs/check.png";
import checkCheckIcon from "../assets/tabs/check-check.png";
import { router, useLocalSearchParams } from "expo-router";
import { client } from "./client";
import { acquireRealtime, type RealtimeLease } from "./realtime";
import type { RealtimeHint, RealtimeSync } from "../../shared/communication/realtime";
import {
  messageReceipt,
  parseReceipts,
  ReceiptReporter,
  receiptLabel,
  seenByEligible,
  syncChanges,
  type ReceiptsView,
} from "../../shared/communication/receipts";
import ReceiptSettings from "./ReceiptSettings";
import LastSeenSettings from "./LastSeenSettings";
import ExternalGuests, { ExternalChannelNotice } from "./ExternalGuests";
import { EXTERNAL_CHANNEL_BADGE, externalBadge, withExternalNames } from "../../shared/communication/externalChannels";
import RoomNotificationSettings from "./RoomNotificationSettings";
import { notificationsChanged } from "./notifications";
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
import {
  ConversationHistory,
  mergeMessages,
  replayRecovery,
  type HistoryCheckpoint,
} from "./conversationSync";
import {
  olderRepliesRevoked,
  threadFromPage,
  threadPath,
  withOlderReplies,
  type ThreadPage,
  type ThreadView,
} from "../../shared/communication/pagination";
import {
  MESSAGE_UNAVAILABLE_TEXT,
  jumpStep,
  messageAnchorPath,
  parseMessageAnchor,
  parseThreadSummary,
  threadActionPath,
  threadClosedKind,
  threadClosedText,
  threadReadTarget,
  type MessageAnchor,
  type ThreadClosedKind,
  type ThreadSummary,
} from "../../shared/communication/threads";
import { NativeThreadControls, NativeThreadList } from "./ThreadSheets";
import {
  clearConversationDrafts,
  clearDraftSources,
  readDraft,
  writeDraft,
  readHistoryPosition,
  readReplayCheckpoint,
  writeReplayCheckpoint,
  writeHistoryPosition,
} from "./conversationDrafts";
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
import ChatControls, { type Member } from "./ChatControls";
import RichText from "./RichText";
import { useConnectCapabilities, useMessageFormat } from "./messageFormat";
import { ForwardSheet, ScheduledMessages, useScheduledMessages } from "./ScheduleForward";
import {
  forwardSourceText,
  omittedAttachmentsText,
  scheduledCreatePath,
  scheduledStore,
  scheduleRequest,
  type ScheduledMessage,
} from "../../shared/communication/scheduling";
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
import { offlineStore } from "../../shared/communication/offline";
import { isRefused, notAvailableText } from "./features/shell/accessRule";
export default function NativeConversation() {
  return <VoiceWaveforms><ConversationContent /></VoiceWaveforms>;
}

function displayBody(message: Message) {
  if (message.removed) return "Message removed";
  return chatMediaBody(message.body, message);
}

function ConversationContent() {
  const w = useWorkspace();
  const root = `/companies/${w.company}/conversations/${w.selected}`;
  const messageFormat = useMessageFormat(w.company, w.session?.user.id ?? "");
  // T027: scheduled send and forwarding, offered once the server advertises them.
  const capabilities = useConnectCapabilities(w.company, w.session?.user.id ?? "");
  const schedules = useScheduledMessages(w.company, w.session?.user.id ?? "", !!capabilities?.scheduledSend);
  const [forwarding, setForwarding] = useState<Message | null>(null);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [callHistory, setCallHistory] = useState<{ root: string; calls: ChatCall[] }>();
  const [startingCall, setStartingCall] = useState(false);
  // T044: a recorded call asks for consent in this chat before joining.
  const recordingConsent = useRecordingConsentPrompt();
  const [recapCall, setRecapCall] = useState("");
  const callAttempt = useRef<{ root: string; kind: CallKind; retryKey: string } | undefined>(undefined);
  const starting = useRef(false);
  const [members, setMembers] = useState<Member[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [reply, setReply] = useState<Message | null>(null);
  const [actions, setActions] = useState<Message | null>(null);
  const [scheduleNotice, setScheduleNotice] = useState("");
  const [controls, setControls] = useState<Message | null>(null);
  const [settings, setSettings] = useState(false);
  const [assistance, setAssistance] = useState(false);
  const [search, setSearch] = useState(false);
  const [exporting, setExporting] = useState(false);
  // T048: the "Files and boards" sheet (a board link opens its board, also of another readable room).
  const [knowledge, setKnowledge] = useState<{ conversationId: string; boardId: string } | null>(null);
  const [publication, setPublication] = useState<Message | null>(null);
  const [conversion, setConversion] = useState<Message | null>(null);
  const [recordSource, setRecordSource] = useState<Message | null>(null);
  const [records, setRecords] = useState(false);
  const [sourceEpoch, setSourceEpoch] = useState(0);
  const [showMentions, setShowMentions] = useState(false);
  const [mediaRequested, setMedia] = useState(false);
  const [attachmentTransfer, setAttachmentTransfer] = useState<AttachmentTransfer | null>(null);
  const capture = captureOwner(chatCaptureScope(w.company, w.selected));
  const pendingPreview = useSyncExternalStore(capture.subscribe, capture.shouldPresentPreview);
  const media = mediaRequested || pendingPreview || attachmentTransfer !== null;
  const [playingRecording, setPlayingRecording] = useState("");
  const [picture, setPicture] = useState<{ messageId: string; imageId: string } | null>(null);
  const [thread, setThread] = useState<ThreadView<Message> | null>(null);
  const [olderRepliesBusy, setOlderRepliesBusy] = useState(false);
  // T022: the open thread's follow/unread/forum summary, the closed notice
  // after its root is removed, the thread list sheet and a message jump.
  const [threadSummary, setThreadSummary] = useState<ThreadSummary | null>(null);
  // Why the open thread closed: its root was removed, or the reader lost it.
  const [threadClosed, setThreadClosed] = useState<ThreadClosedKind | null>(null);
  const [threadList, setThreadList] = useState(false);
  const [jump, setJump] = useState<{ anchor: MessageAnchor; pages: number } | null>(null);
  const [jumpNotice, setJumpNotice] = useState("");
  const threadReadSent = useRef(0);
  const jumpOldest = useRef(0);
  const [error, setError] = useState("");
  const known = useRef<{
    epoch: number;
    role: string;
    version: number;
    historyFromSequence: number;
    revisions: Map<string, number>;
  } | null>(null);
  const historyView = useRef<FlatList<ChatEntry>>(null);
  const callHistoryKey = `${root}:${w.session?.user.id}:${w.policyEpoch}`;
  const entries = useMemo(
    () => chatEntries(messages, w.foreground && callHistory?.root === callHistoryKey ? callHistory.calls : [], hasMore).reverse(),
    [messages, callHistory, callHistoryKey, hasMore, w.foreground],
  );
  const [newCount, setNewCount] = useState(0);
  const lastSequence = useRef(0);
  const previousScrollTop = useRef(0);
  const requestedOlderFrom = useRef("");
  const viewed = useRef(0);
  const readSent = useRef(0);
  // T017.01: this device's applied (delivered) watermark per room, coalesced
  // and monotonic. Delivery only: read stays on the legacy /read endpoint,
  // sent only while the latest messages are on screen in the foreground.
  const receiptReporter = useRef<ReceiptReporter | null>(null);
  const receiptDevice = useRef("");
  receiptDevice.current = w.device ?? "";
  const userId = w.session?.user.id ?? "";
  const mine = members.find((m) => m.userId === userId);
  useEffect(() => {
    if (!w.company || !userId) return;
    const company = w.company;
    const reporter = new ReceiptReporter(async (update) => {
      const deviceId = receiptDevice.current;
      // Without a registered device there is no delivery receipt: drop it.
      if (!deviceId || update.applied === undefined)
        throw Object.assign(Error("No device registration."), { status: 400 });
      return client.requestReceipt<{ applied: number; read: number }>(
        `/companies/${company}/connect/v2/receipts`,
        "POST",
        { deviceId, conversationId: update.conversationId, applied: update.applied },
      );
    });
    receiptReporter.current = reporter;
    return () => {
      reporter.dispose();
      if (receiptReporter.current === reporter) receiptReporter.current = null;
    };
  }, [w.company, userId]);
  // T017.03/.04: receipt watermarks for own messages, refreshed when the
  // gateway says receipts this user may see changed.
  const [receipts, setReceipts] = useState<{ scope: string; view: ReceiptsView } | null>(null);
  const [receiptSync, setReceiptSync] = useState(0);
  const lastOwnSequence = messages.reduce(
    (n, m) => (m.senderId === userId && !m.removed ? Math.max(n, m.sequence) : n),
    0,
  );
  const seenByRoom = seenByEligible(
    conversation,
    members.filter((m) => m.active !== false).length,
  );
  const receiptsAllowed = seenByRoom && !!userId && !!conversation && conversation.id === w.selected && !conversation.postingBlocked;
  const receiptScope = `${callHistoryKey}:${conversation?.version}:${mine?.epoch}:${mine?.role}:${mine?.historyFromSequence}`;
  useEffect(() => {
    if (!receiptsAllowed || !lastOwnSequence || !w.foreground) return;
    let current = true;
    client
      .requestReceipt<unknown>(root + "/receipts")
      .then((raw) => {
        if (current) setReceipts({ scope: receiptScope, view: parseReceipts(raw) });
      })
      .catch(() => {
        // Receipts are optional (older servers have no endpoint): none shown.
        if (current) setReceipts(null);
      });
    return () => {
      current = false;
    };
  }, [root, receiptScope, receiptsAllowed, lastOwnSequence, receiptSync, w.foreground]);
  useEffect(() => {
    previousScrollTop.current = 0;
    requestedOlderFrom.current = "";
  }, [root]);
  const { messageId: target, recordId } = useLocalSearchParams<{
    messageId?: string;
    recordId?: string;
  }>();
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active && recordId) setRecords(true);
    });
    return () => {
      active = false;
    };
  }, [recordId]);
  const draftScope = useMemo(
    () => ({
      serverOrigin: client.endpoint,
      companyId: w.company,
      userId: w.session?.user.id ?? "",
      conversationId: w.selected,
    }),
    [w.company, w.session?.user.id, w.selected],
  );
  function chooseReply(message: Message | null) {
    writeDraft(draftScope, { replyToId: message?.id ?? "" });
    setReply(message);
  }
  const engine = useRef<ConversationHistory<Message> | null>(null);
  const historyLane = useRef<Promise<void> | null>(null);
  // The room that already had its one immediate re-snapshot after a replay
  // rejection (T016.04); "" when none. Reset on success, on any other
  // failure, and when the room effect ends (room change or background).
  const resnapshot = useRef("");
  const [olderBusy, setOlderBusy] = useState(false);
  const atBottom = useRef(false);
  const followLatest = useRef(!target);
  const dragged = useRef(false);
  const movingOlder = useRef(false);
  const historySize = useRef({ content: 0, viewport: 0 });
  useLayoutEffect(() => {
    followLatest.current = !target;
    dragged.current = false;
    movingOlder.current = false;
    atBottom.current = false;
    viewed.current = 0;
    historySize.current.content = 0;
  }, [root, w.foreground, target]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const owner = useRef({
    root,
    foreground: w.foreground,
    generation: client.generation,
  });
  const sourceRequest = useRef(0);
  const pendingSources = useRef(new Set<string>());
  const sourceChanges = useRef({
    revision: 0,
    versions: new Map<string, number>(),
  });
  useLayoutEffect(() => {
    owner.current = {
      root,
      foreground: w.foreground,
      generation: client.generation,
    };
    sourceRequest.current++;
    pendingSources.current = new Set();
    sourceChanges.current = { revision: 0, versions: new Map() };
  }, [root, w.foreground]);
  const current = () =>
    alive.current &&
    owner.current.root === root &&
    owner.current.foreground &&
    owner.current.generation === client.generation;
  function beginSource(id: string, knownRoot = "") {
    const request = ++sourceRequest.current;
    const ownership = owner.current;
    const history = engine.current;
    const launched = sourceChanges.current.revision;
    const requested = [id, knownRoot].filter(Boolean);
    pendingSources.current = new Set(requested);
    return (result?: { root: Message; messages: Message[] }) => {
      if (
        !current() ||
        ownership !== owner.current ||
        history !== engine.current ||
        request !== sourceRequest.current
      )
        return false;
      const dependencies = result
        ? [
            ...requested,
            result.root.id,
            result.root.replyToId,
            ...result.messages.flatMap((m) => [m.id, m.replyToId]),
          ]
        : requested;
      return dependencies.every(
        (id) =>
          !id || (sourceChanges.current.versions.get(id) ?? 0) <= launched,
      );
    };
  }
  // T019: in an announcement channel the server lets only owners and
  // moderators post (messages, media, reactions, responses and calls).
  // T022.03: a forum channel lists its root messages as topics.
  const forum = conversation?.kind === "channel" && conversation.layout === "forum";
  const announcementOnly =
    conversation?.postingPolicy === "announcement" &&
    conversation.permissions?.post === false;
  const disabled =
    !conversation ||
    w.work?.me.role === "viewer" ||
    mine?.role === "viewer" ||
    !!conversation.archived ||
    !!conversation.postingBlocked ||
    announcementOnly;
  useEffect(() => {
    // A dispatched schedule arrives as an ordinary message with its client ID.
    const me = w.session?.user.id;
    for (const m of messages)
      if (m.senderId === me && m.clientMessageId) scheduledStore.delivered(schedules.key, m.clientMessageId);
  }, [messages, schedules.key, w.session?.user.id]);
  // The source room's policy allows forwarding out (the server checks again).
  const forwardable =
    !!capabilities?.forwarding &&
    !!conversation &&
    (conversation.forwarding === "selected" || (conversation.public && conversation.historyVisibility !== "from_join"));
  const roomTitle = (id?: string) => {
    const room = id ? w.conversations.find((c) => c.id === id) : undefined;
    return room ? conversationName(room, w.work?.people ?? []) : undefined;
  };
  const canExport = w.foreground && !disabled && mine?.role === "owner" &&
    conversation?.forwarding === "selected";
  function resetSources(ids: string[], created?: ReadonlySet<string>) {
    if (created) {
      const dependencies = [
        reply,
        actions,
        controls,
        publication,
        conversion,
        recordSource,
        thread?.root,
        ...(thread?.messages ?? []),
      ].filter((m): m is Message => !!m);
      const invalid = ids.filter((id) => !created.has(id));
      for (const dependency of dependencies) {
        const fresh = engine.current?.messages.find(
          (m) => m.id === dependency.id,
        );
        if (fresh && (fresh.removed || fresh.revision !== dependency.revision))
          invalid.push(dependency.id);
      }
      ids = [...new Set(invalid)];
      if (thread && !dependencies.some((m) => ids.includes(m.id))) {
        const additions =
          engine.current?.messages.filter(
            (m) => m.replyToId === thread.root.id,
          ) ?? [];
        if (additions.length)
          setThread({
            ...thread,
            messages: mergeMessages(thread.messages, additions),
          });
      }
    }
    if (ids.length) {
      const revision = ++sourceChanges.current.revision;
      for (const id of ids) sourceChanges.current.versions.set(id, revision);
    }
    if (ids.some((id) => pendingSources.current.has(id))) {
      sourceRequest.current++;
      pendingSources.current.clear();
    }
    clearDraftSources(w.company, w.session?.user.id ?? "", w.selected, ids);
    if (ids.length) setSourceEpoch((n) => n + 1);
    const affected = (m: Message | null) => m && ids.includes(m.id);
    if (affected(reply)) setReply(null);
    if (affected(actions)) setActions(null);
    if (affected(controls)) setControls(null);
    if (affected(publication)) setPublication(null);
    if (affected(conversion)) setConversion(null);
    if (affected(recordSource)) setRecordSource(null);
    if (thread && affected(thread.root)) {
      // T022: a changed root drops the thread at once and only says it is
      // closed when the scoped read confirms the root is gone.
      const rootId = thread.root.id;
      setThread(null);
      void Promise.resolve().then(() => checkClosed(rootId));
    } else if (thread?.messages.some((m) => ids.includes(m.id))) setThread(null);
  }
  const callbacks = useRef({ resetSources, acknowledge });
  useLayoutEffect(() => {
    callbacks.current = { resetSources, acknowledge };
  });
  async function updateHistory() {
    if (!w.selected || !w.foreground) return;
    const ownership = owner.current;
    const valid = () => current() && ownership === owner.current;
    const meta = await client.request<{
      conversation: Conversation;
      members: Member[];
      permissions?: Conversation["permissions"];
    }>(root);
    if (!valid()) return;
    // T019: the server's room permissions travel with the conversation.
    if (meta.permissions)
      meta.conversation = { ...meta.conversation, permissions: meta.permissions };
    const me = meta.members.find((m) => m.userId === w.session?.user.id),
      old = known.current;
    if (
      old &&
      (old.epoch !== (me?.epoch ?? 0) ||
        old.role !== (me?.role ?? "") ||
        old.version !== meta.conversation.version ||
        old.historyFromSequence !== (me?.historyFromSequence ?? 0))
    ) {
      clearConversationDrafts(w.company, w.session?.user.id ?? "", w.selected);
      engine.current?.dispose();
      engine.current = null;
      setMessages([]);
      setConversation(null);
      w.invalidatePrivateViews();
      return;
    }
    const policyKey = JSON.stringify([
      meta.conversation.version,
      me?.epoch,
      me?.role,
      me?.historyFromSequence,
    ]);
    const saved = readHistoryPosition(draftScope);
    if (saved?.policyKey && saved.policyKey !== policyKey)
      clearConversationDrafts(w.company, w.session?.user.id ?? "", w.selected);
    writeHistoryPosition(draftScope, { policyKey });
    known.current = {
      epoch: me?.epoch ?? 0,
      role: me?.role ?? "",
      version: meta.conversation.version,
      historyFromSequence: me?.historyFromSequence ?? 0,
      revisions: new Map(),
    };
    let h = engine.current;
    if (!h) {
      h = new ConversationHistory<Message>(
        (path) =>
          path.endsWith("/thread")
            ? client.requestThread(root + path)
            : client.request(root + path),
        (ids, created) => {
          if (!valid()) return;
          callbacks.current.resetSources(ids, created);
          const latest = h!.messages.at(-1)?.sequence ?? 0;
          if (
            lastSequence.current > 0 &&
            !followLatest.current &&
            latest > lastSequence.current
          )
            setNewCount((n) => n + latest - lastSequence.current);
          lastSequence.current = latest;
          setMessages([...h!.messages]);
          setHasMore(h!.hasMore);
          const replyId = readDraft(draftScope).replyToId;
          const restored = h!.messages.find(
            (m) => m.id === replyId && !m.removed,
          );
          if (restored) setReply(restored);
        },
        { resolveSources: true },
      );
      engine.current = h;
      // T016.03: resume from the applied checkpoint (memory only) when the
      // room policy is unchanged; the server re-validates its cursor.
      const saved = readReplayCheckpoint<HistoryCheckpoint<Message>>(
        draftScope,
        policyKey,
      );
      if (saved) await h.resume(saved);
      else await h.bootstrap();
    } else await h.sync();
    if (!valid()) return;
    writeReplayCheckpoint(draftScope, policyKey, h.checkpoint());
    // T017.01: everything applied here is delivered to this device; it is
    // not read until it is viewed (acknowledge()).
    const applied = h.messages.reduce((n, m) => Math.max(n, m.sequence), 0);
    if (applied > 0) receiptReporter.current?.note(w.selected, { applied });
    resnapshot.current = "";
    setConversation(meta.conversation);
    setMembers(meta.members);
    setError("");
    await client.request<{ calls: ChatCall[] }>(root + "/calls?history=1")
      .then(({ calls }) => {
        if (valid()) setCallHistory({ root: callHistoryKey, calls: calls ?? [] });
      })
      .catch(() => {});
  }
  function history() {
    if (historyLane.current) return historyLane.current;
    const p = updateHistory();
    historyLane.current = p;
    void p
      .finally(() => {
        if (historyLane.current === p) historyLane.current = null;
      })
      // Also when a sheet or the composer asked for this read.
      .catch((e: Error) => {
        if (isRefused(e)) clear(e);
      });
    return p;
  }
  function reloadHistory() {
    if (current()) void history().catch(clear);
  }
  /** The room is refused or gone for this person: nothing of it stays (G-SHELL-C08). */
  function dropRoom() {
    clearConversationDrafts(w.company, w.session?.user.id ?? "", w.selected);
    engine.current?.dispose();
    engine.current = null;
    known.current = null;
    resnapshot.current = "";
    sourceRequest.current++;
    pendingSources.current.clear();
    jumpRequest.current++;
    lastSequence.current = 0;
    setConversation(null);
    setMessages([]);
    setMembers([]);
    setCallHistory(undefined);
    setReceipts(null);
    setHasMore(false);
    setNewCount(0);
    setThread(null);
    setThreadSummary(null);
    setThreadClosed(null);
    setThreadList(false);
    setJump(null);
    setReply(null);
    setActions(null);
    setControls(null);
    setPublication(null);
    setConversion(null);
    setRecordSource(null);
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
  /** One thread or message is refused. The room itself is judged by its own read. */
  function clearThread(e: Error) {
    if (!isRefused(e)) clear(e);
    else if (current()) setError(e.message);
  }
  function clear(e: Error) {
    if (!current()) return;
    if (isRefused(e)) {
      dropRoom();
      setError(notAvailableText);
      return;
    }
    const recovery = replayRecovery(e);
    const room = w.selected;
    if (recovery === "snapshot") {
      // Position only (expired, gap, too far behind, signature or key
      // mismatch): the read was authorized, so drafts and the view stay.
      engine.current?.dispose();
      engine.current = null;
      writeReplayCheckpoint(draftScope, "", null);
      if (resnapshot.current !== room) {
        resnapshot.current = room;
        setTimeout(reloadHistory, 0);
        return;
      }
    } else if (recovery === "boundary") {
      // An authorization boundary (another user, session or company,
      // rejoin, access or policy change): clear, then snapshot now.
      clearConversationDrafts(w.company, w.session?.user.id ?? "", room);
      engine.current?.dispose();
      engine.current = null;
      setConversation(null);
      setMessages([]);
      w.invalidatePrivateViews();
      if (resnapshot.current !== room) {
        resnapshot.current = room;
        setTimeout(reloadHistory, 0);
        return;
      }
    } else resnapshot.current = "";
    setError(e.message);
  }
  const reload = useEffectEvent(reloadHistory);
  const clearEvent = useEffectEvent(clear);
  // T024: a queued send the server just stored appears in the open room.
  useEffect(
    () =>
      offlineStore.onDelivered((item) => {
        if (item.companyId === w.company && item.conversationId === w.selected) reload();
      }),
    [w.company, w.selected],
  );
  useEffect(() => {
    if (!w.foreground || !w.selected) return;
    let disposed = false;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    void Promise.resolve().then(() => reload());
    const timer = setInterval(() => {
      reload();
      // Without gateway sync frames, seen-by is refreshed with the poll.
      if (!lease) setReceiptSync((n) => n + 1);
    }, 15000);
    const refetch = () => {
      setMessages([]);
      setConversation(null);
      void engine.current
        ?.reconcileLoadedRange()
        .then(() => reload())
        .catch(clearEvent);
    };
    // One handler for v1 room-stream and v2 company-socket hints; both
    // carry only IDs and kinds and the payload is always refetched.
    const handle = (hint: RealtimeHint, seen: { last: number }) => {
      if (
        hint.conversationId !== w.selected ||
        !["ready", "changed", "refetch_required"].includes(hint.kind)
      )
        return;
      if (hint.kind === "changed") {
        if (!Number.isSafeInteger(hint.eventSequence) || hint.eventSequence! <= seen.last) return;
        seen.last = hint.eventSequence!;
      }
      if (hint.kind === "refetch_required") refetch();
      else reload();
    };
    // v1 fallback: the per-conversation stream (servers without gateway v2).
    const connect = () => {
      if (disposed || !client.endpoint || !client.token) return;
      const url = new URL(client.endpoint);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.pathname = "/api" + root + "/stream";
      const NativeSocket = WebSocket as unknown as {
        new (
          url: string,
          protocols?: string[],
          options?: { headers: Record<string, string> },
        ): WebSocket;
      };
      socket =
        Platform.OS === "web"
          ? new WebSocket(url.href)
          : new NativeSocket(url.href, undefined, {
              headers: { Authorization: "Bearer " + client.token },
            });
      const seen = { last: 0 };
      socket.onmessage = (e) => {
        if (disposed) return;
        try {
          handle(JSON.parse(String(e.data)) as RealtimeHint, seen);
        } catch {}
      };
      socket.onclose = (e) => {
        if (disposed) return;
        if (e.code === 1008) refetch();
        retry = setTimeout(connect, 2000);
      };
      socket.onerror = () => socket?.close();
    };
    // v2 (T015): follow this chat on the shared company socket, which
    // reconnects with backoff and turns revocation into refetch_required.
    // A 404 or failed upgrade falls back to the v1 stream.
    let lease: RealtimeLease | null = null;
    const stops: (() => void)[] = [];
    const fallback = () => {
      for (const stop of stops.splice(0)) stop();
      lease?.release();
      lease = null;
      connect();
    };
    if (typeof WebSocket !== "undefined") {
      lease = acquireRealtime(w.company);
      if (!lease || lease.connection.status === "unavailable") fallback();
      else {
        const seen = { last: 0 };
        // Baseline: the shared socket's last frame (it may be reused after
        // a release). Without one, the first frame counts as a change.
        let lastSync: RealtimeSync | null = lease.connection.sync ?? null;
        stops.push(
          lease.connection.subscribe(w.selected, (hint) => {
            if (!disposed) handle(hint, seen);
          }),
          // T017.04: another device of this user read something (refetch
          // members, so this device's own read watermark converges) or
          // receipts this user may see changed (refetch seen-by).
          lease.connection.onSync((sync) => {
            if (disposed) return;
            const changed = syncChanges(lastSync, sync);
            lastSync = sync;
            if (changed.read) reload();
            if (changed.receipts) setReceiptSync((n) => n + 1);
          }),
          lease.connection.onStatus((status) => {
            if (!disposed && status === "unavailable") fallback();
          }),
        );
      }
    }
    return () => {
      disposed = true;
      clearInterval(timer);
      if (retry) clearTimeout(retry);
      socket?.close();
      for (const stop of stops.splice(0)) stop();
      lease?.release();
      engine.current?.dispose();
      engine.current = null;
      historyLane.current = null;
      known.current = null;
      resnapshot.current = "";
    };
  }, [root, w.foreground, w.selected, draftScope]);
  async function older() {
    if (olderBusy) return;
    followLatest.current = false;
    movingOlder.current = false;
    setOlderBusy(true);
    try {
      await engine.current?.older();
    } finally {
      if (alive.current) setOlderBusy(false);
    }
  }
  function olderFailed(e: Error) {
    if (isRefused(e)) clear(e);
    else setError(e.message);
  }
  async function acknowledge() {
    if (
      !alive.current ||
      !w.foreground ||
      !atBottom.current ||
      viewed.current <= Math.max(readSent.current, mine?.readSequence ?? 0)
    )
      return;
    const sequence = viewed.current;
    readSent.current = sequence;
    try {
      await client.request(root + "/read", "POST", { sequence });
      notificationsChanged(); // T026: the icon badge follows the read.
    } catch (e) {
      readSent.current = mine?.readSequence ?? 0;
      // Refused: the read of the room says if the room is gone or only this mark.
      if (isRefused(e)) reloadHistory();
      else clear(e as Error);
    }
  }
  function followLatestLayout() {
    const { content, viewport } = historySize.current;
    if (!entries.length || !followLatest.current || content <= 0 || viewport <= 0)
      return;
    // The newest row is measured in the first window at native offset zero.
    historyView.current?.scrollToOffset({ offset: 0, animated: false });
    if (previousScrollTop.current < 70) {
      atBottom.current = true;
      void acknowledge();
    }
  }
  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: { item: ChatEntry }[] }) => {
      viewed.current = Math.max(
        0,
        ...viewableItems.map(({ item }) => isChatCall(item) ? 0 : item.sequence),
      );
      void callbacks.current.acknowledge();
    },
    [],
  );
  const openTarget = useEffectEvent(() => {
    const valid = beginSource(target ?? "");
    if (!target || !conversation) return;
    if (landOn(target)) return;
    // An unloaded source opens through the scoped thread read (T021.03);
    // "Show in conversation" there pages history to it (T022.04).
    void client
      .requestThread<ThreadPage<Message> & { thread?: unknown }>(root + threadPath(target))
      .then((v) => {
        if (valid(v)) adoptThread(v);
      })
      .catch((e) => {
        if (valid()) clearThread(e);
      });
  });
  // T022.04: re-authorize the message's anchor, then page older history until
  // the exact message is loaded, or say plainly that it is not available.
  const jumpRequest = useRef(0);
  function startJump(messageId: string) {
    setJumpNotice("");
    setJump(null);
    if (landOn(messageId)) return;
    const request = ++jumpRequest.current;
    const valid = () => current() && request === jumpRequest.current;
    void client
      .request<unknown>(root + messageAnchorPath(messageId))
      .then((v) => {
        if (!valid()) return;
        const anchor = parseMessageAnchor(v);
        if (anchor && (!anchor.conversationId || anchor.conversationId === w.selected))
          setJump({ anchor, pages: 0 });
        else setJumpNotice(MESSAGE_UNAVAILABLE_TEXT);
      })
      .catch(() => {
        if (valid()) setJumpNotice(MESSAGE_UNAVAILABLE_TEXT);
      });
  }
  function checkClosed(rootId: string) {
    const ownership = owner.current;
    const valid = () => current() && ownership === owner.current;
    void client
      .requestThread<ThreadPage<Message>>(root + threadPath(rootId))
      .then((v) => {
        if (valid() && v.root.removed) setThreadClosed("removed");
      })
      .catch((e) => {
        if (valid() && (e as { status?: number }).status === 404) closeLostThread(rootId);
      });
  }
  /**
   * A thread read answered 404: the root's anchor tells a removed first
   * message (still visible as removed) from a thread the reader lost.
   */
  function closeLostThread(rootId: string) {
    const ownership = owner.current;
    void client
      .request<unknown>(root + messageAnchorPath(rootId))
      .then(parseMessageAnchor, () => null)
      .then((anchor) => {
        if (current() && ownership === owner.current) setThreadClosed(threadClosedKind(anchor));
      });
  }
  useEffect(() => {
    openTarget();
  }, [target, conversation?.id]);
  function landOn(messageId: string) {
    const index = entries.findIndex((m) => m.id === messageId && !isChatCall(m));
    if (index < 0) return false;
    followLatest.current = false;
    atBottom.current = false;
    historyView.current?.scrollToIndex({ index, viewPosition: 0.5 });
    return true;
  }
  useEffect(() => {
    setJump(null);
    setJumpNotice("");
    setThreadClosed(null);
    setThreadList(false);
    setThreadSummary(null);
    threadReadSent.current = 0;
  }, [root]);
  const continueJump = useEffectEvent(() => {
    if (!jump || olderBusy) return;
    const step = jumpStep(jump.anchor, messages, hasMore, jump.pages);
    if (step === "land") {
      landOn(jump.anchor.messageId);
      setJump(null);
      return;
    }
    const oldest = messages[0]?.sequence ?? 0;
    // A page that loaded nothing older ends the jump instead of looping.
    if (step === "unavailable" || (jump.pages > 0 && oldest === jumpOldest.current)) {
      setJump(null);
      setJumpNotice(MESSAGE_UNAVAILABLE_TEXT);
      return;
    }
    jumpOldest.current = oldest;
    const anchor = jump.anchor;
    void older()
      .then(() => {
        if (alive.current)
          setJump((j) => (j?.anchor === anchor ? { ...j, pages: j.pages + 1 } : j));
      })
      .catch(() => {
        if (!alive.current) return;
        setJump(null);
        setJumpNotice(MESSAGE_UNAVAILABLE_TEXT);
      });
  });
  useEffect(() => {
    continueJump();
  }, [jump, messages, hasMore, olderBusy]);
  /** Shows a scoped thread read, or the closed notice for a removed root. */
  function adoptThread(result: ThreadPage<Message> & { thread?: unknown }, keep = false) {
    if (result.root.removed) {
      setThread((t) => (t?.root.id === result.root.id ? null : t));
      setThreadClosed("removed");
      return;
    }
    setThreadClosed(null);
    setThread((t) =>
      keep ? (t?.root.id === result.root.id ? threadFromPage(result, t) : t) : threadFromPage(result),
    );
    const summary = parseThreadSummary(result.thread);
    setThreadSummary((current) =>
      current && current.rootId !== result.root.id && keep ? current : summary,
    );
  }
  async function openThread(m: Message) {
    const valid = beginSource(m.id, m.replyToId);
    const rootId = m.replyToId || m.id;
    try {
      const result = await client.requestThread<ThreadPage<Message> & { thread?: unknown }>(
        root + threadPath(rootId),
      );
      if (valid(result)) adoptThread(result);
    } catch (e) {
      if (!valid()) return;
      // The root is gone (removed or outside the window): a closed notice,
      // never the replies that were on screen.
      if ((e as { status?: number }).status === 404) closeLostThread(rootId);
      else clearThread(e as Error);
    }
  }
  // T022: keep the open thread's replies and summary current (15 s, like web).
  const refreshOpenThread = useEffectEvent(() => {
    if (!thread || !w.foreground) return;
    const rootId = thread.root.id;
    void client
      .requestThread<ThreadPage<Message> & { thread?: unknown }>(root + threadPath(rootId))
      .then((result) => {
        if (current()) adoptThread(result, true);
      })
      .catch((e) => {
        if (!current()) return;
        setThread((t) => (t?.root.id === rootId ? null : t));
        if ((e as { status?: number }).status === 404) closeLostThread(rootId);
      });
  });
  useEffect(() => {
    if (!thread) return;
    const timer = setInterval(() => refreshOpenThread(), 15000);
    return () => clearInterval(timer);
  }, [thread?.root.id]);
  // T022.02: viewing replies advances the thread read position (only for
  // replies actually loaded); other devices hear of it through read sync.
  useEffect(() => {
    if (!thread || !threadSummary || threadSummary.rootId !== thread.root.id || !w.foreground) return;
    const target = threadReadTarget(threadSummary, thread.messages, threadReadSent.current);
    if (!target) return;
    threadReadSent.current = target;
    const rootId = thread.root.id;
    void client
      .request<{ thread?: unknown }>(root + threadActionPath(rootId, "read"), "POST", { sequence: target })
      .then((v) => {
        const next = parseThreadSummary(v?.thread);
        if (current() && next)
          setThreadSummary((s) => (s?.rootId === rootId ? next : s));
      })
      .catch(() => {
        threadReadSent.current = 0;
      });
  }, [thread?.messages, threadSummary?.readSequence, threadSummary?.rootId, w.foreground]);
  async function loadOlderReplies() {
    const view = thread;
    if (!view?.hasOlder || olderRepliesBusy) return;
    const same = (t: ThreadView<Message> | null) =>
      t?.root.id === view.root.id && t.olderCursor === view.olderCursor;
    const valid = beginSource(view.root.id);
    setOlderRepliesBusy(true);
    try {
      const page = await client.requestThread<ThreadPage<Message>>(
        root + threadPath(view.root.id, view.olderCursor),
      );
      if (valid(page)) setThread((t) => (t && same(t) ? withOlderReplies(t, page) : t));
    } catch (e) {
      if (!valid()) return;
      // A stale cursor or revoked room must not leave earlier rows on screen.
      if (olderRepliesRevoked(e)) setThread((t) => (same(t) ? null : t));
      clearThread(e as Error);
    } finally {
      if (current()) setOlderRepliesBusy(false);
    }
  }
  // T052: external authors join the name map already labelled as external.
  const names = withExternalNames(conversationParticipantNames(conversation, w.work?.people ?? [], members), [
    ...messages,
    thread?.root,
    ...(thread?.messages ?? []),
  ]);
  // T017.03: the authorized room watermarks determine the ticks for each
  // of the viewer's own messages. Keep seen-by names in small groups.
  const receiptView = receiptsAllowed && w.foreground && receipts?.scope === receiptScope ? receipts.view : null;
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
    const attempt = previous?.root === callHistoryKey && previous.kind === kind
      ? previous
      : { root: callHistoryKey, kind, retryKey: randomUUID() };
    callAttempt.current = attempt;
    try {
      const current = () => alive.current && owner.current.root === root;
      const connection = await startChatCall(w.company, w.selected, w.device, kind, attempt.retryKey, current, recordingConsent.ask);
      if (current()) w.setCall(connection);
      callAttempt.current = undefined;
    } catch (error) {
      if (alive.current) w.setError(error instanceof Error ? error.message : "Could not start the call.");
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
                { title: forum ? "Forum topics" : "Threads", open: () => setThreadList(true) },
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
            current={() => current() && known.current?.version === conversation.version &&
              known.current?.role === "owner" && known.current?.epoch === mine?.epoch}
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
        {(!!jumpNotice || !!jump) && (
          <Box style={connectStyle.messageRow}>
            <Text accessibilityLiveRegion="polite" style={ui.subtitle}>
              {jump ? "Finding the message…" : jumpNotice}
            </Text>
            {!!jumpNotice && <Action title="Dismiss" quiet onPress={() => setJumpNotice("")} />}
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
            ref={historyView}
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
            onViewableItemsChanged={onViewableItemsChanged}
            onLayout={(e) => {
              historySize.current.viewport = e.nativeEvent.layout.height;
              followLatestLayout();
            }}
            onScrollBeginDrag={() => {
              dragged.current = true;
              followLatest.current = false;
            }}
            onScroll={(e) => {
              const s = e.nativeEvent;
              const offset = Math.max(0, s.contentOffset.y);
              if (dragged.current && offset !== previousScrollTop.current)
                movingOlder.current = offset > previousScrollTop.current;
              previousScrollTop.current = offset;
              atBottom.current = offset < 70;
              if (dragged.current) followLatest.current = atBottom.current;
              if (atBottom.current) {
                setNewCount(0);
                void acknowledge();
              }
            }}
            onEndReachedThreshold={0.2}
            onEndReached={() => {
              const oldest = messages[0]?.id;
              if (movingOlder.current && !atBottom.current && hasMore &&
                  !olderBusy && oldest && requestedOlderFrom.current !== oldest) {
                requestedOlderFrom.current = oldest;
                void older().catch(olderFailed);
              }
            }}
            scrollEventThrottle={16}
            onContentSizeChange={(_width, height) => {
              historySize.current.content = height;
              followLatestLayout();
            }}
            onScrollToIndexFailed={(info) => {
              const request = sourceRequest.current;
              historyView.current?.scrollToOffset({
                offset: info.averageItemLength * info.index,
                animated: false,
              });
              setTimeout(() => {
                if (current() && request === sourceRequest.current)
                  historyView.current?.scrollToIndex({
                    index: info.index,
                    viewPosition: 0.5,
                  });
              }, 200);
            }}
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
                      void older().catch(olderFailed)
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
              const receipt = own && !m.removed ? messageReceipt(receiptView, m.sequence) : null;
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
                          <Pressable accessibilityRole="button" accessibilityLabel={`More actions for media from ${own ? "you" : name}`} style={connectStyle.mediaMenu} onPress={() => setActions(m)}>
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
                        onPress={() => setActions(m)}
                        onLongPress={() => setActions(m)}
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
                          accessibilityLiveRegion={m.sequence === lastOwnSequence ? "polite" : "none"}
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
        {!!newCount && (
          <Action
            title={newCount + " new messages"}
            onPress={() => {
              followLatest.current = true;
              dragged.current = false;
              movingOlder.current = false;
              atBottom.current = true;
              setNewCount(0);
              followLatestLayout();
            }}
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
                {conversation.archived
                  ? "This conversation is archived. Reopen it in details to send messages."
                  : conversation.postingBlocked
                    ? "Messaging and calls are unavailable in this conversation."
                    : announcementOnly
                      ? "This is an announcement channel. Only its owner and moderators post here."
                      : "You have read-only access."}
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
              {!!scheduleNotice && (
                <Text accessibilityLiveRegion="polite" style={ui.subtitle}>
                  {scheduleNotice}
                </Text>
              )}
              {conversation?.externalShared && <ExternalChannelNotice />}
              <NativeComposer
                durable
                format={messageFormat}
                scope={draftScope}
                disabled={disabled}
                onSchedule={
                  capabilities?.scheduledSend
                    ? async (input, when) => {
                        const answer = await client.request<{ scheduledMessage: ScheduledMessage }>(
                          `/companies/${w.company}` + scheduledCreatePath(w.selected),
                          "POST",
                          scheduleRequest(input, when.local, when.zone, when.choice),
                        );
                        scheduledStore.upsert(schedules.key, answer.scheduledMessage);
                        setScheduleNotice("Message scheduled.");
                      }
                    : undefined
                }
                reply={reply}
                onClearReply={() => chooseReply(null)}
                members={members}
                names={names}
                canMentionAll={["owner", "moderator"].includes(
                  mine?.role ?? "",
                )}
                onMedia={() => {
                  setPlayingRecording("");
                  setAttachmentTransfer(null);
                  setMedia(true);
                }}
                onSend={async (input) => {
                  const ownership = owner.current;
                  const result = await client.request<{ message: Message }>(
                    root + "/messages",
                    "POST",
                    input,
                  );
                  if (
                    !current() ||
                    ownership !== owner.current ||
                    result.message.conversationId !== w.selected
                  )
                    return;
                  await engine.current?.merge([result.message]);
                  await history();
                }}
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
              onPress={() => void older().catch(clear)}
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
            key={sourceEpoch}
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
              await history();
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
              await history();
            }}
            onClose={() => setSettings(false)}
          />
          {conversation.kind !== "channel" && !conversation.public && (
            <ReceiptSettings limited={!seenByRoom} />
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
                await history();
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
              await history();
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
            setRecordSource(null);
          }}
        >
          <Structured
            source={recordSource}
            conversation={conversation ?? undefined}
            members={members}
            sourceReady={
              !disabled &&
              current() &&
              !!recordSource &&
              !recordSource.removed &&
              recordSource.conversationId === conversation?.id
            }
            recordId={recordId}
            onClose={() => {
              setRecords(false);
              setRecordSource(null);
            }}
          />
        </Sheet>
      )}
      {publication && conversation && (
        <Sheet
          keyboard
          title="Publish selected message"
          onClose={() => setPublication(null)}
        >
          <Publication
            conversation={conversation}
            source={publication}
            onClose={() => setPublication(null)}
          />
        </Sheet>
      )}
      {conversion && conversation && (
        <Sheet
          keyboard
          title="Create task from message"
          onClose={() => setConversion(null)}
        >
          <Publication
            only="task"
            conversation={conversation}
            source={conversion}
            onClose={() => setConversion(null)}
          />
        </Sheet>
      )}
      {controls && conversation && (
        <Sheet
          title="Edit, reaction & reminder"
          onClose={() => setControls(null)}
        >
          <ChatControls
            conversation={conversation}
            members={members}
            message={controls}
            format={messageFormat}
            onRefresh={history}
            onClose={() => setControls(null)}
          />
        </Sheet>
      )}
      {threadList && conversation && !thread && (
        <Sheet
          title={forum ? "Forum topics" : "Threads"}
          onClose={() => setThreadList(false)}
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
              setThreadList(false);
              void openThread(m);
            }}
          />
        </Sheet>
      )}
      {threadClosed && !thread && (
        <Sheet
          compact
          title={threadClosed === "removed" ? "Thread closed" : "Thread unavailable"}
          onClose={() => setThreadClosed(null)}
        >
          <Text accessibilityRole="alert" style={ui.body}>
            {threadClosedText(threadClosed)}
          </Text>
        </Sheet>
      )}
      {thread && !activePicture && !actions && !controls && (
        <Sheet
          keyboard
          scroll={false}
          title={forum ? "Topic" : "Thread"}
          onClose={() => {
            sourceRequest.current++;
            pendingSources.current.clear();
            setThread(null);
          }}
        >
          {!messages.some((m) => m.id === thread.root.id) && (
            <Action
              title="Show in conversation"
              quiet
              onPress={() => {
                const id = thread.root.id;
                sourceRequest.current++;
                pendingSources.current.clear();
                setThread(null);
                startJump(id);
              }}
            />
          )}
          <NativeThreadControls
            summary={threadSummary?.rootId === thread.root.id ? threadSummary : null}
            offeredTags={conversation?.forumTags ?? []}
            command={(path, method, body) => client.request(root + path, method, body)}
            onSummary={(next) =>
              setThreadSummary((s) => (!s || s.rootId === next.rootId ? next : s))
            }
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
                  title={olderRepliesBusy ? "Loading older replies…" : "Load older replies"}
                  quiet
                  disabled={olderRepliesBusy}
                  onPress={() => void loadOlderReplies()}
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
                          onPress={() => setActions(m)}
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
            canMentionAll={["owner", "moderator"].includes(mine?.role ?? "")}
            onSend={async (input) => {
              const source = thread.root;
              const valid = beginSource(source.id);
              await client.request(root + "/messages", "POST", input);
              // POST is canonical now; a subsequent read outage must not retain a
              // pending send or create a second message attempt.
              if (valid()) {
                try {
                  const result = await client.requestThread<
                    ThreadPage<Message> & { thread?: unknown }
                  >(root + threadPath(source.id));
                  if (valid(result)) adoptThread(result, true);
                } catch (e) {
                  if (valid()) clearThread(e as Error);
                }
              }
              await history().catch((e) => {
                if (current()) clear(e as Error);
              });
            }}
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
            setScheduleNotice(`Forwarded to ${conversationName(destination, w.work?.people ?? [])}.`);
          }}
        />
      )}
      {actions && (
        <Sheet title="Message actions" onClose={() => setActions(null)}>
          {/* T021: links inside a bubble are reachable here, outside the bubble button. */}
          <Box style={ui.quote}>
            {displayBody(actions) === actions.body ? (
              <RichText
                body={actions.body}
                format={actions.format}
                mentions={messageMentionTargets(actions, names)}
                server={client.endpoint}
                onMessageLink={(target) => {
                  setActions(null);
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
                chooseReply(actions);
                setActions(null);
              }}
            />
            <Action
              title="Open thread"
              onPress={() => {
                void openThread(actions);
                setActions(null);
              }}
            />
            {capabilities?.forwarding && !actions.removed && (
              <Action
                title="Forward"
                accessibilityLabel={forwardable ? "Forward" : "Forward (this conversation does not allow forwarding)"}
                disabled={!forwardable}
                onPress={() => {
                  setForwarding(actions);
                  setActions(null);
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
                setActions(null);
              }}
            />
            <Action
              title="Edit, reaction & reminder"
              onPress={() => {
                setControls(actions);
                setActions(null);
              }}
            />
          </Box>
          <Box style={connectStyle.sheetSection}>
            <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Work from this message</Text>
            <Action
              title="Request acknowledgement / poll / decision"
              disabled={disabled}
              onPress={() => {
                setRecordSource(actions);
                setActions(null);
              }}
            />
            <Action
              title="Create task"
              disabled={disabled || actions.removed}
              onPress={() => {
                setConversion(actions);
                setActions(null);
              }}
            />
            <Action
              title="Publish request / expense draft"
              disabled={disabled || actions.removed}
              onPress={() => {
                setPublication(actions);
                setActions(null);
              }}
            />
          </Box>
        </Sheet>
      )}
    </Page>
  );
}
