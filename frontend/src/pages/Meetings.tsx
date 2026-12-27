// The page Meetings: Coming up and Past, as in the app (features/meetings/list/MeetingsScreen).
import { useEffect, useRef, useState } from 'react';
import { CalendarPlus, Phone, Search } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useWorkspace } from '../store';
import { personName, today } from '../components/UI';
import { request } from '../data/api';
import { MeetingJoinDialog } from '../communication/MeetingJoinDialog';
import { MeetingAgenda, ScheduleMeetingDialog, useMeetingCalendar, viewerTimeZone } from '../communication/MeetingScheduler';
import { useCompanyPeople } from '../communication/useCompanyPeople';
import { matchesSearch, windowOf, type MeetingSide } from '../../../shared/communication/meetingList';
import { dayLabel } from '../../../shared/dayNames';
import { loadMeetingCalendar, type MeetingCalendar, type MeetingKind, type MeetingOccurrence } from '../../../shared/communication/meetings';

export function MeetingsPage() {
  const { data: workspace, mode, companyId, session } = useWorkspace();
  const data = workspace!;
  const company = companyId ?? '';
  const userId = session?.user.id ?? '';
  const zone = viewerTimeZone(data.company.timezone);
  const day = today(zone);
  const [side, setSide] = useState<MeetingSide>('next');
  const [search, setSearch] = useState('');
  const [planning, setPlanning] = useState<MeetingKind | null>(null);
  const [started, setStarted] = useState<MeetingOccurrence | null>(null);
  const [again, setAgain] = useState(0);
  if (mode === 'demo' || !company)
    return <p className="meeting-empty">Meetings are not part of the demo.</p>;
  const mayPlan = data.me.role !== 'viewer';
  return (
    <div className="meetings-page">
      <div className="meetings-bar">
        <div className="meetings-side" role="group" aria-label="Which meetings">
          <Button type="button" variant="ghost" aria-pressed={side === 'next'} onClick={() => setSide('next')}>Coming up</Button>
          <Button type="button" variant="ghost" aria-pressed={side === 'past'} onClick={() => setSide('past')}>Past</Button>
        </div>
        <div className="connect-modal-search">
          <Search aria-hidden="true" size={16} />
          <Input type="search" aria-label="Find a meeting" placeholder="Find a meeting" value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
        {mayPlan && (
          <div className="meetings-new">
            <Button type="button" size="workspace" className="button button-secondary" onClick={() => setPlanning('instant')}><Phone aria-hidden="true" /> Start now</Button>
            <Button type="button" size="workspace" className="button button-primary" onClick={() => setPlanning('one_time')}><CalendarPlus aria-hidden="true" /> New meeting</Button>
          </div>
        )}
      </div>
      <MeetingList key={`${company}:${side}:${day}`} side={side} search={search} day={day} zone={zone} again={again} onSearchClear={() => setSearch('')} />
      {planning && (
        <ScheduleMeetingDialog
          company={company}
          userId={userId}
          people={data.people}
          zone={zone}
          date={day}
          kind={planning}
          onClose={() => setPlanning(null)}
          onScheduled={(meeting) => {
            setSide('next');
            setAgain((n) => n + 1);
            if (meeting.kind === 'instant' && meeting.occurrences[0]) setStarted({ ...meeting.occurrences[0], title: meeting.title });
          }}
        />
      )}
      {started && (
        <MeetingJoinDialog company={company} userId={userId} meetingId={started.meetingId} occurrenceId={started.id}
          conversationId={started.conversationId} roomKind={started.callKind} title={started.title ?? 'Meeting'}
          onClose={() => setStarted(null)} onJoined={() => setAgain((n) => n + 1)} />
      )}
    </div>
  );
}

function MeetingList({ side, search, day, zone, again, onSearchClear }: {
  side: MeetingSide; search: string; day: string; zone: string; again: number; onSearchClear: () => void;
}) {
  const { data: workspace, companyId, session } = useWorkspace();
  const data = workspace!;
  const company = companyId!;
  const userId = session?.user.id ?? '';
  const directory = useCompanyPeople(company);
  const { from, to } = windowOf(side, day);
  const { calendar, error, reload } = useMeetingCalendar(company, from, to, zone, true, userId);
  // Steps of 62 more days, only when the person asks for them
  const [more, setMore] = useState<MeetingCalendar[]>([]);
  const [moreState, setMoreState] = useState<'' | 'loading' | 'failed'>('');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const read = (step: number) => {
    const days = windowOf(side, day, step);
    return loadMeetingCalendar(company, days.from, days.to, zone, (path) => request<unknown>(path));
  };
  async function readMore(count: number) {
    setMoreState('loading');
    try {
      const next = await Promise.all(Array.from({ length: count }, (_, i) => read(i + 1)));
      if (!alive.current) return;
      setMore(next);
      setMoreState('');
    } catch {
      if (alive.current) setMoreState('failed');
    }
  }
  const refresh = () => {
    void reload();
    if (more.length) void readMore(more.length);
  };
  useEffect(() => {
    if (again) refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when something was planned
  }, [again]);

  const past = side === 'past';
  const last = windowOf(side, day, more.length);
  const names = (id: string) => directory.people.find((person) => person.id === id)?.name ?? personName(data, id);
  const all = [...(calendar?.occurrences ?? []), ...more.flatMap((one) => one.occurrences)];
  const found = all.filter((o) => matchesSearch(o, search, { zone, now: Date.now(), me: userId, personName: names, chatOf: () => undefined }));
  const days = past ? `${dayLabel(last.from)} to ${dayLabel(to)}` : `${dayLabel(from)} to ${dayLabel(last.to)}`;
  return (
    <Card as="section" className="panel meetings-panel" aria-label={past ? 'Past meetings' : 'Coming up'}>
      {error && (
        <Alert variant="destructive" className="meeting-load-message">
          <AlertDescription>{error}</AlertDescription>
          <Button type="button" size="workspace" className="button button-secondary" onClick={() => void reload()}>Try again</Button>
        </Alert>
      )}
      {!calendar && !error && <p className="meeting-empty" role="status">Loading your meetings…</p>}
      {calendar && (
        <MeetingAgenda
          company={company}
          zone={zone}
          occurrences={found}
          names={(id) => personName(data, id)}
          onChanged={refresh}
          userId={userId}
          people={data.people}
          side={side}
          empty={search.trim() ? (
            <>
              <h2>No meeting found</h2>
              <p>Nothing matches “{search.trim()}” from {days}.</p>
              <Button type="button" size="workspace" className="button button-secondary" onClick={onSearchClear}>Clear search</Button>
            </>
          ) : (
            <>
              <h2>{past ? 'No past meetings' : 'No meetings coming up'}</h2>
              <p>{past ? `Nothing took place from ${days}.` : 'New meetings and invitations appear here.'}</p>
            </>
          )}
        />
      )}
      {calendar && (
        <div className="meetings-more">
          {moreState === 'failed' && <p role="alert">More meetings could not be loaded.</p>}
          <Button type="button" size="workspace" className="button button-secondary" disabled={moreState === 'loading'} onClick={() => void readMore(more.length + 1)}>
            {moreState === 'loading' ? 'Loading…' : past ? 'Show earlier meetings' : 'Show later meetings'}
          </Button>
        </div>
      )}
    </Card>
  );
}
