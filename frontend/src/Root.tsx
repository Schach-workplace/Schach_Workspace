// T037: a meeting link (`#/meet…`) opens the guest page, which loads nothing
// of the workspace (no member store, session check or data); every other
// address opens the workspace as before. The guest page (and the call
// library it renders) is loaded only when a meeting link is opened.
import { Suspense, lazy, useEffect, useState } from 'react';
import App from './App';
import { WorkspaceProvider } from './store';
import { isGuestMeetingHash } from '../../shared/communication/meetingGuests';

const GuestMeetingPage = lazy(() => import('./communication/GuestMeeting'));

export default function Root() {
  const [guest, setGuest] = useState(() => isGuestMeetingHash(window.location.hash));
  useEffect(() => {
    const onHash = () => setGuest(isGuestMeetingHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  if (guest)
    return (
      <Suspense fallback={<main className="guest-meeting" aria-busy="true" />}>
        <GuestMeetingPage />
      </Suspense>
    );
  return (
    <WorkspaceProvider>
      <App />
    </WorkspaceProvider>
  );
}
