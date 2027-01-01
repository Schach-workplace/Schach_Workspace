import { workspaceRouteHash, replaceWorkspaceHash, subscribeWorkspaceLocation } from '../navigation/location';
import { webEnv } from '@/webEnv';
import AutomatedBadge from './AutomatedBadge';
import { automatedLabel } from '../../../shared/communication/attribution';
import { FieldGroup } from '@/components/ui/field';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { Textarea } from '@/components/ui/textarea';
import IntelligenceLauncher from '../components/IntelligenceLauncher';
import ChatPicture from './ChatPicture';
import { communicationRequest } from './api';
import ChatRecording from './ChatRecording';
import {
  attachmentTransferLabel,
  attachmentDeleted,
  attachmentUnavailable,
  deletedAttachmentText,
  chatMediaBody,
  chatMediaPath,
  unavailableAttachmentLabel,
  unavailableAttachmentText,
  type AttachmentTransfer,
} from '../../../shared/communication/media';
import { scrollingTowardOlderMessages } from '../../../shared/communication/history';
import {
  applyAttention,
  includeInUnreadFilter,
  loadAttention,
  olderRepliesRevoked,
  threadFromPage,
  threadPath,
  withOlderReplies,
  type AttentionSummary,
  type ThreadPage,
  type ThreadView,
} from '../../../shared/communication/pagination';
import ThreadReplies from './ThreadReplies';
import ThreadControls from './ThreadControls';
import ThreadList from './ThreadList';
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
} from '../../../shared/communication/threads';
import {
  messageReceipt,
  parseReceipts,
  readEligible,
  receiptLabel,
  seenByEligible,
  type ReceiptsView,
} from '../../../shared/communication/receipts';
import ReceiptSettings from './ReceiptSettings';
import LastSeenSettings from './LastSeenSettings';
import ExternalGuests, { ExternalAuthorBadge, ExternalChannelBadge, ExternalChannelNotice } from './ExternalGuests';
import { EXTERNAL_CHANNEL_BADGE, withExternalNames } from '../../../shared/communication/externalChannels';
import {
  conversationDisplayName,
  conversationParticipantNames,
} from '../../../shared/communication/identity';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  ArrowLeft,
  Bookmark,
  Briefcase,
  Check,
  CheckCheck,
  ChevronRight,
  FileDown,
  FileX,
  FolderOpen,
  FolderPlus,
  AtSign,
  BellRing,
  ClipboardCheck,
  Copy,
  Hash,
  Info,
  Link2,
  Lightbulb,
  Phone,
  ListChecks,
  LockKeyhole,
  MessageCircle,
  MessageSquareText,
  MessagesSquare,
  MoreHorizontal,
  MoreVertical,
  Pencil,
  Plus,
  Reply,
  Search,
  Trash2,
  Users,
  Forward,
} from 'lucide-react';
import { Avatar, Modal } from '../components/UI';
import { useWorkspace } from '../store';
import { useCommunication } from './store';
import type { Message, Conversation } from './types';
import Composer from './Composer';
import { OfflineNotices } from './QueuedMessages';
import { readDraft, writeDraft } from './drafts';
import NewConversation from './NewConversation';
import DailyTools from './DailyTools';
import { ConnectModal } from './ConnectModal';
import ConversationSettings from './ConversationSettings';
import NotificationCenter from './NotificationCenter';
import { MeetingReminderDialog, viewerTimeZone } from './MeetingScheduler';
import RoomNotificationSettings from './RoomNotificationSettings';
import { markNotificationsRead, resolveNotificationTarget, useNotificationCenter } from './notifications';
import { badgeText, type NotificationItem } from '../../../shared/communication/notifications';
import RoomInvitations from './RoomInvitations';
import WorkflowTools from './WorkflowTools';
import Structured from './Structured';
import MediaComposer from './MediaComposer';
import MessageInteractions from './MessageInteractions';
import MessageSigns from './MessageSigns';
import ConversationExport from './ConversationExport';
// T019: spaces, categories, favorites and the collapsible navigation.
import ConnectNav from './ConnectNav';
import { useConnectNav } from './navStore';
import { CreateSpaceDialog, ManageSpaceDialog } from './SpaceDialogs';
import { Clock, Star } from 'lucide-react';
import {
  CHANNEL_TYPE_LABELS,
  buildConnectNav,
  channelType,
  roomSubtitle,
  roomAllows,
  withFavoriteRooms,
} from '../../../shared/communication/spaces';
import { useCommunicationReadiness } from './readiness';
import MessageTaskConversion from '../components/MessageTaskConversion';
import RichText from './RichText';
import MessageEditDialog from './MessageEditDialog';
import { useConnectCapabilities, useMessageFormat } from './messageFormat';
import { ScheduledMessages, useScheduledMessages } from './ScheduledMessages';
import ForwardDialog from './ForwardDialog';
import {
  forwardSourceText,
  omittedAttachmentsText,
  scheduleRequest,
  scheduledCreatePath,
  scheduledRoomLabel,
  scheduledStore,
  type ScheduledMessage,
} from '../../../shared/communication/scheduling';
import {
  messageMentionTargets,
  messagePlainText,
  messagePreview,
} from '../../../shared/communication/richText';
import { messageLink, type MessageLinkTarget } from '../../../shared/communication/messageLink';
import { ConversationActivity } from './presence';
import KnowledgeTabs, { BoardWorkspace, KnowledgeLinkCards } from './KnowledgeTabs';
import './Connect.css';
import '../styles/connect-dialogs.css';
import { callMovedSource } from './callMoved';
import Calls from './Calls';
import { conversationTimeline } from './conversationTimeline';
import { useNavigateWorkspaceHash } from '../components/DialogHistory';
import { knowledgeLink, parseKnowledgeLink } from '../../../shared/communication/channelFiles';
import { MeetingInvitationCard, meetingInvitationFormat } from './MeetingInvitationCard';
import HuddleCard from './Huddle';
type Panel =
  | 'search'
  | 'saved'
  | 'details'
  | 'work'
  | 'records'
  | 'notifications'
  | 'threads'
  | 'scheduled'
  | 'knowledge'
  | null;
function messageText(message: Message) {
  if (message.removed) return 'Message removed';
  return chatMediaBody(message.body, message);
}
export default function Connect({
  onTask,
  onProject,
  notificationState,
}: { onTask?: (id: string) => void; onProject?: (id: string) => void; notificationState?: ReturnType<typeof useNotificationCenter> } = {}) {
  const workspace = useWorkspace();
  const chat = useCommunication(
    workspace.companyId,
    workspace.session?.user.id ?? '',
    workspace.mode === 'api',
  );
  const readiness = useCommunicationReadiness(workspace.mode === 'api' ? workspace.companyId : '');
  const [target, setTarget] = useState<{ conversationId: string; messageId: string } | null>(null);
  const navigateHash = useNavigateWorkspaceHash();
  const [hash, setHash] = useState(() => workspaceRouteHash());
  useEffect(() => {
    const read = () => setHash(workspaceRouteHash());
    return subscribeWorkspaceLocation(read);
  }, []);
  const knowledge = parseKnowledgeLink(window.location.origin + '/' + hash.replace(/^#\//, '#'), window.location.origin);
  const boardRoute = workspace.mode === 'api' && (knowledge?.kind === 'board' || knowledge?.kind === 'export') ? knowledge : null;
  const openBoardPage = (link: { conversationId: string; boardId: string }) => {
    const url = knowledgeLink(window.location.origin, workspace.companyId, { kind: 'board', ...link });
    if (url) navigateHash(new URL(url).hash);
  };
  const navigationApplied = useRef('');
  useEffect(() => {
    if (navigationApplied.current === hash || workspace.mode !== 'api') return;
    navigationApplied.current = hash;
    const params = new URLSearchParams(hash.split('?')[1] ?? '');
    if (params.has('board')) return;
    const conversation = params.get('conversation');
    if (conversation) {
      chat.select(conversation);
      const messageId = params.get('message');
      setTarget(messageId ? { conversationId: conversation, messageId } : null);
    }
  }, [workspace.companyId, workspace.mode, chat, hash]);
  const userId = workspace.session?.user.id ?? '';
  const localNotifications = useNotificationCenter(workspace.companyId, userId, workspace.mode === 'api' && !notificationState);
  const notifications = notificationState ?? localNotifications;
  const latestInvitation = notifications.center?.items.find((item) => item.reason === 'meeting_invitation')?.eventId;
  const refreshInvitationChats = useEffectEvent(() => {
    void chat.refreshList().catch(() => {});
  });
  useEffect(() => {
    if (latestInvitation) refreshInvitationChats();
  }, [latestInvitation]);
  const [notificationNotice, setNotificationNotice] = useState('');
  // T036: an opened meeting reminder shows its occurrence with Join.
  const [meetingTarget, setMeetingTarget] = useState<{ meetingId: string; occurrenceId: string; lobbyNotice?: boolean } | null>(null);
  useEffect(() => setMeetingTarget(null), [workspace.companyId, userId]);
  // T026.03: a notification opens only after the server re-authorizes it for
  // this session; a removed, offboarded or rotated-out person gets a neutral
  // notice and nothing about the room.
  const openNotification = useCallback(
    async (company: string, eventId: string) => {
      setNotificationNotice('');
      const resolved = await resolveNotificationTarget(company, eventId).catch(() => null);
      if (!resolved) {
        setNotificationNotice('This notification is no longer available.');
        return false;
      }
      void markNotificationsRead(company, [eventId]).catch(() => {});
      const messageId = resolved.threadRootId ?? resolved.messageId;
      if (messageId) setTarget({ conversationId: resolved.conversationId, messageId });
      chat.select(resolved.conversationId);
      if (resolved.meetingId && resolved.occurrenceId)
        setMeetingTarget({ meetingId: resolved.meetingId, occurrenceId: resolved.occurrenceId, lobbyNotice: resolved.kind === 'meeting_lobby' });
      return true;
    },
    [chat],
  );
  const notificationLink = useRef('');
  useEffect(() => {
    if (workspace.mode !== 'api') return;
    const apply = () => {
      const params = new URLSearchParams(workspaceRouteHash().split('?')[1] ?? '');
      const eventId = params.get('notification');
      if (!eventId) return;
      const company = params.get('company') || workspace.companyId;
      if (company !== workspace.companyId) {
        if (workspace.session?.companies.some((c) => c.id === company)) {
          void workspace.switchCompany(company).catch(() => {
            setNotificationNotice('This notification is no longer available.');
          });
        } else {
          replaceWorkspaceHash('connect');
          setNotificationNotice('This notification is no longer available.');
        }
        return;
      }
      if (notificationLink.current === company + ':' + eventId) return;
      notificationLink.current = company + ':' + eventId;
      replaceWorkspaceHash('connect');
      void openNotification(company, eventId);
    };
    apply();
    return subscribeWorkspaceLocation(apply);
  }, [workspace.companyId, workspace.mode, workspace.session, workspace.switchCompany, openNotification]);
  if (boardRoute) {
    const authorizedCompany = !boardRoute.companyId || boardRoute.companyId === workspace.companyId;
    return (
      <BoardWorkspace
        key={workspace.companyId + ':' + userId + ':' + hash}
        companyId={workspace.companyId}
        userId={userId}
        conversationId={boardRoute.conversationId}
        boardId={boardRoute.boardId}
        allowOpen={authorizedCompany}
        showExports={boardRoute.kind === 'export'}
        onBack={() => {
          const room = chat.selected || (authorizedCompany ? boardRoute.conversationId : '');
          if (room) chat.select(room);
          navigateHash(room ? 'connect?' + new URLSearchParams({ conversation: room }) : 'connect');
        }}
      />
    );
  }
  const member = chat.members.find((m) => m.userId === workspace.session?.user.id);
  const privacyKey =
    workspace.companyId +
    ':' +
    workspace.session?.user.id +
    ':' +
    chat.selected +
    ':' +
    (chat.conversation
      ? chat.conversation.version + ':' + member?.epoch + ':' + member?.role
      : 'unavailable') +
    '';
  return (
    <>
    <ConnectView
      key={privacyKey}
      workspace={workspace}
      chat={chat}
      target={target}
      onTarget={setTarget}
      onTask={onTask}
      onProject={onProject}
      readiness={readiness}
      notifications={notifications}
      notificationNotice={notificationNotice}
      onOpenNotification={(item) => openNotification(workspace.companyId, item.eventId)}
      onOpenBoardPage={openBoardPage}
    />
    {meetingTarget && (
      <MeetingReminderDialog
        key={workspace.companyId + ':' + meetingTarget.occurrenceId}
        company={workspace.companyId}
        userId={userId}
        meetingId={meetingTarget.meetingId}
        occurrenceId={meetingTarget.occurrenceId}
        lobbyNotice={meetingTarget.lobbyNotice}
        names={(id) => workspace.data?.people.find((person) => person.id === id)?.name ?? 'Member'}
        zone={viewerTimeZone('UTC')}
        onClose={() => setMeetingTarget(null)}
      />
    )}
    </>
  );
}
function ConnectView({
  workspace,
  chat,
  target,
  onTarget,
  onTask,
  onProject,
  readiness,
  notifications,
  notificationNotice,
  onOpenNotification,
  onOpenBoardPage,
}: {
  onOpenBoardPage: (link: { conversationId: string; boardId: string }) => void;
  readiness: ReturnType<typeof useCommunicationReadiness>;
  notifications: ReturnType<typeof useNotificationCenter>;
  notificationNotice: string;
  onOpenNotification: (item: NotificationItem) => Promise<boolean>;
  target: { conversationId: string; messageId: string } | null;
  onTarget: (target: { conversationId: string; messageId: string } | null) => void;
  onTask?: (id: string) => void;
  onProject?: (id: string) => void;
  workspace: ReturnType<typeof useWorkspace>;
  chat: ReturnType<typeof useCommunication>;
}) {
  const data = workspace.data!;
  const me = chat.members.find((m) => m.userId === data.me.id);
  const conversation = chat.conversation;
  const announcementOnly = conversation?.permissions?.post === false && conversation.postingPolicy === 'announcement';
  const readOnly =
    data.me.role === 'viewer' ||
    !conversation ||
    conversation.archived ||
    conversation.postingBlocked ||
    me?.role === 'viewer';
  // T019 review item 6: in an announcement channel readers cannot send or
  // call, but may react and remove their own earlier messages (the server's
  // announcementAllows policy, reflected through the room permissions).
  const disabled = readOnly || announcementOnly;
  const canReact = !readOnly && roomAllows(conversation?.permissions, 'react');
  const canRemoveOwn = !readOnly && roomAllows(conversation?.permissions, 'removeOwn');
  const navState = useConnectNav(
    workspace.companyId,
    workspace.session?.user.id ?? '',
    chat.command,
    workspace.mode === 'api',
    chat.conversations,
  );
  const [spaceDialog, setSpaceDialog] = useState<'create' | { manage: string } | null>(null);
  const [channelTarget, setChannelTarget] = useState<{ spaceId: string; categoryId?: string } | null>(
    null,
  );
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [actionRoom, setActionRoom] = useState('');
  const [callToolsRoom, setCallToolsRoom] = useState('');
  const [assistanceRoom, setAssistanceRoom] = useState('');
  const [mentionsRoom, setMentionsRoom] = useState('');
  const [panel, setPanel] = useState<Panel>(null);
  const [error, setError] = useState('');
  const [reply, setReply] = useState<Message | null>(null);
  const [conversion, setConversion] = useState<Message | null>(null);
  const [workSource, setWorkSource] = useState<Message | null>(null);
  const [structured, setStructured] = useState<Message | null>(null);
  const [thread, setThread] = useState<ThreadView<Message> | null>(null);
  // T022: the reader's summary of the open thread (follow, unread, forum).
  const [threadSummary, setThreadSummary] = useState<ThreadSummary | null>(null);
  // T022 / QA-022-02: the open thread's root was removed: a closed notice
  // replaces the replies (none of them stays on screen).
  // Why the open thread closed: its root was removed, or the reader lost it.
  const [threadClosed, setThreadClosed] = useState<ThreadClosedKind | null>(null);
  // T022.04: a message jump in progress (re-authorized anchor, pages loaded).
  const [jump, setJump] = useState<{ anchor: MessageAnchor; pages: number } | null>(null);
  const [jumpNotice, setJumpNotice] = useState('');
  const threadReadSent = useRef(0);
  useEffect(() => {
    threadReadSent.current = 0;
    if (!thread) setThreadSummary(null);
  }, [thread?.root.id]);
  // A closed notice belongs to the room it was shown in.
  const selectedRoom = useRef(chat.selected);
  selectedRoom.current = chat.selected;
  useEffect(() => setThreadClosed(null), [chat.selected]);
  /**
   * A thread read answered 404: the root's anchor tells a removed first
   * message (still visible as removed) from a thread the reader lost.
   */
  function closeLostThread(room: string, rootId: string) {
    void chat
      .command<unknown>(`/conversations/${room}${messageAnchorPath(rootId)}`, undefined, 'GET')
      .then(parseMessageAnchor, () => null)
      .then((anchor) => {
        if (alive.current && room === selectedRoom.current) setThreadClosed(threadClosedKind(anchor));
      });
  }
  function showThreadPage(page: ThreadPage<Message> & { thread?: unknown }) {
    setThreadClosed(null);
    setThreadSummary(parseThreadSummary(page.thread));
  }
  const [picture, setPicture] = useState<{ messageId: string; imageId: string } | null>(null);
  const [attachmentConversation, setAttachmentConversation] = useState('');
  const [attachmentTransfer, setAttachmentTransfer] = useState<AttachmentTransfer | null>(null);
  const [actionSource, setActionSource] = useState<Message | null>(null);
  const [edit, setEdit] = useState<Message | null>(null);
  const [remind, setRemind] = useState<Message | null>(null);
  const [remove, setRemove] = useState<Message | null>(null);
  const [exporting, setExporting] = useState(false);
  // A missing key means the unread count is unknown, never zero.
  const [attention, setAttention] = useState<Record<string, AttentionSummary>>({});
  const historyRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const anchor = useRef<{ id: string; offset: number } | null>(null);
  const [newCount, setNewCount] = useState(0);
  const [typingTarget, setTypingTarget] = useState<HTMLDivElement | null>(null);
  const lastSequence = useRef(0);
  const previousScrollTop = useRef(0);
  const requestedOlderFrom = useRef('');
  const targetRequest = useRef(0);
  const pendingSource = useRef('');
  const draftScope = {
    serverOrigin: webEnv.VITE_API_URL || window.location.origin,
    companyId: workspace.companyId,
    userId: data.me.id,
    conversationId: chat.selected,
  };
  useLayoutEffect(() => {
    previousScrollTop.current = 0;
    requestedOlderFrom.current = '';
    atBottom.current = true;
    anchor.current = null;
    setActionRoom('');
    setCallToolsRoom('');
    setAssistanceRoom('');
    setMentionsRoom('');
  }, [chat.selected]);
  useEffect(() => {
    const history = historyRef.current;
    if (!history || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (atBottom.current) history.scrollTop = history.scrollHeight;
    });
    observer.observe(history);
    return () => observer.disconnect();
  }, [conversation?.id]);
  function chooseReply(message: Message | null) {
    writeDraft(draftScope, { replyToId: message?.id ?? '' });
    setReply(message);
  }
  useEffect(() => {
    const id = readDraft(draftScope).replyToId;
    if (id && !reply) {
      const m = chat.messages.find((m) => m.id === id && !m.removed);
      if (m) setReply(m);
    }
  }, [chat.messages]);
  function captureAnchor() {
    const el = historyRef.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top + el.clientTop;
    const row = [...el.querySelectorAll<HTMLElement>('[data-message-id]')].find(
      (r) => r.getBoundingClientRect().bottom > top,
    );
    anchor.current = row
      ? { id: row.dataset.messageId!, offset: row.getBoundingClientRect().top - top }
      : null;
  }
  // T022.04: scroll to the exact message row and focus it (false when the
  // row is not rendered).
  function land(messageId: string) {
    const row = [
      ...(historyRef.current?.querySelectorAll<HTMLElement>('[data-message-id]') ?? []),
    ].find((r) => r.dataset.messageId === messageId);
    if (!row) return false;
    row.scrollIntoView?.({ block: 'center' });
    row.focus();
    atBottom.current = false;
    captureAnchor();
    return true;
  }
  // T022.04: jump to a message in the timeline: re-authorize its anchor, then
  // page older history until it is loaded, or say plainly it is unavailable.
  const jumpRequest = useRef(0);
  function startJump(messageId: string) {
    setJumpNotice('');
    setJump(null);
    if (land(messageId)) return;
    const request = ++jumpRequest.current;
    const room = chat.selected;
    void chat
      .command<unknown>(`/conversations/${room}${messageAnchorPath(messageId)}`, undefined, 'GET')
      .then((v) => {
        if (!alive.current || request !== jumpRequest.current || room !== chat.selected) return;
        const anchor = parseMessageAnchor(v);
        if (anchor && (!anchor.conversationId || anchor.conversationId === room))
          setJump({ anchor, pages: 0 });
        else setJumpNotice(MESSAGE_UNAVAILABLE_TEXT);
      })
      .catch(() => {
        if (alive.current && request === jumpRequest.current) setJumpNotice(MESSAGE_UNAVAILABLE_TEXT);
      });
  }
  const jumpLoading = useRef(false);
  const jumpOldest = useRef(0);
  useEffect(() => {
    setJump(null);
    setJumpNotice('');
  }, [chat.selected]);
  useEffect(() => {
    if (!jump || jumpLoading.current) return;
    const step = jumpStep(jump.anchor, chat.messages, chat.hasMore, jump.pages);
    if (step === 'land') {
      if (land(jump.anchor.messageId)) setJump(null);
      return;
    }
    if (step === 'unavailable') {
      setJump(null);
      setJumpNotice(MESSAGE_UNAVAILABLE_TEXT);
      return;
    }
    if (chat.olderBusy) return;
    // A page that brought nothing older means the history cannot reach the
    // target (for example a failed or refused page): stop, do not retry.
    const oldest = chat.messages[0]?.sequence ?? 0;
    if (jump.pages > 0 && oldest === jumpOldest.current) {
      setJump(null);
      setJumpNotice(MESSAGE_UNAVAILABLE_TEXT);
      return;
    }
    jumpOldest.current = oldest;
    // Keep the reader's place while older pages arrive (scroll anchor).
    atBottom.current = false;
    captureAnchor();
    jumpLoading.current = true;
    void chat
      .loadMore()
      .then(() => {
        jumpLoading.current = false;
        if (alive.current) setJump((j) => (j ? { ...j, pages: j.pages + 1 } : j));
      })
      .catch(() => {
        jumpLoading.current = false;
        if (!alive.current) return;
        setJump(null);
        setJumpNotice(MESSAGE_UNAVAILABLE_TEXT);
      });
  }, [jump, chat.messages, chat.hasMore, chat.olderBusy]);
  useLayoutEffect(() => {
    const el = historyRef.current;
    if (!el) return;
    const sequence = chat.messages.at(-1)?.sequence ?? 0;
    if (atBottom.current) {
      el.scrollTop = el.scrollHeight;
      setNewCount(0);
    } else {
      const a = anchor.current;
      const row =
        a &&
        [...el.querySelectorAll<HTMLElement>('[data-message-id]')].find(
          (r) => r.dataset.messageId === a.id,
        );
      if (a && !row) return;
      if (row && a)
        el.scrollTop +=
          row.getBoundingClientRect().top -
          el.getBoundingClientRect().top -
          el.clientTop -
          a.offset;
      if (lastSequence.current > 0 && sequence > lastSequence.current)
        setNewCount((n) => n + sequence - lastSequence.current);
    }
    lastSequence.current = sequence;
    captureAnchor();
  }, [chat.messages]);
  const seenSources = useRef(0);
  useEffect(() => {
    const change = chat.changedSources;
    const ids = (change?.ids ?? []).filter(
      (id) => (change?.versions?.[id] ?? change?.revision ?? 0) > seenSources.current,
    );
    seenSources.current = change?.revision ?? 0;
    if (ids.includes(pendingSource.current)) {
      targetRequest.current++;
      pendingSource.current = '';
    }
    const changed = (m: Message | null) =>
      m &&
      (ids.includes(m.id) ||
        chat.messages.some(
          (row) => row.id === m.id && (row.removed || row.revision !== m.revision),
        ));
    if (target && ids.includes(target.messageId)) {
      targetRequest.current++;
      onTarget(null);
    }
    if (changed(reply)) setReply(null);
    // A changed root or loaded reply drops the thread at once (T016); T022
    // says it is closed when the scoped read confirms the root is gone.
    if (thread && (changed(thread.root) || thread.messages.some(changed))) {
      const rootId = thread.root.id;
      setThread(null);
      if (changed(thread.root)) checkClosed(rootId);
    }
    if (changed(workSource)) setWorkSource(null);
    if (changed(conversion)) setConversion(null);
    if (changed(structured)) setStructured(null);
    if (changed(actionSource)) setActionSource(null);
    if (changed(edit)) setEdit(null);
    if (changed(remind)) setRemind(null);
    if (changed(remove)) setRemove(null);
  }, [chat.messages, chat.changedSources]);
  useEffect(() => {
    const request = ++targetRequest.current;
    pendingSource.current = target?.messageId ?? '';
    if (!target || target.conversationId !== chat.selected || !conversation) return;
    const row = [
      ...(historyRef.current?.querySelectorAll<HTMLElement>('[data-message-id]') ?? []),
    ].find((r) => r.dataset.messageId === target.messageId);
    if (row) {
      land(target.messageId);
      onTarget(null);
      return;
    }
    // An unloaded source opens through the scoped thread read (T021.03);
    // "Show in conversation" there pages history to it (T022.04).
    void chat
      .command<ThreadPage<Message> & { thread?: unknown }>(
        `/conversations/${chat.selected}/messages/${target.messageId}/thread`,
        undefined,
        'GET',
      )
      .then((v) => {
        if (alive.current && request === targetRequest.current) {
          if (v.root.removed) {
            setThread(null);
            setThreadClosed('removed');
          } else {
            setThread(threadFromPage(v));
            setThreadSummary(parseThreadSummary(v.thread));
          }
          onTarget(null);
        }
      })
      .catch((e) => {
        if (alive.current && request === targetRequest.current) {
          setThread(null);
          setError(e.message);
          onTarget(null);
        }
      });
    return () => {
      targetRequest.current++;
    };
  }, [target, conversation?.id]);
  const alive = useRef(true);
  const shellRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const resize = () => {
      const shell = shellRef.current;
      if (!shell) return;
      shell.style.setProperty('--connect-viewport-height', viewport.height + 'px');
      shell.style.setProperty('--connect-viewport-top', viewport.offsetTop + 'px');
    };
    resize();
    viewport.addEventListener('resize', resize);
    viewport.addEventListener('scroll', resize);
    return () => {
      viewport.removeEventListener('resize', resize);
      viewport.removeEventListener('scroll', resize);
    };
  }, []);
  const attentionRun = useRef(0);
  const attentionIds = chat.conversations.map((c) => c.id).join(',');
  const [attentionFailed, setAttentionFailed] = useState(false);
  const [attentionRetry, setAttentionRetry] = useState(0);
  const latestSelected = useRef(chat.selected);
  latestSelected.current = chat.selected;
  const refreshAttention = useEffectEvent(() => {
    if (document.visibilityState === 'hidden') return;
    // Scoped batches cover every loaded room; the unscoped summary stops at 100.
    const run = ++attentionRun.current;
    const selected = chat.selected;
    const ids = chat.conversations.map((c) => c.id);
    void loadAttention(
      ids,
      (conversationIds) =>
        chat.command<{ conversations: AttentionSummary[] }>(
          `/communication/attention?conversationIds=${conversationIds}`,
          undefined,
          'GET',
        ),
      () => !alive.current || run !== attentionRun.current,
    ).then((result) => {
      if (!alive.current || run !== attentionRun.current) return;
      // A pass cut short by switching rooms or backgrounding is not a summary
      // failure; the next pass replaces it.
      if (
        result.error &&
        (document.visibilityState === 'hidden' || latestSelected.current !== selected)
      )
        return;
      // Rooms in a failed batch become unknown: never a stale count or a zero.
      setAttention(applyAttention(ids, result));
      setAttentionFailed(!!result.error);
    });
  });
  useEffect(() => {
    if (workspace.mode !== 'api') return;
    refreshAttention();
    const timer = setInterval(() => refreshAttention(), 15000);
    return () => clearInterval(timer);
  }, [attentionIds, attentionRetry]);
  const checkClosed = useEffectEvent((rootId: string) => {
    const room = chat.selected;
    void chat
      .command<ThreadPage<Message>>(`/conversations/${room}/messages/${rootId}/thread`, undefined, 'GET')
      .then((v) => {
        if (alive.current && room === chat.selected && v.root.removed) setThreadClosed('removed');
      })
      .catch((e: { status?: number }) => {
        if (alive.current && room === chat.selected && e?.status === 404) closeLostThread(room, rootId);
      });
  });
  const refreshThread = useEffectEvent((reset = false) => {
    if (thread && conversation) {
      const rootId = thread.root.id;
      const room = chat.selected;
      if (reset) setThread((current) => (current?.root.id === rootId ? { ...current, messages: [] } : current));
      void chat
        .command<ThreadPage<Message> & { thread?: unknown }>(
          `/conversations/${chat.selected}/messages/${rootId}/thread`,
          undefined,
          'GET',
        )
        .then((v) => {
          if (!alive.current) return;
          if (v.root.removed) {
            setThread((current) => (current?.root.id === rootId ? null : current));
            setThreadClosed('removed');
            return;
          }
          setThread((current) =>
            current?.root.id !== v.root.id ? current : threadFromPage(v, reset ? null : current),
          );
          setThreadSummary((current) =>
            current && current.rootId !== rootId ? current : parseThreadSummary(v.thread),
          );
        })
        .catch((e: { status?: number }) => {
          if (!alive.current) return;
          setThread((current) => (current?.root.id === rootId ? null : current));
          // The root is gone (removed or outside the window): a closed
          // notice, never the replies that were on screen.
          if (e?.status === 404) closeLostThread(room, rootId);
        });
    }
  });
  useEffect(() => {
    if (!thread) return;
    const timer = setInterval(() => refreshThread(), 15000);
    return () => clearInterval(timer);
  }, [thread?.root.id]);
  // T022.02: viewing replies advances the thread read position (only for
  // replies actually loaded); other devices hear of it through read sync.
  useEffect(() => {
    if (!thread || !threadSummary || threadSummary.rootId !== thread.root.id) return;
    if (document.visibilityState === 'hidden') return;
    const target = threadReadTarget(threadSummary, thread.messages, threadReadSent.current);
    if (!target) return;
    threadReadSent.current = target;
    const rootId = thread.root.id;
    void chat
      .command<{ thread?: unknown }>(
        `/conversations/${chat.selected}${threadActionPath(rootId, 'read')}`,
        { sequence: target },
      )
      .then((v) => {
        const next = parseThreadSummary(v?.thread);
        if (alive.current && next)
          setThreadSummary((current) => (current?.rootId === rootId ? next : current));
      })
      .catch(() => {
        threadReadSent.current = 0;
      });
  }, [thread?.messages, threadSummary?.readSequence, threadSummary?.rootId]);
  // T017.04 + T022: another device read something; re-read the open thread.
  const lastThreadSync = useRef(chat.readSync ?? 0);
  useEffect(() => {
    if ((chat.readSync ?? 0) === lastThreadSync.current) return;
    lastThreadSync.current = chat.readSync ?? 0;
    if (thread) refreshThread();
  }, [chat.readSync]);
  useEffect(() => {
    const el = historyRef.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [chat.messages.length]);
  const readSent = useRef(0);
  function acknowledgeRead() {
    const last = chat.messages.at(-1);
    // T017.02: read only when the room is actually viewed: tab visible,
    // window focused and the newest message in view. Delivery is not read.
    if (
      !conversation ||
      !last ||
      !readEligible({
        visible: document.visibilityState === 'visible',
        focused: document.hasFocus(),
        atLatest: atBottom.current,
      }) ||
      !alive.current ||
      last.sequence <= Math.max(readSent.current, me?.readSequence ?? 0)
    )
      return;
    readSent.current = last.sequence;
    void chat
      .command(`/conversations/${chat.selected}/read`, { sequence: last.sequence })
      .then(() => refreshAttention())
      .catch(() => {
        if (alive.current) readSent.current = me?.readSequence ?? 0;
      });
  }
  const acknowledgeEvent = useEffectEvent(acknowledgeRead);
  useEffect(() => {
    acknowledgeEvent();
    const handler = () => acknowledgeEvent();
    document.addEventListener('visibilitychange', handler);
    window.addEventListener('focus', handler);
    const timer = setInterval(handler, 15000);
    return () => {
      document.removeEventListener('visibilitychange', handler);
      window.removeEventListener('focus', handler);
      clearInterval(timer);
    };
  }, [chat.messages.at(-1)?.sequence]);
  // T017.04: another device of this user read something: both unread
  // counts (per room and the unread filter) are re-read together.
  const lastReadSync = useRef(chat.readSync ?? 0);
  useEffect(() => {
    if ((chat.readSync ?? 0) === lastReadSync.current) return;
    lastReadSync.current = chat.readSync ?? 0;
    if (workspace.mode === 'api') refreshAttention();
  }, [chat.readSync]);
  // T017.03: seen-by and delivery for the viewer's own messages, only in DMs
  // and small groups. Keep the last authorized view during receipt refreshes.
  const [receiptResult, setReceiptResult] = useState<{ scope: string; view: ReceiptsView } | null>(null);
  const lastOwnSequence = chat.messages.reduce(
    (top, m) => (m.senderId === data.me.id && !m.removed ? Math.max(top, m.sequence) : top),
    0,
  );
  const seenByRoom = seenByEligible(conversation, chat.members.length) && !conversation?.postingBlocked;
  const receiptScope = `${workspace.companyId}:${data.me.id}:${chat.selected}:${chat.privacyEpoch}:${conversation?.version}`;
  const receipts = seenByRoom && workspace.mode === 'api' && receiptResult?.scope === receiptScope ? receiptResult.view : null;
  useEffect(() => {
    if (!seenByRoom || !chat.selected || !lastOwnSequence || workspace.mode !== 'api') {
      setReceiptResult(null);
      return;
    }
    let current = true;
    void chat
      .command<unknown>(`/conversations/${chat.selected}/receipts`, undefined, 'GET')
      .then((v) => {
        if (current && alive.current) setReceiptResult({ scope: receiptScope, view: parseReceipts(v) });
      })
      .catch(() => {
        if (current && alive.current) setReceiptResult(null);
      });
    return () => {
      current = false;
    };
  }, [receiptScope, seenByRoom, lastOwnSequence, chat.receiptSync, workspace.mode]);
  const selectedPeerId = chat.members.find((m) => m.userId !== data.me.id)?.userId;
  const label = (c: Conversation) =>
    conversationDisplayName(c, data.people, c.id === chat.selected ? selectedPeerId : undefined);
  // T052: external authors join the name map already labelled as external.
  const names = withExternalNames(conversationParticipantNames(conversation, data.people, chat.members), [
    ...chat.messages,
    thread?.root,
    ...(thread?.messages ?? []),
  ]);
  // T021: rich text is sent only after the server advertised the format.
  const messageFormat = useMessageFormat(workspace.companyId, data.me.id, workspace.mode === 'api');
  // T027: scheduled send and forwarding, offered once the server advertises them.
  const capabilities = useConnectCapabilities(workspace.companyId, data.me.id, workspace.mode === 'api');
  const schedules = useScheduledMessages(workspace.companyId, data.me.id, chat.command, !!capabilities?.scheduledSend);
  const [forwarding, setForwarding] = useState<Message | null>(null);
  useEffect(() => {
    // A dispatched schedule arrives as an ordinary message with its client ID.
    for (const m of chat.messages)
      if (m.senderId === data.me.id) scheduledStore.delivered(schedules.key, m.clientMessageId);
  }, [chat.messages, schedules.key, data.me.id]);
  // The source room's policy allows forwarding out (the server checks again).
  const forwardable =
    !!capabilities?.forwarding &&
    !!conversation &&
    (conversation.forwarding === 'selected' ||
      (conversation.public && conversation.historyVisibility !== 'from_join'));
  const roomTitle = (id?: string) => {
    const room = id ? chat.conversations.find((c) => c.id === id) : undefined;
    return room ? label(room) : undefined;
  };
  const [announcement, setAnnouncement] = useState('');
  const preview = (m: Message, max = 100) => messagePreview(m.body, { format: m.format }, max);
  function openMessageLink(link: Partial<MessageLinkTarget> & { conversationId: string; messageId: string }) {
    if (link.companyId && link.companyId !== workspace.companyId) {
      setError('This message link belongs to another workspace. Switch to it to open the message.');
      return;
    }
    if (link.conversationId !== chat.selected) chat.select(link.conversationId);
    onTarget({ conversationId: link.conversationId, messageId: link.messageId });
  }
  async function copy(text: string, done: string) {
    try {
      if (!navigator.clipboard) throw Error('unavailable');
      await navigator.clipboard.writeText(text);
      if (alive.current) setAnnouncement(done);
    } catch {
      if (alive.current) setError('Copying is not available in this browser. Select the text to copy it.');
    }
  }
  function copyMessageText(m: Message) {
    const text = messagePlainText(messageText(m), { format: m.format, mentions: messageMentionTargets(m, names) });
    void copy(text, 'Message text copied.');
  }
  // The workspace rechecks room and board access when it opens a shared link.
  const canOpenConversation = (id: string) => id === chat.selected || chat.conversations.some((c) => c.id === id);
  function openKnowledgeBoard(link: { conversationId: string; boardId: string }) {
    if (!canOpenConversation(link.conversationId)) return;
    onOpenBoardPage(link);
  }
  function copyMessageLink(m: Message) {
    const link = messageLink(window.location.origin, {
      companyId: workspace.companyId,
      conversationId: chat.selected,
      messageId: m.id,
    });
    if (!link) setError('A link to this message could not be created.');
    else void copy(link, 'Message link copied. Only people who can see this conversation can open it.');
  }
  function editLastOwnMessage() {
    if (disabled) return;
    const last = [...chat.messages].reverse().find((m) => m.senderId === data.me.id && !m.removed);
    if (last) setEdit(last);
  }
  const picturedMessage =
    picture &&
    (chat.messages.find((m) => m.id === picture.messageId) ??
      thread?.messages.find((m) => m.id === picture.messageId));
  const activePicture =
    picturedMessage &&
    !picturedMessage.removed &&
    picturedMessage.conversationId === chat.selected &&
    picturedMessage.images?.find((image) => image.id === picture?.imageId);
  const mediaURL = (id: string, action: 'preview' | 'download') =>
    `${(webEnv.VITE_API_URL ?? '').replace(/\/$/, '')}/api${chatMediaPath(workspace.companyId, chat.selected, id, action)}`;
  const playingRecording = useRef<HTMLMediaElement>(null);
  const attachments = (message: Message) =>
    !message.removed &&
    message.mediaIds?.map((id) => {
      if (attachmentDeleted(message, id))
        return (
          <span className="connect-file connect-file-unavailable" key={id}>
            <FileX size={17} aria-hidden="true" /> {deletedAttachmentText}
          </span>
        );
      if (attachmentUnavailable(message, id))
        return (
          <span
            className="connect-file connect-file-unavailable"
            key={id}
            role="img"
            aria-label={unavailableAttachmentLabel}
          >
            <FileX size={17} aria-hidden="true" /> {unavailableAttachmentText}
          </span>
        );
      const image = message.images?.find((file) => file.id === id);
      const recording = message.recordings?.find((file) => file.id === id);
      if (recording)
        return (
          <ChatRecording
            key={id}
            recording={recording}
            url={mediaURL(id, 'preview')}
            download={mediaURL(id, 'download')}
            onPlay={(media) => {
              if (media !== playingRecording.current) playingRecording.current?.pause();
              playingRecording.current = media;
            }}
          />
        );
      return image ? (
        <Button
          className="connect-picture-button"
          key={id}
          type="button"
          aria-label="Open shared image"
          onClick={() => setPicture({ messageId: message.id, imageId: id })}
        >
          <ChatPicture url={mediaURL(id, 'preview')} name="Shared image" thumbnail />
        </Button>
      ) : (
        <a className="connect-file" key={id} href={mediaURL(id, 'download')}>
          <FileDown size={17} /> Download attachment
        </a>
      );
    });
  const icon = (c: Conversation) =>
    c.kind === 'channel' ? (
      <Hash size={21} />
    ) : c.kind === 'group' ? (
      <Users size={21} />
    ) : (
      <Avatar name={label(c)} />
    );
  // Favorites on a later list page come from the navigation snapshot.
  const rows = withFavoriteRooms(chat.conversations, navState.nav).filter(
    (c) =>
      label(c).toLocaleLowerCase().includes(query.toLocaleLowerCase()) &&
      (filter === 'all' ||
        (filter === 'unread' && includeInUnreadFilter(attention[c.id]?.unread)) ||
        (filter === 'favorites' && navState.nav.favorites.includes(c.id)) ||
        (filter === 'channels' && c.kind === 'channel') ||
        (filter === 'chats' && c.kind !== 'channel')),
  );
  const navSections = buildConnectNav(rows, navState.nav, {
    expandAll: !!query || filter !== 'all',
    hideEmpty: !!query || filter !== 'all',
  });
  async function action(path: string, body: unknown, method = 'POST') {
    setError('');
    await chat.command(path, body, method);
  }
  function run(path: string, body: unknown, method = 'POST') {
    void action(path, body, method).catch((e) => {
      if (alive.current) setError(e.message);
    });
  }
  async function openThread(m: Message) {
    const request = ++targetRequest.current;
    const room = chat.selected;
    const rootId = m.replyToId || m.id;
    pendingSource.current = rootId;
    try {
      const result = await chat.command<ThreadPage<Message> & { thread?: unknown }>(
        `/conversations/${room}/messages/${rootId}/thread`,
        undefined,
        'GET',
      );
      if (alive.current && request === targetRequest.current) {
        if (result.root.removed) {
          setThread(null);
          setThreadClosed('removed');
          return;
        }
        showThreadPage(result);
        setThread(threadFromPage(result));
      }
    } catch (e) {
      if (!alive.current || request !== targetRequest.current) return;
      // Like mobile: a root that is gone gives the closed notice.
      if ((e as { status?: number }).status === 404) {
        setThread(null);
        closeLostThread(room, rootId);
      } else setError((e as Error).message);
    }
  }
  async function loadOlderReplies() {
    const view = thread;
    if (!view?.hasOlder) return;
    const same = (current: ThreadView<Message> | null) =>
      current?.root.id === view.root.id && current.olderCursor === view.olderCursor;
    try {
      const page = await chat.command<ThreadPage<Message>>(
        `/conversations/${chat.selected}${threadPath(view.root.id, view.olderCursor)}`,
        undefined,
        'GET',
      );
      if (alive.current)
        setThread((current) =>
          current && same(current) ? withOlderReplies(current, page) : current,
        );
    } catch (e) {
      if (!alive.current) return;
      setError((e as Error).message);
      // A stale cursor or revoked room must not leave earlier rows on screen.
      if (olderRepliesRevoked(e)) setThread((current) => (same(current) ? null : current));
    }
  }
  if (workspace.mode === 'demo')
    return (
      <div className="page-content">
        <h2>Connect requires the shared server</h2>
        <p>
          This browser demo contains fictional tasks and finance. It does not simulate multi-user
          conversations or calls.
        </p>
      </div>
    );
  return (
    <div
      ref={shellRef}
      className={'connect-layout connect-shell' + (chat.selected ? ' connect-chat-open' : '')}
    >
      <aside className="connect-rail" aria-label="Conversations">
        <OfflineNotices />
        {notificationNotice && (
          <p role="status" className="connect-notification-notice">
            {notificationNotice}
          </p>
        )}
        <header className="connect-rail-heading">
          <h2>Chats</h2>
          <div className="connect-rail-actions">
            {navState.nav.canCreateSpace && (
              <Button className="connect-new-space" onClick={() => setSpaceDialog('create')}>
                <FolderPlus size={16} aria-hidden="true" />
                New space
              </Button>
            )}
            {data.me.role !== 'viewer' && (
              <Button
                className="connect-icon"
                aria-label="New conversation"
                title="New conversation"
                onClick={() => setCreating(true)}
              >
                <Plus size={21} aria-hidden="true" />
              </Button>
            )}
          </div>
        </header>
        <Label className="connect-search">
          <Search size={17} />
          <Input
            aria-label="Filter conversations"
            placeholder="Search chats…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </Label>
        <div className="connect-filter" role="group" aria-label="Conversation filters">
          {[
            ['all', 'All'],
            ['unread', 'Unread'],
            ['favorites', 'Favorites'],
            ['chats', 'Chats'],
            ['channels', 'Channels'],
          ].map(([value, text]) => (
            <Button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>
              {text}
            </Button>
          ))}
        </div>
        {attentionFailed && (
          <p className="connect-hint" role="status">
            Some unread counts are unavailable.{' '}
            <Button onClick={() => setAttentionRetry((n) => n + 1)}>Retry unread counts</Button>
          </p>
        )}
        {workspace.mode === 'api' && (
          <RoomInvitations
            command={chat.command}
            companyId={workspace.companyId}
            userId={workspace.session?.user.id ?? ''}
            onJoined={(id) => {
              void chat.refreshList().catch(() => {});
              chat.select(id);
            }}
          />
        )}
        <nav className="connect-conversations" aria-label="Chat list">
          <ConnectNav
            sections={filter === 'favorites' ? navSections.filter((section) => section.kind === 'favorites') : navSections}
            onToggle={(key, collapsed) =>
              void navState.toggleSection(key, collapsed).catch((e) => setError(e.message))
            }
            onManageSpace={(spaceId) => setSpaceDialog({ manage: spaceId })}
            onCreateChannel={(spaceId, categoryId) => {
              setChannelTarget({ spaceId, categoryId });
              setCreating(true);
            }}
            renderRoom={(c) => (
            <Button
              className="connect-conversation"
              aria-pressed={chat.selected === c.id}
              key={c.id}
              onClick={() => chat.select(c.id)}
            >
              <span className={'connect-conversation-icon ' + c.kind}>
                {c.icon ? <span aria-hidden="true">{c.icon}</span> : icon(c)}
              </span>
              <span className="connect-conversation-copy">
                <strong>{label(c)}</strong>
                <small>
                  {c.externalShared ? `${EXTERNAL_CHANNEL_BADGE} · ` : ''}
                  {roomSubtitle(c)}
                </small>
              </span>
              {(attention[c.id]?.unread ?? 0) > 0 && (
                <span
                  className="connect-unread"
                  aria-label={`${attention[c.id]!.unread} unread messages`}
                >
                  {attention[c.id]!.unread}
                </span>
              )}
              {!attention[c.id] && <span className="sr-only">Unread count unavailable</span>}
            </Button>
            )}
          />
          {rows.length === 0 && (
            <div className="connect-list-empty">
              <MessageCircle size={27} />
              <p>
                {query || filter !== 'all'
                  ? 'No matching conversations'
                  : 'Your conversations will appear here'}
              </p>
              {data.me.role !== 'viewer' && !query && filter === 'all' && (
                <Button onClick={() => setCreating(true)}>
                  Message a person <ChevronRight size={15} />
                </Button>
              )}
            </div>
          )}
          {chat.listHasMore && (
            <Button
              className="connect-load"
              onClick={() => void chat.loadMoreConversations().catch((e) => setError(e.message))}
            >
              Load more conversations
            </Button>
          )}
        </nav>
        <footer className="connect-rail-tools" aria-label="Workspace chat tools">
          <Button aria-label="Search messages" title="Search messages" onClick={() => setPanel('search')}>
            <Search size={18} aria-hidden="true" />
          </Button>
          <Button aria-label="Saved and reminders" title="Saved and reminders" onClick={() => setPanel('saved')}>
            <Bookmark size={18} aria-hidden="true" />
          </Button>
          <Button
            onClick={() => setPanel('notifications')}
            title="Notifications"
            aria-label={
              'Notifications' +
              (notifications.center?.summary.badge
                ? `, ${notifications.center.summary.badge} unread`
                : '') +
              (notifications.center?.dnd.active ? ', do not disturb is on' : '')
            }
          >
            <BellRing size={18} aria-hidden="true" />
            {!!notifications.center?.summary.badge && (
              <span className="connect-notification-badge" aria-hidden="true">
                {badgeText(notifications.center.summary.badge)}
              </span>
            )}
          </Button>
          {capabilities?.scheduledSend && (
            <Button
              aria-label={`Scheduled messages${schedules.rows.length ? ` (${schedules.rows.length})` : ''}`}
              title="Scheduled messages"
              onClick={() => {
                setPanel('scheduled');
                void schedules.reload().catch(() => {});
              }}
            >
              <Clock size={18} aria-hidden="true" />
            </Button>
          )}
        </footer>
      </aside>
      <section className="connect-chat" aria-label="Conversation history" data-kind={conversation?.kind}>
        {conversation ? (
          <Calls
            key={`${workspace.companyId}:${data.me.id}:${chat.selected}:${disabled}`}
            enabled={!disabled}
            conversation={chat.selected}
            groupCall={conversation.kind !== 'dm'}
            name={label(conversation)}
            revision={chat.callRevision}
            command={chat.command}
            companyId={workspace.companyId}
            nameOf={(id) => data.people.find((person) => person.id === id)?.name ?? ''}
            report={(id, body, options) =>
              communicationRequest(
                workspace.companyId,
                `/calls/${encodeURIComponent(id)}/participant`,
                { method: 'POST', body, keepalive: options?.keepalive },
              )
            }
            readiness={readiness.readiness}
            onRecheck={readiness.recheck}
            moved={workspace.mode === 'api' ? callMovedSource(workspace.companyId, data.me.id) : undefined}
            company={data.company.id}
            people={data.people}
            onHistoryLayout={() => {
              const el = historyRef.current;
              if (el && atBottom.current) el.scrollTop = el.scrollHeight;
            }}
          >
            {(calling) => {
              const timeline = conversationTimeline(
                chat.messages,
                calling?.history ?? [],
                chat.hasMore,
              );
              return (
                <>
                  <header className="connect-chat-heading">
                    <Button
                      className="connect-icon connect-back"
                      aria-label="Back to conversations"
                      onClick={() => chat.select('')}
                    >
                      <ArrowLeft size={20} />
                    </Button>
                    <Button
                      className={'connect-conversation-icon connect-profile-trigger ' + conversation.kind}
                      aria-label="Conversation details"
                      title="Conversation details"
                      onClick={() => setPanel('details')}
                    >
                      {conversation.icon ? <span aria-hidden="true">{conversation.icon}</span> : icon(conversation)}
                    </Button>
                    <div className="connect-heading-copy">
                      <h2>
                        {label(conversation)} {conversation.externalShared && <ExternalChannelBadge />}
                      </h2>
                      {!disabled && (
                        <ConversationActivity
                          key={workspace.companyId + ':' + data.me.id + ':' + chat.selected}
                          company={workspace.companyId}
                          userId={data.me.id}
                          room={chat.selected}
                          draftScope={draftScope}
                          names={names}
                          typingTarget={typingTarget}
                          peerId={
                            conversation.kind === 'dm'
                              ? conversation.peerId ?? selectedPeerId
                              : undefined
                          }
                        />
                      )}
                      {conversation.topic && <p className="connect-topic">{conversation.topic}</p>}
                      <p className="connect-heading-context">
                        <LockKeyhole size={12} />
                        {channelType(conversation)
                          ? CHANNEL_TYPE_LABELS[channelType(conversation)!]
                          : conversation.public
                            ? 'Company channel'
                            : 'Private'}
                        <span className="connect-context-extra">
                          {' · '}{chat.members.length} {chat.members.length === 1 ? 'participant' : 'participants'}
                        </span>
                        {(conversation.kind !== 'dm' || !chat.connected) && (
                          <span className={chat.connected ? 'connect-context-extra connect-online' : 'connect-context-extra'}>
                            {' · '}{chat.connected ? 'Live updates' : 'Checking for updates'}
                          </span>
                        )}
                      </p>
                    </div>
                    {calling?.controls}
                    <div className="connect-header-actions">
                      <Button
                        className="connect-icon"
                        aria-label="Search messages"
                        title="Search messages"
                        onClick={() => setPanel('search')}
                      >
                        <Search size={19} />
                      </Button>
                      <Popover
                        open={actionRoom === conversation.id}
                        onOpenChange={(open) => setActionRoom(open ? conversation.id : '')}
                      >
                        <PopoverTrigger asChild>
                          <Button
                            className="connect-icon"
                            aria-label="Conversation actions"
                            title="Conversation actions"
                          >
                            <MoreVertical size={20} aria-hidden="true" />
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent
                          align="end"
                          sideOffset={8}
                          className="connect-header-menu"
                          aria-label="Conversation actions"
                        >
                          {[
                            {
                              label: navState.nav.favorites.includes(conversation.id)
                                ? 'Remove from favorites'
                                : 'Add to favorites',
                              icon: Star,
                              run: () =>
                                void navState
                                  .toggleFavorite(conversation.id, !navState.nav.favorites.includes(conversation.id))
                                  .catch((e) => setError(e.message)),
                            },
                            {
                              label: conversation.layout === 'forum' ? 'Forum topics' : 'Threads',
                              icon: MessageSquareText,
                              run: () => setPanel('threads'),
                            },
                            {
                              label: 'Files and boards',
                              icon: FolderOpen,
                              run: () => setPanel('knowledge'),
                            },
                            { label: 'Published work', icon: Briefcase, run: () => setPanel('work') },
                            { label: 'Details', icon: Info, run: () => setPanel('details') },
                            ...(calling
                              ? [
                                  {
                                    label: callToolsRoom === conversation.id ? 'Hide call tools' : 'Call tools',
                                    icon: Phone,
                                    run: () =>
                                      setCallToolsRoom(callToolsRoom === conversation.id ? '' : conversation.id),
                                  },
                                ]
                              : []),
                            {
                              label:
                                mentionsRoom === conversation.id
                                  ? 'Hide mentions in loaded history'
                                  : 'Mentions in loaded history',
                              icon: AtSign,
                              run: () => setMentionsRoom(mentionsRoom === conversation.id ? '' : conversation.id),
                            },
                            {
                              label: 'Local assistance',
                              icon: Lightbulb,
                              run: () => setAssistanceRoom(conversation.id),
                            },
                          ].map(({ label: text, icon: Icon, run: invoke }) => (
                            <Button
                              key={text}
                              onClick={() => {
                                setActionRoom('');
                                invoke();
                              }}
                            >
                              <Icon size={17} aria-hidden="true" />
                              {text}
                            </Button>
                          ))}
                        </PopoverContent>
                      </Popover>
                    </div>
                  </header>
                  {conversation.layout === 'forum' && (
                    <p className="connect-hint connect-forum-hint">
                      This is a forum: each new message starts a topic.{' '}
                      <Button className="connect-inline-link" onClick={() => setPanel('threads')}>
                        Browse topics
                      </Button>
                    </p>
                  )}
                  {(jumpNotice || jump) && (
                    <p className="connect-hint connect-jump-notice" role="status">
                      {jump ? 'Finding the message…' : jumpNotice}
                      {jumpNotice && (
                        <Button className="connect-inline-link" onClick={() => setJumpNotice('')}>
                          Dismiss
                        </Button>
                      )}
                    </p>
                  )}
                  {(error || chat.error) && (
                    <p className="connect-error" role="alert">
                      {error || chat.error}
                    </p>
                  )}
                  {calling?.notices}
                  {calling && callToolsRoom === conversation.id && (
                    <section className="connect-call-drawer" aria-label="Call tools">
                      <div className="connect-drawer-heading">
                        <strong>Call tools</strong>
                        <Button aria-label="Close call tools" onClick={() => setCallToolsRoom('')}>Close</Button>
                      </div>
                      {calling.details}
                    </section>
                  )}
                  {disabled && !conversation.archived && (
                    <section className="connect-call-drawer" aria-label="Voice room">
                      <HuddleCard
                        key={chat.selected}
                        conversation={chat.selected}
                        companyId={workspace.companyId}
                        revision={chat.callRevision}
                        command={chat.command}
                        nameOf={(id) => data.people.find((person) => person.id === id)?.name ?? ''}
                        userId={data.me.id}
                        canAct={false}
                      />
                    </section>
                  )}
                  <IntelligenceLauncher
                    controlledOpen={assistanceRoom === conversation.id}
                    onClose={() => setAssistanceRoom('')}
                    choices={chat.messages
                      .filter((m) => !m.removed)
                      .flatMap((m) => [
                        {
                          label: 'Message: ' + preview(m),
                          source: {
                            kind: 'message' as const,
                            id: m.id,
                            conversationId: chat.selected,
                            expectedRevision: m.revision,
                            selectedFieldSet: 'body',
                          },
                        },
                        ...(m.mediaIds ?? []).map((id) => ({
                          label: 'Attached audio from selected message',
                          source: {
                            kind: 'voice_media' as const,
                            id,
                            parentId: m.id,
                            conversationId: chat.selected,
                            expectedRevision: m.revision,
                            selectedFieldSet: 'audio',
                          },
                        })),
                      ])}
                  />
                  <div
                    className="connect-history"
                    ref={historyRef}
                    onScroll={(e) => {
                      const el = e.currentTarget;
                      const movingUp = scrollingTowardOlderMessages(
                        previousScrollTop.current,
                        el.scrollTop,
                      );
                      previousScrollTop.current = el.scrollTop;
                      atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 70;
                      captureAnchor();
                      const oldest = chat.messages[0]?.id;
                      if (
                        movingUp &&
                        !atBottom.current &&
                        chat.hasMore &&
                        !chat.olderBusy &&
                        oldest &&
                        requestedOlderFrom.current !== oldest
                      ) {
                        requestedOlderFrom.current = oldest;
                        void chat.loadMore().catch((error) => setError(error.message));
                      }
                      if (atBottom.current) {
                        setNewCount(0);
                        acknowledgeRead();
                      }
                    }}
                  >
                    {chat.hasMore && (
                      <Button
                        className="connect-load"
                        disabled={chat.olderBusy}
                        onClick={() => {
                          captureAnchor();
                          void chat.loadMore().catch((e) => setError(e.message));
                        }}
                      >
                        {chat.olderBusy ? 'Loading older messages…' : 'Load older messages'}
                      </Button>
                    )}
                    {timeline.length === 0 ? (
                      <div className="connect-empty-chat">
                        <MessagesSquare size={38} />
                        <h3>Start the conversation</h3>
                        <p>
                          {conversation.public
                            ? 'Messages here are visible to all active company members.'
                            : 'Messages and files stay within this conversation.'}
                        </p>
                      </div>
                    ) : (
                      <ol className="connect-messages">
                        {timeline.map((entry, i) => {
                          const date = new Date(entry.createdAt);
                          const previous = timeline[i - 1];
                          const day = (!previous ||
                            new Date(previous.createdAt).toDateString() !== date.toDateString()) && (
                            <div className="connect-day">
                              <span>
                                {date.toLocaleDateString(undefined, {
                                  day: 'numeric',
                                  month: 'short',
                                  year: 'numeric',
                                })}
                              </span>
                            </div>
                          );
                          if (entry.type === 'call') {
                            return (
                              <li className="connect-call-entry" key={`call:${entry.id}`}>
                                {day}
                                {entry.card}
                              </li>
                            );
                          }
                          const m = entry.message;
                          const author = names[m.senderId] ?? 'Company member';
                          const own = m.senderId === data.me.id;
                          const receipt = own && !m.removed ? messageReceipt(receipts, m.sequence) : null;
                          const receiptText = receiptLabel(receipt, conversation.kind, (id) => names[id] ?? 'Participant');
                          const ReceiptIcon = receipt?.state === 'sent' ? Check : CheckCheck;
                          return (
                            <li
                              className="connect-message-group"
                              key={m.id}
                              data-message-id={m.id}
                              data-sequence={m.sequence}
                              data-revision={m.revision}
                              tabIndex={-1}
                            >
                              {day}
                              <article
                                className={
                                  'connect-message' +
                                  (own ? ' connect-message-own' : '') +
                                  (m.removed ? ' connect-message-removed' : '')
                                }
                              >
                                <Avatar name={author} size="sm" />
                                <div className="connect-message-content">
                                  <div className="connect-message-meta">
                                    <strong>{own ? 'You' : (m.external?.name ?? author)}</strong>
                                    {!m.removed && <AutomatedBadge automation={m.automation} />}
                                    {m.external && <ExternalAuthorBadge author={m.external} />}
                                  </div>
                                  {m.replyToId && (
                                    <Button
                                      className="connect-reply-anchor"
                                      onClick={() => void openThread(m)}
                                    >
                                      ↳ In a thread
                                    </Button>
                                  )}
                                  {m.forwardedFrom && !m.removed && (
                                    <p className="connect-forwarded">
                                      {m.forwardedFrom.accessible &&
                                      m.forwardedFrom.conversationId &&
                                      m.forwardedFrom.messageId ? (
                                        <Button
                                          className="connect-forwarded-link"
                                          onClick={() =>
                                            openMessageLink({
                                              conversationId: m.forwardedFrom!.conversationId!,
                                              messageId: m.forwardedFrom!.messageId!,
                                            })
                                          }
                                        >
                                          <Forward size={14} aria-hidden="true" />{' '}
                                          {forwardSourceText(m.forwardedFrom, roomTitle(m.forwardedFrom.conversationId))}
                                        </Button>
                                      ) : (
                                        <span>
                                          <Forward size={14} aria-hidden="true" /> {forwardSourceText(m.forwardedFrom)}
                                        </span>
                                      )}
                                      {!!m.forwardedFrom.omittedAttachments && (
                                        <small> {omittedAttachmentsText(m.forwardedFrom.omittedAttachments)}</small>
                                      )}
                                    </p>
                                  )}
                                  <div className="connect-message-bubble">
                                    {!m.removed && m.format === meetingInvitationFormat ? (
                                      <MeetingInvitationCard company={workspace.companyId} userId={data.me.id}
                                        conversationId={m.conversationId} messageId={m.id} />
                                    ) : messageText(m) &&
                                      (m.removed ? (
                                        <p className="connect-message-body">{messageText(m)}</p>
                                      ) : (
                                        <RichText
                                          className="connect-message-body connect-rich"
                                          body={messageText(m)}
                                          format={m.format}
                                          mentions={messageMentionTargets(m, names)}
                                          onMessageLink={openMessageLink}
                                        />
                                      ))}
                                    {attachments(m)}
                                    <span className="connect-message-stamp">
                                      {m.revision > 1 && !m.removed && <small>edited</small>}
                                      <time dateTime={m.createdAt}>
                                        {date.toLocaleTimeString(undefined, {
                                          hour: 'numeric',
                                          minute: '2-digit',
                                        })}
                                      </time>
                                      {receipt && (
                                        <span
                                          className="connect-message-receipt"
                                          data-receipt-state={receipt.state}
                                          title={receiptText}
                                          role="img"
                                          aria-label={receiptText}
                                        >
                                          <ReceiptIcon aria-hidden="true" size={15} strokeWidth={2.3} />
                                        </span>
                                      )}
                                    </span>
                                  </div>
                                  {!m.removed && m.body && (
                                    <KnowledgeLinkCards
                                      body={m.body}
                                      companyId={workspace.companyId}
                                      canOpenConversation={canOpenConversation}
                                      onOpenBoard={openKnowledgeBoard}
                                    />
                                  )}
                                  {!m.removed && (
                                    <MessageSigns
                                      reactions={m.reactions}
                                      canReact={canReact}
                                      onReact={(emoji, active) =>
                                        chat.command(`/conversations/${m.conversationId}/messages/${m.id}/reactions`, { emoji, active })
                                      }
                                    />
                                  )}
                                  {receipt && m.sequence === lastOwnSequence && (
                                    <p className={conversation.kind === 'group' && receipt.state === 'seen' ? 'connect-receipt' : 'sr-only'} aria-live="polite">
                                      {receiptText}
                                    </p>
                                  )}
                                  {!m.removed && (
                                    <div className="connect-message-actions">
                                      <Button disabled={disabled} onClick={() => chooseReply(m)}>
                                        Reply
                                      </Button>
                                      <Button onClick={() => void openThread(m)}>Open thread</Button>
                                      <Button
                                        aria-label={`More actions for message from ${author}`}
                                        onClick={() => setActionSource(m)}
                                      >
                                        <MoreHorizontal size={18} />
                                      </Button>
                                    </div>
                                  )}
                                </div>
                              </article>
                            </li>
                          );
                        })}
                      </ol>
                    )}
                  </div>
                  <div className="connect-typing-slot" ref={setTypingTarget} />
                  <footer className="connect-compose-area">
                    {attachmentTransfer && !disabled && attachmentConversation === chat.selected && (
                      <div className="connect-media-transfer" role="status">
                        <strong>{attachmentTransferLabel(attachmentTransfer)}</strong>
                        <small>{attachmentTransfer.fileName}</small>
                        <Progress aria-label={attachmentTransferLabel(attachmentTransfer)} />
                      </div>
                    )}
                    {!!newCount && (
                      <Button
                        onClick={() => {
                          const el = historyRef.current;
                          if (el) el.scrollTop = el.scrollHeight;
                          atBottom.current = true;
                          setNewCount(0);
                          acknowledgeRead();
                        }}
                      >
                        {newCount} new messages
                      </Button>
                    )}
                    {mentionsRoom === conversation.id && (
                      <section className="connect-loaded-mentions" aria-label="Mentions in loaded history">
                        <div className="connect-drawer-heading">
                          <strong>Mentions in loaded history</strong>
                          <Button aria-label="Close mentions" onClick={() => setMentionsRoom('')}>Close</Button>
                        </div>
                        {!chat.messages.some((m) => !m.removed && (m.mentionAll || m.mentionIds?.includes(data.me.id))) && (
                          <p className="connect-hint">No mentions in the loaded messages.</p>
                        )}
                        {chat.messages
                          .filter(
                            (m) => !m.removed && (m.mentionAll || m.mentionIds?.includes(data.me.id)),
                          )
                          .map((m) => (
                            <Button
                              key={m.id}
                              onClick={() => onTarget({ conversationId: chat.selected, messageId: m.id })}
                            >
                              {m.mentionAll ? '@all · ' : ''}
                              {preview(m, 80)}
                            </Button>
                          ))}
                        {chat.hasMore && (
                          <Button disabled={chat.olderBusy} onClick={() => void chat.loadMore()}>
                            Load older mentions
                          </Button>
                        )}
                      </section>
                    )}
                    {capabilities?.scheduledSend && (
                      <ScheduledMessages
                        storeKey={schedules.key}
                        rows={schedules.rows}
                        conversationId={chat.selected}
                        format={messageFormat}
                        command={chat.command}
                        reload={schedules.reload}
                        editable={!disabled}
                      />
                    )}
                    {disabled ? (
                      <p className="connect-readonly">
                        <LockKeyhole size={16} />
                        {conversation.archived
                          ? 'This conversation is archived. Reopen it in details to send messages.'
                          : conversation.postingBlocked
                            ? 'Messaging and calls are unavailable in this conversation.'
                            : announcementOnly
                              ? 'This is an announcement channel. Only its owner and moderators post here.'
                              : 'You have read-only access to this conversation.'}
                      </p>
                    ) : (
                      <>
                        {conversation.externalShared && <ExternalChannelNotice />}
                        <Composer
                          compact
                          onSchedule={
                            capabilities?.scheduledSend
                              ? async (input, when) => {
                                  const answer = await chat.command<{ scheduledMessage: ScheduledMessage }>(
                                    scheduledCreatePath(chat.selected),
                                    scheduleRequest(input, when.local, when.zone, when.choice),
                                  );
                                  scheduledStore.upsert(schedules.key, answer.scheduledMessage);
                                  setAnnouncement('Message scheduled.');
                                }
                              : undefined
                          }
                          durable={workspace.mode === 'api'}
                          scope={draftScope}
                          members={chat.members}
                          names={names}
                          canMentionAll={['owner', 'moderator'].includes(me?.role ?? '')}
                          disabled={disabled}
                          format={messageFormat}
                          onEditLast={editLastOwnMessage}
                          reply={reply}
                          onAttach={() => {
                            setAttachmentTransfer(null);
                            setAttachmentConversation(chat.selected);
                          }}
                          onClearReply={() => chooseReply(null)}
                          send={(input) =>
                            chat.command(`/conversations/${chat.selected}/messages`, input)
                          }
                        />
                      </>
                    )}
                    <p role="status" className="sr-only">
                      {announcement}
                    </p>
                  </footer>
                </>
              );
            }}
          </Calls>
        ) : (
          <div className="connect-welcome">
            <div className="connect-welcome-icon">
              <MessagesSquare size={38} />
            </div>
            <h2>{chat.selected ? 'Checking conversation access…' : 'A place to stay connected'}</h2>
            <p>
              {chat.selected
                ? 'Your current permissions are checked before messages appear.'
                : 'Open a conversation to catch up, share updates, or turn a discussion into accountable work.'}
            </p>
            {(error || chat.error) && (
              <p role="alert" className="connect-error">
                {error || chat.error}
              </p>
            )}
            {chat.selected && (
              <Button className="button" onClick={() => chat.select('')}>
                Back to conversations
              </Button>
            )}
            {!chat.selected && data.me.role !== 'viewer' && (
              <Button
                variant="default"
                size="workspace"
                className="button button-primary"
                onClick={() => setCreating(true)}
              >
                <Plus size={17} />
                Message a person
              </Button>
            )}
            <small>
              <LockKeyhole size={13} />
              Private conversations stay with their participants.
            </small>
          </div>
        )}
      </section>
      {!!attachmentConversation && attachmentConversation === chat.selected && !disabled && (
        <MediaComposer
          key={attachmentConversation}
          company={workspace.companyId}
          conversation={chat.selected}
          disabled={disabled}
          readiness={readiness.readiness}
          onRecheck={readiness.recheck}
          onTransfer={setAttachmentTransfer}
          onClose={() => setAttachmentConversation('')}
          onSend={async (body, mediaIds, clientMessageId) => {
            await chat.command(`/conversations/${chat.selected}/messages`, {
              body,
              mediaIds,
              clientMessageId,
            });
            setAttachmentTransfer(null);
            setAttachmentConversation('');
          }}
        >
          {conversation?.externalShared && <ExternalChannelNotice />}
        </MediaComposer>
      )}
      {creating && (
        <NewConversation
          data={data}
          command={chat.command}
          nav={navState.nav}
          initialKind={channelTarget ? 'channel' : 'dm'}
          initialSpaceId={channelTarget?.spaceId}
          initialCategoryId={channelTarget?.categoryId}
          onClose={() => {
            setCreating(false);
            setChannelTarget(null);
          }}
          onOpen={async (id) => {
            await chat.refreshList();
            chat.select(id);
            setCreating(false);
            setChannelTarget(null);
            void navState.reload().catch(() => {});
          }}
        />
      )}
      {spaceDialog === 'create' && (
        <CreateSpaceDialog
          data={data}
          command={chat.command}
          onClose={() => setSpaceDialog(null)}
          onCreated={() => {
            setSpaceDialog(null);
            void navState.reload().catch((e) => setError(e.message));
          }}
        />
      )}
      {spaceDialog &&
        spaceDialog !== 'create' &&
        (() => {
          const space = navState.nav.spaces.find((s) => s.id === spaceDialog.manage);
          return space ? (
            <ManageSpaceDialog
              space={space}
              nav={navState.nav}
              data={data}
              command={chat.command}
              onClose={() => setSpaceDialog(null)}
              onChanged={async () => {
                await navState.reload();
                await chat.refreshList();
              }}
            />
          ) : null;
        })()}
      {panel === 'knowledge' && conversation && (
        <Modal
          open
          wide
          title="Files and boards"
          description="Files, boards and notes shared in this conversation. Links open only for people who can read it."
          onClose={() => setPanel(null)}
        >
          <div className="connect-dialog-body">
            <KnowledgeTabs
              key={chat.selected}
              companyId={workspace.companyId}
              userId={data.me.id}
              conversationId={chat.selected}
              onOpenWhiteboard={(boardId) => onOpenBoardPage({ conversationId: chat.selected, boardId })}
            />
          </div>
        </Modal>
      )}
      {panel === 'scheduled' && (
        <Modal
          open
          title="Scheduled messages"
          description="Your pending and failed scheduled messages in every conversation. Only you see them."
          onClose={() => setPanel(null)}
        >
          <div className="connect-dialog-body">
            <ScheduledMessages
              storeKey={schedules.key}
              rows={schedules.rows}
              command={chat.command}
              reload={schedules.reload}
              editable={false}
              roomLabel={(row) => scheduledRoomLabel(row, roomTitle(row.conversationId))}
              onOpenRoom={(row) => {
                setPanel(null);
                chat.select(row.conversationId);
              }}
              emptyText="No scheduled or failed messages."
            />
          </div>
        </Modal>
      )}
      {(panel === 'search' || panel === 'saved') && (
        <ConnectModal
          wide
          title={panel === 'saved' ? 'Saved messages' : 'Find messages'}
          description="Results include only messages you can currently access."
          onClose={() => setPanel(null)}
        >
          <DailyTools
            key={chat.changedSources?.revision ?? 0}
            conversation={chat.selected}
            data={data}
            command={chat.command}
            select={(id, messageId) => {
              setPanel(null);
              onTarget({ conversationId: id, messageId });
              chat.select(id);
            }}
            initialMode={panel === 'saved' ? 'saved' : ''}
          />
        </ConnectModal>
      )}
      {panel === 'notifications' && (
        <ConnectModal
          title="Notifications"
          description="Activity from conversations you can access."
          onClose={() => setPanel(null)}
        >
          <NotificationCenter
            company={workspace.companyId}
            userId={data.me.id}
            center={notifications.center}
            error={notifications.error}
            roomName={(id) => {
              const room = chat.conversations.find((c) => c.id === id);
              return room ? label(room) : undefined;
            }}
            onOpen={(item) => {
              void onOpenNotification(item).then((opened) => {
                if (opened) setPanel(null);
              });
            }}
            onChanged={() => void notifications.refresh()}
          />
        </ConnectModal>
      )}
      {panel === 'details' && conversation && (
        <ConnectModal
          title="Conversation details"
          description={label(conversation)}
          onClose={() => setPanel(null)}
        >
          <div className="connect-details-content">
            <ConversationSettings
              conversation={conversation}
              members={chat.members}
              data={data}
              command={chat.command}
              nav={navState.nav}
              companyId={workspace.companyId}
              onDetailsChanged={() => {
                void chat.refresh();
                void chat.refreshList().catch(() => {});
              }}
            />
            {conversation.kind !== 'channel' && !conversation.public && (
              <ReceiptSettings limited={!seenByEligible(conversation, chat.members.length)} />
            )}
            {conversation.kind === 'dm' && <LastSeenSettings />}
            <RoomNotificationSettings conversationId={conversation.id} command={chat.command} />
            {conversation.kind === 'channel' && workspace.mode === 'api' && (
              <ExternalGuests
                company={workspace.companyId}
                conversationId={conversation.id}
                fullHistoryAllowed={conversation.historyVisibility !== 'from_join'}
                onChanged={() => {
                  void chat.refresh();
                  void chat.refreshList().catch(() => {});
                }}
              />
            )}
            <div className="connect-settings-block">
              <h3>Work publication</h3>
              <p>Always enabled for participants who can post.</p>
            </div>
            {me?.role === 'owner' && data.me.role !== 'viewer' && (
              <Label className="connect-settings-block connect-policy">
                <span className="connect-settings-heading">Message sharing policy</span>
                <WorkspaceSelect
                  value={conversation.forwarding}
                  onValueChange={(selectedValue) =>
                    run(
                      `/conversations/${chat.selected}`,
                      { expectedVersion: conversation.version, forwarding: selectedValue },
                      'PATCH',
                    )
                  }
                >
                  <SelectOption value="deny">Private — restrict forwarding and export</SelectOption>
                  <SelectOption value="selected">
                    Allow selected forwarding and export
                  </SelectOption>
                </WorkspaceSelect>
                <small>
                  Task, request and expense publication has its own audience review.
                </small>
              </Label>
            )}
            <div className="connect-settings-block connect-settings-links">
              <h3>Records and exports</h3>
              <Button className="connect-settings-link" onClick={() => setPanel('records')}>
                <ClipboardCheck size={16} aria-hidden="true" />
                <span>Acknowledgements, polls, events and decisions</span>
                <ChevronRight size={16} aria-hidden="true" />
              </Button>
              {me?.role === 'owner' && conversation.forwarding === 'selected' && (
                <Button
                  className="connect-settings-link"
                  disabled={disabled || !chat.messages.some((m) => !m.removed)}
                  onClick={() => {
                    setPanel(null);
                    setExporting(true);
                  }}
                >
                  <FileDown size={16} aria-hidden="true" />
                  <span>Export selected messages with audit</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </Button>
              )}
            </div>
          </div>
        </ConnectModal>
      )}
      {(panel === 'work' || workSource) && conversation && (
        <Modal
          open
          title={workSource ? 'Publish selected message' : 'Published work'}
          description="Tasks, intake requests and expense drafts use their existing approval controls."
          onClose={() => {
            setPanel(null);
            setWorkSource(null);
          }}
          wide
        >
          <div className="connect-dialog-body">
            <WorkflowTools
              conversation={conversation}
              onTask={onTask}
              onProject={onProject}
              onSource={(messageId) => {
                setPanel(null);
                setWorkSource(null);
                onTarget({ conversationId: chat.selected, messageId });
              }}
              source={workSource}
              data={data}
              command={chat.command}
              onClose={() => {
                setPanel(null);
                setWorkSource(null);
                void workspace.refresh();
              }}
            />
          </div>
        </Modal>
      )}
      {(panel === 'records' || structured) && conversation && (
        <Modal
          open
          title="Conversation records"
          description="Acknowledgements, polls, events and decisions"
          onClose={() => {
            setPanel(null);
            setStructured(null);
          }}
          wide
        >
          <div className="connect-dialog-body">
            <Structured
              conversation={conversation}
              members={chat.members}
              sourceReady={
                !disabled &&
                chat.selected === conversation.id &&
                !!structured &&
                chat.messages.some(
                  (m) => m.id === structured.id && m.revision === structured.revision && !m.removed,
                )
              }
              source={structured}
              data={data}
              command={chat.command}
              onClose={() => {
                setStructured(null);
                setPanel(null);
              }}
            />
          </div>
        </Modal>
      )}
      {panel === 'threads' && conversation && (
        <Modal
          open
          title={conversation.layout === 'forum' ? 'Forum topics' : 'Threads'}
          description="Only threads you can currently read are listed."
          onClose={() => setPanel(null)}
          wide
        >
          <div className="connect-dialog-body">
            <ThreadList
              conversationId={conversation.id}
              forum={conversation.layout === 'forum'}
              forumTags={conversation.forumTags ?? []}
              command={chat.command}
              names={names}
              preview={(m) => preview(m, 140)}
              onOpen={(root) => {
                setPanel(null);
                void openThread({ ...root, replyToId: '' });
              }}
            />
          </div>
        </Modal>
      )}
      {threadClosed && !thread && conversation && (
        <Modal
          open
          title={threadClosed === 'removed' ? 'Thread closed' : 'Thread unavailable'}
          onClose={() => setThreadClosed(null)}
        >
          <div className="connect-dialog-body connect-thread">
            <p role="status" className="connect-hint">
              {threadClosedText(threadClosed)}
            </p>
            <Button onClick={() => setThreadClosed(null)}>Close</Button>
          </div>
        </Modal>
      )}
      {thread && conversation && (
        <Modal
          open
          title={conversation.layout === 'forum' ? 'Topic' : 'Thread'}
          description="Replies stay within this conversation’s current permissions."
          onClose={() => setThread(null)}
        >
          <div className="connect-dialog-body connect-thread">
            {!chat.messages.some((m) => m.id === thread.root.id) && (
              <Button
                className="connect-inline-link"
                onClick={() => {
                  const id = thread.root.id;
                  setThread(null);
                  startJump(id);
                }}
              >
                Show in conversation
              </Button>
            )}
            <ThreadControls
              conversationId={conversation.id}
              summary={threadSummary?.rootId === thread.root.id ? threadSummary : null}
              offeredTags={conversation.forumTags ?? []}
              command={chat.command}
              onSummary={(next) =>
                setThreadSummary((current) =>
                  thread && next.rootId === thread.root.id ? next : current,
                )
              }
            />
            {!thread.root.removed && <AutomatedBadge automation={thread.root.automation} />}
            {messageText(thread.root) && (
              <blockquote>
                <RichText
                  body={messageText(thread.root)}
                  format={thread.root.format}
                  mentions={messageMentionTargets(thread.root, names)}
                  onMessageLink={openMessageLink}
                />
              </blockquote>
            )}
            {attachments(thread.root)}
            <ThreadReplies
              messages={thread.messages}
              hasOlder={thread.hasOlder}
              loadOlder={loadOlderReplies}
            >
              {(m) => {
                const own = m.senderId === data.me.id;
                return (
                  <article
                    key={m.id}
                    data-thread-reply-id={m.id}
                    className={own ? 'connect-thread-own' : undefined}
                  >
                    <strong>{own ? 'You' : (m.external?.name ?? names[m.senderId] ?? 'Company member')}</strong>
                    {!m.removed && <AutomatedBadge automation={m.automation} />}
                    {m.external && <ExternalAuthorBadge author={m.external} />}
                    {messageText(m) &&
                      (m.removed ? (
                        <p>{messageText(m)}</p>
                      ) : (
                        <RichText
                          body={messageText(m)}
                          format={m.format}
                          mentions={messageMentionTargets(m, names)}
                          onMessageLink={openMessageLink}
                        />
                      ))}
                    {attachments(m)}
                    {/* T021/T022: thread replies share the message actions. */}
                    {!m.removed && (
                      <Button
                        className="connect-thread-reply-actions"
                        aria-label={`More actions for reply from ${own ? 'you' : (names[m.senderId] ?? 'Company member')}`}
                        onClick={() => setActionSource(m)}
                      >
                        <MoreHorizontal size={16} />
                      </Button>
                    )}
                  </article>
                );
              }}
            </ThreadReplies>
            {!thread.messages.length && (
              <p className="connect-hint">
                No replies yet. Keep this discussion together with a thread reply.
              </p>
            )}
            {conversation?.externalShared && !disabled && <ExternalChannelNotice />}
            <Composer
              durable={workspace.mode === 'api'}
              scope={{ ...draftScope, threadRootId: thread.root.id }}
              members={chat.members}
              names={names}
              disabled={disabled}
              format={messageFormat}
              reply={null}
              onClearReply={() => {}}
              send={async (input) => {
                const result = await chat.command<{ message: Message }>(
                  `/conversations/${chat.selected}/messages`,
                  { ...input, replyToId: thread.root.id },
                );
                refreshThread();
                return result;
              }}
            />
          </div>
        </Modal>
      )}
      {activePicture && (
        <Modal open title="Image preview" onClose={() => setPicture(null)} wide>
          <div className="connect-dialog-body connect-picture-dialog">
            <ChatPicture
              key={activePicture.id}
              url={mediaURL(activePicture.id, 'preview')}
              name="Shared image"
            />
            <a className="connect-file" href={mediaURL(activePicture.id, 'download')}>
              <FileDown size={17} /> Download original
            </a>
          </div>
        </Modal>
      )}
      {actionSource && conversation && (
        <Modal
          open
          title="Message actions"
          description={[automatedLabel(actionSource.automation), preview(actionSource) || 'Attachment'].filter(Boolean).join(': ')}
          onClose={() => setActionSource(null)}
        >
          <div className="connect-action-menu">
            <MessageInteractions
              conversationId={chat.selected}
              message={actionSource}
              canReact={canReact}
              canPin={!disabled && ['owner', 'moderator'].includes(me?.role ?? '')}
              command={chat.command}
            />
            {(
              [
                [
                  'Respond',
                  [
                    ['Reply', disabled, () => chooseReply(actionSource), Reply],
                    ['Open thread', false, () => void openThread(actionSource), MessageSquareText],
                  ],
                ],
                [
                  'Share',
                  [
                    ['Copy text', false, () => copyMessageText(actionSource), Copy],
                    ['Copy link', false, () => copyMessageLink(actionSource), Link2],
                    ...(capabilities?.forwarding
                      ? [['Forward', !forwardable, () => setForwarding(actionSource), Forward]]
                      : []),
                  ],
                ],
                [
                  'Only for you',
                  [
                    [
                      'Save privately',
                      false,
                      () =>
                        run(`/conversations/${chat.selected}/messages/${actionSource.id}/save`, {
                          saved: true,
                        }),
                      Bookmark,
                    ],
                    ['Remind me privately', false, () => setRemind(actionSource), BellRing],
                  ],
                ],
                [
                  'Turn into work',
                  [
                    [
                      'Create task',
                      disabled || actionSource.removed,
                      () => setConversion(actionSource),
                      ListChecks,
                    ],
                    [
                      'Publish request / expense draft',
                      disabled || actionSource.removed,
                      () => setWorkSource(actionSource),
                      Briefcase,
                    ],
                    [
                      'Request acknowledgement / poll / decision',
                      disabled,
                      () => setStructured(actionSource),
                      ClipboardCheck,
                    ],
                  ],
                ],
                ...(actionSource.senderId === data.me.id
                  ? [
                      [
                        'Your message',
                        [
                          ...(actionSource.automation || actionSource.format === meetingInvitationFormat
                            ? []
                            : [['Edit', disabled, () => setEdit(actionSource), Pencil]]),
                          ['Remove', !canRemoveOwn, () => setRemove(actionSource), Trash2],
                        ],
                      ],
                    ]
                  : []),
              ] as [string, [string, boolean, () => void, typeof Reply][]][]
            ).map(([group, items]) => (
              <div className="connect-action-group" key={group} role="group" aria-label={group}>
                <h3>{group}</h3>
                {items.map(([name, inactive, fn, Icon]) => (
                  <Button
                    key={name}
                    className={name === 'Remove' ? 'connect-action-danger' : undefined}
                    disabled={Boolean(inactive)}
                    onClick={() => {
                      fn();
                      setActionSource(null);
                    }}
                  >
                    <Icon size={16} aria-hidden="true" />
                    <span>{name}</span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </Button>
                ))}
              </div>
            ))}
          </div>
        </Modal>
      )}
      {forwarding && conversation && (
        <ForwardDialog
          message={forwarding}
          sourceConversationId={chat.selected}
          sourceTitle={label(conversation)}
          rooms={chat.conversations}
          label={label}
          command={chat.command}
          onClose={() => setForwarding(null)}
          onForwarded={(destination) => {
            setForwarding(null);
            setAnnouncement(`Forwarded to ${label(destination)}.`);
          }}
        />
      )}
      {edit && (
        <MessageEditDialog
          message={edit}
          format={messageFormat}
          names={names}
          onClose={() => setEdit(null)}
          onSubmit={async (change) => {
            await action(`/conversations/${chat.selected}/messages/${edit.id}`, change, 'PATCH');
            setEdit(null);
          }}
        />
      )}
      {remind && (
        <TextAction
          title="Private reminder"
          label="Remind me at"
          initial=""
          type="datetime-local"
          description="This reminder is visible only to you. Time uses this device’s timezone."
          onClose={() => setRemind(null)}
          onSubmit={async (at) => {
            await action(`/conversations/${chat.selected}/messages/${remind.id}/save`, {
              saved: true,
              remindAt: new Date(at).toISOString(),
            });
            setRemind(null);
          }}
        />
      )}
      {remove && (
        <TextAction
          title="Remove message"
          label="Type REMOVE to confirm"
          initial=""
          description="The message will be removed for conversation participants."
          onClose={() => setRemove(null)}
          onSubmit={async (value) => {
            if (value !== 'REMOVE') throw Error('Type REMOVE to confirm.');
            await action(
              `/conversations/${chat.selected}/messages/${remove.id}`,
              { expectedRevision: remove.revision, removed: true },
              'PATCH',
            );
            setRemove(null);
          }}
        />
      )}
      {exporting && conversation && (
        <ConversationExport
          scope={`${data.company.id}:${conversation.id}`}
          conversation={conversation}
          messages={chat.messages}
          names={names}
          command={chat.command}
          onClose={() => setExporting(false)}
        />
      )}
      {conversion && conversation && (
        <Modal
          open
          title="Create work from message"
          description="Review the task and its audience before publishing."
          onClose={() => setConversion(null)}
          wide
        >
          <MessageTaskConversion
            message={conversion}
            conversation={conversation}
            data={data}
            command={chat.command}
            onClose={() => {
              setConversion(null);
              void workspace.refresh();
            }}
          />
        </Modal>
      )}
    </div>
  );
}
function TextAction({
  title,
  label,
  initial,
  description,
  type,
  onClose,
  onSubmit,
}: {
  title: string;
  label: string;
  initial: string;
  description?: string;
  type?: string;
  onClose: () => void;
  onSubmit: (value: string) => Promise<void>;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal open title={title} description={description} onClose={onClose}>
      <FieldGroup
        as="form"
        className="connect-dialog-body"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          void onSubmit(value)
            .catch((e) => setError(e.message))
            .finally(() => setBusy(false));
        }}
      >
        <Label>
          {label}
          {type ? (
            <Input required type={type} value={value} onChange={(e) => setValue(e.target.value)} />
          ) : (
            <Textarea
              required
              maxLength={20000}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          )}
        </Label>
        {error && <p role="alert">{error}</p>}
        <div className="connect-dialog-footer">
          <Button type="button" className="button" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="default"
            size="workspace"
            className="button button-primary"
            disabled={busy || !value.trim()}
          >
            {busy ? 'Saving…' : 'Confirm'}
          </Button>
        </div>
      </FieldGroup>
    </Modal>
  );
}
