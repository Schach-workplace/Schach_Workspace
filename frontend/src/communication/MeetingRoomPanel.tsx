import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useLocalParticipant, useRemoteParticipants } from '@livekit/components-react';
import { Download, Hand, MessageSquare, NotebookPen, Users, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConnectModal } from './ConnectModal';
import { request } from '../data/api';
import { meetingPaths, parseMeeting, type Meeting } from '../../../shared/communication/meetings';
import { MemberMeetingLivePanel } from './MemberMeetingLivePanel';
import { MeetingModerationPanel } from './MeetingModerationPanel';
import { MeetingGuestsPanel } from './MeetingGuestsPanel';

const InviteDialog = lazy(() =>
  import('./MeetingScheduler').then((module) => ({ default: module.InviteDialog })),
);

export type MeetingRoomTab = 'chat' | 'people' | 'activity' | 'notes' | 'breakouts';

/** The organizer permission is read from the existing meeting detail API. */
export function useMeetingInvitation(company?: string, meetingId?: string) {
  const [detail, setDetail] = useState<{ company: string; meeting: Meeting } | null>(null);
  useEffect(() => {
    if (!company || !meetingId) return;
    let active = true;
    let reading = false;
    const read = async () => {
      if (!active || reading) return;
      reading = true;
      try {
        const meeting = parseMeeting(await request<unknown>(meetingPaths.one(company, meetingId)));
        if (active) setDetail(meeting ? { company, meeting } : null);
      } catch {
        if (active) setDetail(null);
      } finally {
        reading = false;
      }
    };
    void read();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void read();
    }, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [company, meetingId]);
  return detail &&
    detail.company === company &&
    detail.meeting.id === meetingId &&
    detail.meeting.state === 'scheduled' &&
    detail.meeting.canManage
    ? detail.meeting
    : null;
}

export function MeetingRoomInvite({
  company,
  meeting,
  occurrenceId,
  onClose,
}: {
  company: string;
  meeting: Meeting;
  occurrenceId: string;
  onClose: () => void;
}) {
  return (
    <Suspense
      fallback={
        <ConnectModal layer={120} title="Invite people" description={meeting.title} onClose={onClose}>
          <p role="status">Loading invitation tools…</p>
        </ConnectModal>
      }
    >
      <InviteDialog
        company={company}
        meetingId={meeting.id}
        occurrenceId={occurrenceId}
        conversationId={meeting.conversationId}
        names={() => ''}
        onSaved={onClose}
        onClose={onClose}
        layer={120}
      />
    </Suspense>
  );
}

function People({
  company,
  meetingId,
  occurrenceId,
  userId,
  canInvite,
  onInvite,
}: {
  company: string;
  meetingId: string;
  occurrenceId: string;
  userId: string;
  canInvite: boolean;
  onInvite: () => void;
}) {
  const { localParticipant } = useLocalParticipant();
  const remote = useRemoteParticipants();
  const [search, setSearch] = useState('');
  const [moderationOpen, setModerationOpen] = useState(false);
  const [guestsOpen, setGuestsOpen] = useState(false);
  const people = [localParticipant, ...remote].filter((person) => !!person?.identity);
  const visible = people.filter((person) =>
    (person.name || 'Participant').toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  );
  return (
    <div className="meeting-room-people">
      <label className="meeting-panel-search">
        <span className="sr-only">Search people in this room</span>
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search people…"
        />
      </label>
      {canInvite && (
        <Button className="meeting-invite-action" onClick={onInvite}>
          Invite people
        </Button>
      )}
      <ul aria-label="People in this room">
        {visible.map((person) => (
          <li key={person.identity}>
            <span className="meeting-person-avatar" aria-hidden="true">
              {(person.name || 'P')
                .trim()
                .split(/\s+/)
                .slice(0, 2)
                .map((part) => part.charAt(0).toUpperCase())
                .join('')}
            </span>
            <span>
              {person.name || 'Participant'}
              {person.identity === localParticipant.identity && <small> (You)</small>}
            </span>
          </li>
        ))}
      </ul>
      {visible.length === 0 && (
        <p>{search.trim() ? 'No matching participants.' : 'Waiting for participants.'}</p>
      )}
      <details onToggle={(event) => setModerationOpen(event.currentTarget.open)}>
        <summary>People &amp; controls</summary>
        {moderationOpen && (
          <MeetingModerationPanel
            company={company}
            meetingId={meetingId}
            occurrenceId={occurrenceId}
            userId={userId}
            roomIdentities={people.map((person) => person.identity)}
          />
        )}
      </details>
      {canInvite && (
        <details onToggle={(event) => setGuestsOpen(event.currentTarget.open)}>
          <summary>Guest links</summary>
          {guestsOpen && (
            <MeetingGuestsPanel
              company={company}
              meetingId={meetingId}
              occurrenceId={occurrenceId}
              canManage
            />
          )}
        </details>
      )}
    </div>
  );
}

function MeetingNotes({ name, draft }: { name: string; draft?: { value: string; onChange: (value: string) => void } }) {
  const [localNotes, setLocalNotes] = useState('');
  const notes = draft?.value ?? localNotes;
  const setNotes = draft?.onChange ?? setLocalNotes;
  function download() {
    const link = document.createElement('a');
    const url = URL.createObjectURL(
      new Blob([`${name}\n\n${notes}\n`], { type: 'text/plain;charset=utf-8' }),
    );
    link.href = url;
    link.download = 'meeting-notes.txt';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <div className="meeting-room-notes">
      <p>Private notes stay in this meeting and are cleared when you leave. Download a copy to keep them.</p>
      <label>
        Your meeting notes
        <textarea
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          rows={10}
          placeholder="Decisions, actions and next steps…"
        />
      </label>
      <Button variant="outline" disabled={!notes.trim()} onClick={download}>
        <Download size={16} aria-hidden="true" /> Download notes
      </Button>
    </div>
  );
}

const tabs = [
  { key: 'chat', label: 'Chat', icon: MessageSquare },
  { key: 'people', label: 'People', icon: Users },
  { key: 'activity', label: 'Activity', icon: Hand },
  { key: 'notes', label: 'Notes', icon: NotebookPen },
  { key: 'breakouts', label: 'Rooms', icon: Users },
] as const;

export function MeetingRoomPanel({
  id,
  company,
  meetingId,
  occurrenceId,
  userId,
  name,
  tab,
  onTab,
  onClose,
  canInvite,
  onInvite,
  breakoutTools,
  meetingNotes,
}: {
  id: string;
  company: string;
  meetingId: string;
  occurrenceId: string;
  userId: string;
  name: string;
  tab: MeetingRoomTab | null;
  onTab: (tab: MeetingRoomTab) => void;
  onClose: () => void;
  canInvite: boolean;
  onInvite: () => void;
  breakoutTools?: ReactNode;
  meetingNotes?: { value: string; onChange: (value: string) => void };
}) {
  const tabId = useId();
  const [hasLive, setHasLive] = useState(false);
  const [liveSection, setLiveSection] = useState<'chat' | 'activity'>('chat');
  const liveActive = tab === 'chat' || tab === 'activity';
  useEffect(() => {
    if (tab === 'chat' || tab === 'activity') {
      setHasLive(true);
      setLiveSection(tab);
    }
  }, [tab]);
  const available = tabs.filter((item) => item.key !== 'breakouts' || !!breakoutTools);
  const activeTab = available.some((item) => item.key === tab) ? tab : tab ? 'people' : null;
  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!by && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? available.length - 1
          : (index + by + available.length) % available.length;
    const key = available[next].key;
    onTab(key);
    document.getElementById(`${tabId}-${key}`)?.focus();
  }
  return (
    <aside
      id={id}
      className="meeting-room-panel"
      aria-label="Meeting tools"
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
        <h2>Meeting tools</h2>
        <button
          type="button"
          aria-label="Close meeting tools"
          className="meeting-panel-close"
          onClick={onClose}
        >
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      <div role="tablist" aria-label="Meeting tools" className="meeting-room-tabs">
        {available.map(({ key, label, icon: Icon }, index) => (
          <button
            key={key}
            type="button"
            id={`${tabId}-${key}`}
            role="tab"
            aria-selected={activeTab === key}
            aria-controls={`${tabId}-panel`}
            tabIndex={activeTab === key ? 0 : -1}
            onClick={() => onTab(key)}
            onKeyDown={(event) => navigate(event, index)}
          >
            <Icon size={16} aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
      <div
        id={`${tabId}-panel`}
        role="tabpanel"
        aria-labelledby={activeTab ? `${tabId}-${activeTab}` : undefined}
        className="meeting-room-tab-content"
      >
        {(hasLive || liveActive) && (
          <div hidden={!liveActive} className="meeting-room-live">
            <MemberMeetingLivePanel
              company={company}
              meetingId={meetingId}
              occurrenceId={occurrenceId}
              userId={userId}
              section={liveActive ? tab : liveSection}
            />
          </div>
        )}
        <div hidden={activeTab !== 'people'}>
          <People
            company={company}
            meetingId={meetingId}
            occurrenceId={occurrenceId}
            userId={userId}
            canInvite={canInvite}
            onInvite={onInvite}
          />
        </div>
        <div hidden={activeTab !== 'notes'} className="meeting-room-notes-content">
          <MeetingNotes name={name} draft={meetingNotes} />
        </div>
        <div hidden={activeTab !== 'breakouts'} className="meeting-room-breakout-content">
          {breakoutTools}
        </div>
      </div>
    </aside>
  );
}
