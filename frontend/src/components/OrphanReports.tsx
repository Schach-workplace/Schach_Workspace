import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useState } from 'react';
import { useConfirmation } from './ConfirmationDialog';
import { useWorkspace } from '../store';
import { useExecutionRead, useExecutionMutation } from '../data/execution';
import type { OrphanDefinition } from '../../../shared/reports/types';
export default function OrphanReports() {
  const w = useWorkspace();
  const leader = ['founder', 'ceo', 'admin'].includes(w.data?.me.role ?? '');
  const q = useExecutionRead<{ orphans: OrphanDefinition[] }>(
    '/reports/definitions/orphans',
    leader,
  );
  if (!leader) return null;
  return (
    <Card as="section" className="panel">
      <div className="section-header">
        <div>
          <h3>Orphaned schedules</h3>
          <p>
            Inactive owners retain their definitions. Pause or delete stops their exports and Inbox
            links.
          </p>
        </div>
      </div>
      {q.loading && (
        <p role="status" className="saved-empty">
          Checking orphaned definitions…
        </p>
      )}
      {q.error && (
        <div role="alert" className="inline-error">
          {q.error.message}
        </div>
      )}
      {q.ready && !q.data?.orphans.length && (
        <p className="saved-empty">No orphaned definitions.</p>
      )}
      {q.ready &&
        q.data?.orphans.map((d) => (
          <OrphanRow key={d.id} definition={d} changed={() => void q.retry()} />
        ))}
    </Card>
  );
}
function OrphanRow({
  definition: d,
  changed,
}: {
  definition: OrphanDefinition;
  changed: () => void;
}) {
  const action = useExecutionMutation('$report-orphan:' + d.id, ['/reports/definitions/orphans']);
  const confirm = useConfirmation();
  const [error, setError] = useState('');
  async function apply(state: 'paused' | 'deleted') {
    if (
      !(await confirm({
        title: state === 'deleted' ? 'Delete orphaned definition?' : 'Pause orphaned definition?',
        description:
          'Exports and Inbox links for this definition will stop. Ownership and report contents remain private.',
        confirmLabel: state === 'deleted' ? 'Delete definition' : 'Pause definition',
      }))
    )
      return;
    try {
      await action.execute(
        `/reports/definitions/${encodeURIComponent(d.id)}/orphan-state`,
        action.attempt?.payload ?? { expectedVersion: d.version, state },
        'PATCH',
        changed,
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="orphan-row">
      <p>
        Definition {d.id} · version {d.version} ·{' '}
        <Badge className="pill pill-slate">{d.state}</Badge>
      </p>
      {error && (
        <div role="alert" className="inline-error">
          {error}
        </div>
      )}
      <div>
        {action.attempt ? (
          <Button
            variant="secondary"
            size="workspace"
            className="button button-secondary"
            disabled={action.busy}
            onClick={() => void apply(action.attempt!.payload.state as 'paused' | 'deleted')}
          >
            Retry original orphan action
          </Button>
        ) : (
          <>
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              disabled={action.busy}
              onClick={() => void apply('paused')}
            >
              Pause orphan
            </Button>
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              disabled={action.busy}
              onClick={() => void apply('deleted')}
            >
              Delete orphan
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
