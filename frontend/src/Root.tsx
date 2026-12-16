// T052: an external channel link (`#/external…`) opens the guest page, which
// loads nothing of the workspace (no member store, session check or data);
// every other address opens the workspace as before. T037 adds the same root
// for meeting links (`#/meet…`): on merge keep one Root with both pages.
import { Suspense, lazy, useEffect, useState } from 'react';
import App from './App';
import { WorkspaceProvider } from './store';
import { isExternalChannelHash } from '../../shared/communication/externalChannels';

const ExternalChannelPage = lazy(() => import('./communication/ExternalChannelPage'));

export default function Root() {
  const [external, setExternal] = useState(() => isExternalChannelHash(window.location.hash));
  useEffect(() => {
    const onHash = () => setExternal(isExternalChannelHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  if (external)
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
