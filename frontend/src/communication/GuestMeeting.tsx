import { webEnv } from '@/webEnv';
// T037: the web guest page (the primary guest path). A meeting link
// (`/#/meet?invite=cmg_…`) opens this page instead of the workspace, and
// nothing of the workspace is loaded for a guest. GuestSession holds the
// logic, GuestAnswers the words; this file only chooses the page.
import { useCallback, useEffect, useRef, useState } from 'react';
import '@livekit/components-styles';
import '../styles/connect-dialogs.css';
import '../calls/devices/callDevices.css';
import './GuestMeeting.css';
import { GuestAnswer } from './GuestAnswer';
import { GuestIn } from './GuestIn';
import { GuestJoin } from './GuestJoin';
import { GuestMore } from './GuestMore';
import { useGuestLive, useGuestSession } from './GuestSession';
import { GuestWaiting } from './GuestWaiting';

const API_BASE = (webEnv.VITE_API_URL ?? '').replace(/\/$/, '');
const guestFetch: typeof fetch = (...args) => fetch(...args);

export default function GuestMeetingPage({
  fetchImpl = guestFetch,
  apiBase = API_BASE,
}: {
  fetchImpl?: typeof fetch;
  apiBase?: string;
}) {
  const guest = useGuestSession({ fetchImpl, apiBase });
  const { transport, handUp, toggleHand } = useGuestLive(guest.call);
  const { phase, session, answer, connection } = guest;
  const [moreOpen, setMoreOpen] = useState(false);
  const [devicesSlot, setDevicesSlot] = useState<HTMLElement | null>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const page = useRef<HTMLElement>(null);

  const inCall = phase === 'call' && !!connection;
  const hasMore = (phase === 'lobby' || phase === 'call') && session?.guest.state === 'admitted';
  const toggleMore = useCallback(() => setMoreOpen((open) => !open), []);
  const closeMore = useCallback(() => {
    setMoreOpen(false);
    moreButton.current?.focus();
  }, []);

  // A page that changed by itself is read out from its heading. Somebody who
  // writes in the chat is not interrupted.
  const shown = phase === 'answer' ? `answer ${answer?.key}` : phase === 'lobby' ? `lobby ${session?.guest.state} ${guest.silent}` : phase;
  const before = useRef(shown);
  useEffect(() => {
    if (before.current === shown) return;
    const first = before.current === 'loading';
    before.current = shown;
    if (first || document.activeElement?.closest('.guest-more')) return;
    page.current?.querySelector<HTMLElement>('#guest-meeting-title')?.focus();
  }, [shown]);

  return (
    <main
      ref={page}
      className="guest-meeting"
      data-phase={phase}
      data-more-open={(moreOpen && hasMore) || undefined}
      aria-busy={phase === 'loading' || undefined}
      aria-labelledby={phase === 'loading' ? undefined : 'guest-meeting-title'}
    >
      {phase === 'loading' && <p role="status" className="guest-loading">Loading meeting…</p>}
      {phase === 'join' && <GuestJoin guest={guest} />}
      {phase === 'lobby' && <GuestWaiting guest={guest} moreOpen={moreOpen} moreButton={moreButton} onMore={toggleMore} />}
      {phase === 'answer' && answer && (
        <GuestAnswer key={answer.key} answer={answer} startAt={guest.preview?.meeting.startAt} error={guest.error} busy={guest.busy} />
      )}
      {inCall && (
        <GuestIn
          guest={guest}
          connection={connection}
          handUp={handUp}
          toggleHand={toggleHand}
          devicesSlot={devicesSlot}
          moreOpen={moreOpen}
          moreButton={moreButton}
          onMore={toggleMore}
        />
      )}
      {hasMore && <GuestMore open={moreOpen} inCall={inCall} transport={transport} onClose={closeMore} devicesSlot={setDevicesSlot} />}
    </main>
  );
}
