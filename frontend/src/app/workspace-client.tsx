'use client';

import '../calendarReturn';
import { useEffect } from 'react';
import Root from '../Root';
import { registerServiceWorker } from '../registerServiceWorker';

export default function WorkspaceClient() {
  useEffect(() => {
    registerServiceWorker({ PROD: process.env.NODE_ENV === 'production', MODE: process.env.NODE_ENV });
  }, []);
  return <Root />;
}
