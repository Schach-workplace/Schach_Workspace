import { Suspense } from 'react';
import { OverviewSnapshot } from '@/components/OverviewSnapshot';
import { readOverviewSnapshot } from '@/server/overview-snapshot';

async function Summary({ companyId }: { companyId: string }) {
  try {
    const snapshot = await readOverviewSnapshot(companyId);
    return snapshot ? <OverviewSnapshot {...snapshot} /> : null;
  } catch {
    // The live Workspace client can still load independently of this optional snapshot.
    return null;
  }
}

export default async function OverviewPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  return <Suspense fallback={null}><Summary companyId={companyId} /></Suspense>;
}
