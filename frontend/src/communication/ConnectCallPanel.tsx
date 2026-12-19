import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useLocalParticipant, useRemoteParticipants } from '@livekit/components-react';
import { RoomEvent } from 'livekit-client';
import {
  Download,
  MessageSquare,
  Mic,
  MicOff,
  NotebookPen,
  Search,
  SendHorizontal,
  Users,
  X,
} from 'lucide-react';
import { initials } from '../../../shared/communication/callLayout';
import { withExternalNames } from '../../../shared/communication/externalChannels';
import { chatMediaBody } from '../../../shared/communication/media';
import { classifySendError, roomCheckFromMeta } from '../../../shared/communication/offline';
import { readEligible } from '../../../shared/communication/receipts';
import { messageBodyProblem, messagePlainText } from '../../../shared/communication/richText';
import { businessKey } from '../data/businessAttempts';
import { communicationRequest } from './api';
import { useCommunication } from './store';
import type { Conversation, Member, Message } from './types';
import './ConnectCallPanel.css';

export type ConnectCallTab = 'chat' | 'people' | 'notes';

interface ConnectCallPanelProps {
  id: string;
  company: string;
  conversationId: string;
  userId: string;
  callId: string;
  name: string;
  tab: ConnectCallTab | null;
  onTab: (tab: ConnectCallTab) => void;
  onClose: () => void;
}

type ConversationChat = ReturnType<typeof useCommunication>;

function accessVersion(conversation: Conversation | null, member?: Member) {
  return JSON.stringify([
    conversation?.version,
    member?.epoch,
    member?.role,
    member?.historyFromSequence,
    member?.active,
  ]);
}

function CallChat({
  chat,
  userId,
  active,
  names,
}: {
  chat: ConversationChat;
  userId: string;
  active: boolean;
  names: Record<string, string>;
}) {
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<{ clientMessageId: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sendError, setSendError] = useState('');
  const sending = useRef(false);
  const alive = useRef(true);
  const history = useRef<HTMLDivElement>(null);
  const atLatest = useRef(true);
  const olderHeight = useRef<number | null>(null);
  const readSent = useRef(0);
  const me = chat.members.find((member) => member.userId === userId);
  const authorized = !!chat.conversation && chat.conversation.id === chat.selected;
  const canPost = authorized && roomCheckFromMeta(chat, userId).canPost && me?.active !== false;
  const messages = authorized ? chat.messages : [];
  const messageNames = withExternalNames(names, messages);
  const path = `/conversations/${encodeURIComponent(chat.selected)}`;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  function acknowledgeRead() {
    const latest = messages.at(-1);
    if (
      !active ||
      !latest ||
      !readEligible({
        visible: document.visibilityState === 'visible',
        focused: document.hasFocus(),
        atLatest: atLatest.current,
      }) ||
      latest.sequence <= Math.max(readSent.current, me?.readSequence ?? 0)
    )
      return;
    readSent.current = latest.sequence;
    void chat.command(`${path}/read`, { sequence: latest.sequence }).catch(() => {
      if (readSent.current === latest.sequence) readSent.current = me?.readSequence ?? 0;
    });
  }
  const reportRead = useEffectEvent(acknowledgeRead);
  useEffect(() => {
    if (!active || !history.current) return;
    const element = history.current;
    if (olderHeight.current !== null) {
      element.scrollTop += element.scrollHeight - olderHeight.current;
      olderHeight.current = null;
    } else if (atLatest.current) element.scrollTop = element.scrollHeight;
    reportRead();
  }, [messages.length, messages.at(-1)?.sequence, active]);
  useEffect(() => {
    if (!active) return;
    const check = () => reportRead();
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    const timer = window.setInterval(check, 15000);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
      window.clearInterval(timer);
    };
  }, [active]);
  useEffect(() => {
    if (
      !busy &&
      pending &&
      messages.some(
        (message) =>
          message.senderId === userId && message.clientMessageId === pending.clientMessageId,
      )
    ) {
      setPending(null);
      setDraft('');
      setSendError('');
    }
  }, [messages, busy, pending, userId]);

  async function send() {
    if (sending.current || !canPost || !draft.trim()) return;
    const problem = messageBodyProblem(draft);
    if (problem) {
      setSendError(problem);
      return;
    }
    const payload = pending ?? { clientMessageId: businessKey(), body: draft };
    sending.current = true;
    setBusy(true);
    setSendError('');
    setPending(payload);
    try {
      // Revalidate authorization before an uncertain retry. A user who was
      // removed and rejoined while offline has a different membership epoch.
      const current = await chat.command<{
        conversation: Conversation;
        members: Member[];
        permissions?: Conversation['permissions'];
      }>(path, undefined, 'GET');
      if (!alive.current) return;
      const currentMember = current.members.find((member) => member.userId === userId);
      if (
        current.conversation.id !== chat.selected ||
        accessVersion(current.conversation, currentMember) !==
          accessVersion(chat.conversation, me) ||
        !roomCheckFromMeta(current, userId).canPost ||
        currentMember?.active === false
      ) {
        setPending(null);
        setDraft('');
        setSendError('Conversation access changed. Please compose a new message.');
        await chat.refresh();
        return;
      }
      await chat.command<{ message: Message }>(`${path}/messages`, { ...payload, replyToId: '' });
      atLatest.current = true;
      setPending(null);
      setDraft('');
      if (history.current) history.current.scrollTop = history.current.scrollHeight;
    } catch (error) {
      const kind = classifySendError(error);
      // A request without a definitive answer must be retried with the same ID and body.
      if (kind !== 'transient') setPending(null);
      setSendError(error instanceof Error ? error.message : 'Could not send the message.');
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="connect-call-chat">
      <p className="connect-panel-hint">
        Messages are shared in this conversation and remain after the call.
      </p>
      {chat.error && (
        <p className="connect-panel-error" role="alert">
          {chat.error}
        </p>
      )}
      <div
        className="connect-call-history"
        ref={history}
        tabIndex={0}
        role="log"
        aria-label="Conversation history"
        onScroll={() => {
          const element = history.current;
          if (element)
            atLatest.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
          acknowledgeRead();
        }}
      >
        {authorized && chat.hasMore && (
          <button
            type="button"
            className="connect-panel-secondary"
            disabled={chat.olderBusy}
            onClick={() => {
              olderHeight.current = history.current?.scrollHeight ?? null;
              atLatest.current = false;
              void chat.loadMore();
            }}
          >
            Load older messages
          </button>
        )}
        {!authorized ? (
          <p className="connect-panel-hint" role="status">
            {chat.error ? 'Chat unavailable' : 'Checking conversation access...'}
          </p>
        ) : messages.length === 0 ? (
          <p className="connect-panel-hint">No messages yet.</p>
        ) : (
          <ol aria-label="Conversation messages" className="connect-panel-messages">
            {messages.map((message) => {
              const mine = message.senderId === userId;
              const sender = mine ? 'You' : messageNames[message.senderId] || 'Participant';
              const body = message.removed
                ? 'Message removed'
                : messagePlainText(chatMediaBody(message.body, message), {
                    format: message.format,
                  });
              return (
                <li key={message.id} className={mine ? 'mine' : undefined}>
                  <span className="connect-panel-message-author">
                    <strong>{sender}</strong>
                    {message.createdAt && (
                      <time dateTime={message.createdAt}>
                        {new Date(message.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </time>
                    )}
                  </span>
                  <p dir="auto">{body}</p>
                  {!message.removed && !!message.mediaIds?.length && (
                    <small>Attachment in conversation</small>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>
      {authorized && !canPost && (
        <p className="connect-panel-hint">You have read-only access to this conversation.</p>
      )}
      <form
        className="connect-panel-composer"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        {sendError && (
          <p className="connect-panel-error" role="alert">
            {sendError}
            {pending && ' Retry to confirm delivery.'}
          </p>
        )}
        <div className="connect-panel-send-row">
          <textarea
            aria-label="Message"
            placeholder="Write a message..."
            rows={2}
            maxLength={20000}
            value={draft}
            disabled={!canPost || busy || !!pending}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send();
              }
            }}
          />
          <button
            type="submit"
            className="connect-panel-send"
            aria-label={pending && !busy ? 'Retry send' : 'Send message'}
            disabled={!canPost || busy || !draft.trim()}
          >
            <SendHorizontal size={19} aria-hidden="true" />
          </button>
        </div>
        {busy && (
          <p className="connect-panel-hint" role="status">
            Sending...
          </p>
        )}
      </form>
    </div>
  );
}

interface Invitation {
  userId: string;
  state: 'invited' | 'ringing';
}

function CallPeople({
  company,
  callId,
  conversationId,
  userId,
  names,
  active,
}: {
  company: string;
  callId: string;
  conversationId: string;
  userId: string;
  names: Record<string, string>;
  active: boolean;
}) {
  const local = useLocalParticipant();
  const remote = useRemoteParticipants({
    updateOnlyOn: [
      RoomEvent.ActiveSpeakersChanged,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
      RoomEvent.TrackPublished,
      RoomEvent.TrackUnpublished,
      RoomEvent.ParticipantNameChanged,
    ],
  });
  const [search, setSearch] = useState('');
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [rosterError, setRosterError] = useState(false);
  useEffect(() => {
    setInvitations([]);
    if (!active || !company || !callId || !conversationId) return;
    const abort = new AbortController();
    let reading = false;
    const visible = () => document.visibilityState !== 'hidden';
    const read = async () => {
      if (reading || abort.signal.aborted || !visible()) return;
      reading = true;
      try {
        const result = await communicationRequest<{
          call?: { id: string; conversationId: string };
          participants?: { userId: string; state: string }[];
        }>(company, `/calls/${encodeURIComponent(callId)}`, { signal: abort.signal });
        if (!abort.signal.aborted && visible()) {
          // Only server-observed ringing/invited people are pending. LiveKit's opaque
          // grant identities must never be interpreted as ordinary user IDs.
          const rows =
            result.call?.id === callId &&
            result.call.conversationId === conversationId &&
            Array.isArray(result.participants)
              ? result.participants.filter(
                  (row): row is Invitation =>
                    row.userId !== userId && (row.state === 'ringing' || row.state === 'invited'),
                )
              : [];
          setInvitations(rows);
          setRosterError(false);
        }
      } catch {
        if (!abort.signal.aborted) {
          setInvitations([]);
          setRosterError(true);
        }
      } finally {
        reading = false;
      }
    };
    const visibility = () => {
      if (document.visibilityState === 'hidden') setInvitations([]);
      else void read();
    };
    document.addEventListener('visibilitychange', visibility);
    void read();
    const timer = window.setInterval(() => void read(), 4000);
    return () => {
      abort.abort();
      document.removeEventListener('visibilitychange', visibility);
      window.clearInterval(timer);
    };
  }, [company, callId, conversationId, userId, active]);

  const people = [local.localParticipant, ...remote].filter((person) => !!person?.identity);
  const matches = (name: string) =>
    name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
  const visiblePeople = people.filter((person) => matches(person.name || 'Participant'));
  const visibleInvited = invitations.filter((person) =>
    matches(names[person.userId] || 'Invited participant'),
  );
  return (
    <div className="connect-call-people">
      <label className="connect-panel-search">
        <Search size={16} aria-hidden="true" />
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          aria-label="Search people in this call"
          placeholder="Search people..."
        />
      </label>
      <h3>
        In this call <span>{people.length}</span>
      </h3>
      <ul aria-label="Joined participants">
        {visiblePeople.map((person) => {
          const mine = person.identity === local.localParticipant?.identity;
          const name = person.name || (mine ? 'You' : 'Participant');
          const microphone = mine
            ? (local.isMicrophoneEnabled ?? person.isMicrophoneEnabled)
            : person.isMicrophoneEnabled;
          const talking = microphone && person.isSpeaking;
          return (
            <li key={person.identity} data-speaking={talking || undefined}>
              <span className="connect-panel-person-avatar" aria-hidden="true">
                {initials(name)}
              </span>
              <div>
                <strong>
                  {name}
                  {mine && name !== 'You' && ' (You)'}
                </strong>
                <small>{talking ? 'Speaking' : microphone ? 'Listening' : 'Muted'}</small>
              </div>
              {microphone ? (
                <Mic size={17} aria-hidden="true" />
              ) : (
                <MicOff size={17} aria-hidden="true" />
              )}
            </li>
          );
        })}
      </ul>
      {!visiblePeople.length && (
        <p className="connect-panel-hint">
          {search ? 'No matching joined participants.' : 'Waiting for participants.'}
        </p>
      )}
      {!!invitations.length && (
        <>
          <h3>
            Invited <span>{invitations.length}</span>
          </h3>
          <ul aria-label="Invited participants">
            {visibleInvited.map(({ userId: invitee, state }) => {
              const name = names[invitee] || 'Invited participant';
              return (
                <li key={invitee}>
                  <span className="connect-panel-person-avatar" aria-hidden="true">
                    {initials(name)}
                  </span>
                  <div>
                    <strong>{name}</strong>
                    <small>{state === 'ringing' ? 'Ringing' : 'Invited'}</small>
                  </div>
                </li>
              );
            })}
          </ul>
          {!visibleInvited.length && <p className="connect-panel-hint">No matching invitees.</p>}
        </>
      )}
      {rosterError && (
        <p className="connect-panel-hint" role="status">
          Invitation status temporarily unavailable.
        </p>
      )}
    </div>
  );
}

function CallNotes({ name }: { name: string }) {
  const [notes, setNotes] = useState('');
  const download = () => {
    const link = document.createElement('a');
    const url = URL.createObjectURL(
      new Blob([`${name}\n\n${notes}\n`], { type: 'text/plain;charset=utf-8' }),
    );
    link.href = url;
    link.download = 'call-notes.txt';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="connect-call-notes">
      <p className="connect-panel-hint">
        Private notes stay on this device for the open call and are cleared when you leave. Download
        a copy to keep them.
      </p>
      <label>
        Your call notes
        <textarea
          rows={10}
          placeholder="Decisions, actions and next steps..."
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </label>
      <button
        type="button"
        className="connect-panel-secondary"
        disabled={!notes.trim()}
        onClick={download}
      >
        <Download size={16} aria-hidden="true" /> Download notes
      </button>
    </div>
  );
}

const tabs = [
  { key: 'chat', label: 'Chat', icon: MessageSquare },
  { key: 'people', label: 'People', icon: Users },
  { key: 'notes', label: 'Notes', icon: NotebookPen },
] as const;

/** Mount once inside the call's LiveKit context; closing tools hides the panel. */
export function ConnectCallPanel(props: ConnectCallPanelProps) {
  return (
    <Panel
      key={JSON.stringify([props.company, props.userId, props.conversationId, props.callId])}
      {...props}
    />
  );
}

function Panel({
  id,
  company,
  conversationId,
  userId,
  callId,
  name,
  tab,
  onTab,
  onClose,
}: ConnectCallPanelProps) {
  const tabId = useId();
  const [openedConversation, setOpenedConversation] = useState(false);
  const usesConversation = tab === 'chat' || tab === 'people';
  useEffect(() => {
    if (usesConversation) setOpenedConversation(true);
  }, [usesConversation]);
  const chat = useCommunication(
    company,
    userId,
    (openedConversation || usesConversation) && !!company && !!userId && !!conversationId,
    conversationId,
  );
  const names = Object.fromEntries(
    chat.members
      .filter((member) => !!member.displayName)
      .map((member) => [member.userId, member.displayName!]),
  );

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!by && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? tabs.length - 1
          : (index + by + tabs.length) % tabs.length;
    onTab(tabs[next].key);
    document.getElementById(`${tabId}-${tabs[next].key}`)?.focus();
  }
  return (
    <aside
      id={id}
      className="connect-call-panel"
      aria-label="Conversation"
      hidden={!tab}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          event.preventDefault();
          onClose();
        }
      }}
    >
      <header>
        <h2>Conversation</h2>
        <button
          type="button"
          className="connect-panel-close"
          aria-label="Close conversation panel"
          onClick={onClose}
        >
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      <div className="connect-panel-tabs" role="tablist" aria-label="Conversation tools">
        {tabs.map(({ key, label, icon: Icon }, index) => (
          <button
            key={key}
            id={`${tabId}-${key}`}
            type="button"
            role="tab"
            aria-selected={tab === key}
            aria-controls={`${tabId}-${key}-panel`}
            tabIndex={tab === key ? 0 : -1}
            onClick={() => onTab(key)}
            onKeyDown={(event) => navigate(event, index)}
          >
            <Icon size={16} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>
      <div
        className="connect-panel-content"
        id={`${tabId}-chat-panel`}
        role="tabpanel"
        aria-labelledby={`${tabId}-chat`}
        hidden={tab !== 'chat'}
      >
        <CallChat
          key={chat.privacyEpoch}
          chat={chat}
          userId={userId}
          active={tab === 'chat'}
          names={names}
        />
      </div>
      <div
        className="connect-panel-content"
        id={`${tabId}-people-panel`}
        role="tabpanel"
        aria-labelledby={`${tabId}-people`}
        hidden={tab !== 'people'}
      >
        <CallPeople
          company={company}
          callId={callId}
          conversationId={conversationId}
          userId={userId}
          active={tab === 'people'}
          names={names}
        />
      </div>
      <div
        className="connect-panel-content"
        id={`${tabId}-notes-panel`}
        role="tabpanel"
        aria-labelledby={`${tabId}-notes`}
        hidden={tab !== 'notes'}
      >
        <CallNotes name={name} />
      </div>
    </aside>
  );
}
