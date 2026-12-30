// T037: a meeting link (`#/meet…`) opens the meeting guest page, and T052: an
// external channel link (`#/external…`) opens the external guest page. Both
// load nothing of the workspace (no member store, session check or data);
// every other address opens the workspace as before. Each guest page (and
// what it renders) is loaded only when its link is opened.
import { Suspense, lazy, useEffect, useState } from 'react';
import App from './App';
import { WorkspaceProvider } from './store';
import { guestInviteFromHash } from '../../shared/communication/meetingGuests';
import { externalInviteFromHash } from '../../shared/communication/externalChannels';
import { calendarReturnCompany } from './calendarReturn';
import { readWorkspaceDestination, useWorkspaceLocation } from './navigation/location';

const GuestMeetingPage = lazy(() => import('./communication/GuestMeeting'));
const ExternalChannelPage = lazy(() => import('./communication/ExternalChannelPage'));

export default function Root() {
  useWorkspaceLocation();
  const destination = readWorkspaceDestination();
  const requestedCompanyId =
    destination?.kind === 'member'
      ? (destination.companyId ??
        (destination.view === 'settings' ? calendarReturnCompany() : undefined))
      : undefined;
  const [guestLinkVersion, setGuestLinkVersion] = useState(0);
  useEffect(() => {
    const openGuestLink = () => {
      const next = readWorkspaceDestination();
      const fragment = next?.fragment ?? '';
      if (
        (next?.kind === 'meet' && guestInviteFromHash(fragment)) ||
        (next?.kind === 'external' && externalInviteFromHash(fragment))
      ) {
        setGuestLinkVersion((version) => version + 1);
      }
    };
    window.addEventListener('hashchange', openGuestLink);
    return () => window.removeEventListener('hashchange', openGuestLink);
  }, []);
  if (destination?.kind === 'meet')
    return (
      <Suspense fallback={<main className="guest-meeting" aria-busy="true" />}>
        <GuestMeetingPage key={guestLinkVersion} />
      </Suspense>
    );
  if (destination?.kind === 'external')
    return (
      <Suspense fallback={<main className="external-channel" aria-busy="true" />}>
        <ExternalChannelPage key={guestLinkVersion} />
      </Suspense>
    );
  return (
    <WorkspaceProvider requestedCompanyId={requestedCompanyId}>
      <App />
    </WorkspaceProvider>
  );
}
