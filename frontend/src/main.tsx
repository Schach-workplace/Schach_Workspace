import './calendarReturn'; // First: strips a returned OAuth code from the URL.
import React from 'react';
import ReactDOM from 'react-dom/client';
import Root from './Root';
import './styles.css';
import { registerServiceWorker } from './registerServiceWorker';
import { destinationHash, parseWorkspaceLocation } from './navigation/destinations';

// A member can open a Next bookmark while the gateway is serving Vite.
if (window.location.pathname.startsWith('/w/')) {
  const destination = parseWorkspaceLocation(window.location);
  if (destination?.kind === 'member') {
    window.history.replaceState(null, '', '/' + destinationHash(destination));
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);

registerServiceWorker(import.meta.env);
