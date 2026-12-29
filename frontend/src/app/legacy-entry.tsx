'use client';

import dynamic from 'next/dynamic';

export default dynamic(() => import('./workspace-client'), { ssr: false });
