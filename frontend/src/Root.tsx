// T037: a meeting link (`#/meet…`) opens the meeting guest page, and T052: an
// external channel link (`#/external…`) opens the external guest page. Both
// load nothing of the workspace (no member store, session check or data);
// every other address opens the workspace as before. Each guest page (and
// what it renders) is loaded only when its link is opened.
import { Suspense, lazy, useEffect, useState } from 'react';
import App from './App';
import { WorkspaceProvider } from './store';
import { guestInviteFromHash, isGuestMeetingHash } from '../../shared/communication/meetingGuests';
import { isExternalChannelHash } from '../../shared/communication/externalChannels';

const GuestMeetingPage = lazy(() => import('./communication/GuestMeeting'));
const ExternalChannelPage = lazy(() => import('./communication/ExternalChannelPage'));

type Surface = 'meeting' | 'external' | 'workspace';

function surfaceOf(hash: string): Surface {
  if (isGuestMeetingHash(hash)) return 'meeting';
  if (isExternalChannelHash(hash)) return 'external';
  return 'workspace';
}

export default function Root() {
  const [surface, setSurface] = useState(() => surfaceOf(window.location.hash));
  const [meetingLinkVersion, setMeetingLinkVersion] = useState(0);
  useEffect(() => {
    const onHash = () => {
      const hash = window.location.hash;
      const next = surfaceOf(hash);
      setSurface(next);
      if (next === 'meeting' && guestInviteFromHash(hash)) setMeetingLinkVersion((version) => version + 1);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  if (surface === 'meeting')
    return (
      <Suspense fallback={<main className="guest-meeting" aria-busy="true" />}>
        <GuestMeetingPage key={meetingLinkVersion} />
      </Suspense>
    );
  if (surface === 'external')
    return (
      <Suspense fallback={<main className="external-channel" aria-busy="true" />}>
        <ExternalChannelPage />
      </Suspense>
    );
  return (
    <WorkspaceProvider>
      <App />
    </WorkspaceProvider>
  );
}
