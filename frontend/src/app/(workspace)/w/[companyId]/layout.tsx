import type { ReactNode } from 'react';
import LegacyEntry from '../../../legacy-entry';

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <LegacyEntry />
      {children}
    </>
  );
}
