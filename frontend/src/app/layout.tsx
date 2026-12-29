import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import '../styles.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Workspace',
  description: 'Workspace \u2014 clear ownership, connected teams, visible progress across your companies.',
  manifest: '/manifest.json',
  icons: { icon: '/favicon.svg', apple: '/icons/apple-touch-icon.png' },
  appleWebApp: { capable: true, title: 'Workspace', statusBarStyle: 'default' },
  other: { 'mobile-web-app-capable': 'yes' },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#ffffff' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" data-workspace-router="path"><body><div id="root">{children}</div></body></html>;
}
