import './calendarReturn'; // First: strips a returned OAuth code from the URL.
import React from 'react';
import ReactDOM from 'react-dom/client';
import Root from './Root';
import './styles.css';
import { registerServiceWorker } from './registerServiceWorker';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);

registerServiceWorker();
