// T037: a meeting link (`#/meet…`) opens the guest page, which loads nothing
// of the workspace (no member store, session check or data); every other
// address opens the workspace as before.
import { useEffect, useState } from 'react';
import App from './App';
import GuestMeetingPage from './communication/GuestMeeting';
import { WorkspaceProvider } from './store';
import { isGuestMeetingHash } from '../../shared/communication/meetingGuests';

export default function Root() {
  const [guest, setGuest] = useState(() => isGuestMeetingHash(window.location.hash));
  useEffect(() => {
    const onHash = () => setGuest(isGuestMeetingHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  if (guest) return <GuestMeetingPage />;
  return (
    <WorkspaceProvider>
      <App />
    </WorkspaceProvider>
  );
}
