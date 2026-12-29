import 'server-only';

import { makeOverview, supportedRole, type OverviewRead, type Signal } from '../../../shared/planning/overview';
import { readPilotWorkspace } from './workspace-api';

export type OverviewMetric = Pick<Signal, 'label' | 'value' | 'hint' | 'warn'> & { id: string };

export type OverviewSnapshotData = {
  cards: OverviewMetric[];
  more: OverviewMetric[];
  generatedAt: string;
};

type OverviewInputs = {
  workspace: Parameters<typeof makeOverview>[0];
  extra: OverviewRead;
  generatedAt: string;
};

export async function readOverviewSnapshot(companyId: string): Promise<OverviewSnapshotData | null> {
  const result = await readPilotWorkspace<OverviewInputs>(companyId, 'planning/overview-summary');
  if (result.status !== 'ok') return null;
  const { workspace, extra, generatedAt } = result.data;
  if (!supportedRole(workspace.me.role) || workspace.me.role === 'member') return null;
  const now = new Date(generatedAt);
  if (!Number.isFinite(now.getTime())) return null;
  const { cards, more } = makeOverview(workspace, extra, now);
  const extract = ({ label, value, hint, warn }: Signal): OverviewMetric => ({
    id: label.toLowerCase().replace(/[^a-z0-9]+/g, '-'), label, value, hint, warn,
  });
  return { cards: cards.map(extract), more: more.map(extract), generatedAt };
}
