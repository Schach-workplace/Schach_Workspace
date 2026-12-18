// T037: a meeting link (`#/meet…`) opens the meeting guest page, and T052: an
// external channel link (`#/external…`) opens the external guest page. Both
// load nothing of the workspace (no member store, session check or data);
// every other address opens the workspace as before. Each guest page (and
// what it renders) is loaded only when its link is opened.
import { Suspense, lazy, useEffect, useState } from 'react';
import App from './App';
import { WorkspaceProvider } from './store';
import { isGuestMeetingHash } from '../../shared/communication/meetingGuests';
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
  useEffect(() => {
    const onHash = () => setSurface(surfaceOf(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  if (surface === 'meeting')
    return (
      <Suspense fallback={<main className="guest-meeting" aria-busy="true" />}>
        <GuestMeetingPage />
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
