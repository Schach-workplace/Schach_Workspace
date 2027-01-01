// Reports about messages, people and AI answers, for the founder and the administrators. The same list is in the app.
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { request } from '../data/api';
import { useConfirmation } from './ConfirmationDialog';

export interface ContentReport {
  id: string;
  kind: 'message' | 'person' | 'ai_answer';
  reason: string;
  details: string;
  excerpt: string;
  version: number;
  reporterName: string;
  targetName: string;
  messageRemoved: boolean;
  createdAt: string;
}
type Page = { reports: ContentReport[]; next: string };

const REASONS: Record<string, string> = {
  harassment: 'Insult or harassment',
  hate: 'Hate against a person or group',
  sexual: 'Sexual content',
  violence: 'Violence or threat',
  spam: 'Spam or fraud',
  false: 'Wrong or misleading',
  private: 'Private data of somebody',
  other: 'Something else',
};
function reportTitle({ kind, targetName }: ContentReport) {
  if (kind === 'ai_answer') return 'AI answer';
  if (kind === 'person') return targetName || 'A person';
  return targetName ? `Message of ${targetName}` : 'Message';
}

export default function ReportedContent({ company }: { company: string }) {
  const base = `/companies/${encodeURIComponent(company)}/reports`;
  const confirm = useConfirmation();
  const [page, setPage] = useState<Page | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(
    (signal?: AbortSignal) =>
      request<Page>(`${base}?state=open`, { signal }).then(
        (next) => {
          if (!signal?.aborted) setPage(next);
        },
        (e) => {
          if (!signal?.aborted) setError(e instanceof Error ? e.message : 'The reports did not load.');
        },
      ),
    [base],
  );
  useEffect(() => {
    const abort = new AbortController();
    void load(abort.signal);
    return () => abort.abort();
  }, [load]);

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'It was not saved. Try again.');
    } finally {
      setBusy(false);
    }
  }
  const decide = (report: ContentReport, action: 'remove_message' | 'handled' | 'dismiss') =>
    act(async () => {
      if (
        action === 'remove_message' &&
        !(await confirm({
          title: 'Remove this message?',
          description: 'Everybody in the chat sees “Message removed” in its place. You cannot undo this.',
          confirmLabel: 'Remove',
        }))
      )
        return;
      await request(`${base}/${encodeURIComponent(report.id)}/decide`, {
        method: 'POST',
        body: { expectedVersion: report.version, action },
      });
      await load();
    });
  const more = () =>
    act(async () => {
      if (!page?.next) return;
      const next = await request<Page>(`${base}?state=open&after=${encodeURIComponent(page.next)}`);
      setPage({ reports: [...page.reports, ...next.reports], next: next.next });
    });

  return (
    <Card as="section" className="panel settings-section" aria-label="Reported content">
      <div className="section-header">
        <div>
          <h2>Reported content</h2>
          <p>Messages, people and AI answers that somebody reported. The reported person is not told.</p>
        </div>
      </div>
      {error && <p role="alert" className="reported-note">{error}</p>}
      {page && !page.reports.length && <p className="reported-note">Nothing to check.</p>}
      {page?.reports.map((report) => (
        <article key={report.id} aria-label={reportTitle(report)} className="reported-item">
          <h3>{reportTitle(report)}</h3>
          <p>
            {REASONS[report.reason] ?? REASONS.other} · reported by {report.reporterName} ·{' '}
            {new Date(report.createdAt).toLocaleString()}
          </p>
          {report.excerpt && <blockquote>{report.excerpt}</blockquote>}
          {report.details && <p>{report.details}</p>}
          <div className="form-actions">
            {report.kind === 'message' && !report.messageRemoved && (
              <Button variant="destructive" size="workspace" className="button button-danger" disabled={busy} onClick={() => void decide(report, 'remove_message')}>
                Remove the message
              </Button>
            )}
            <Button variant="secondary" size="workspace" className="button button-secondary" disabled={busy} onClick={() => void decide(report, 'handled')}>
              Close, it is solved
            </Button>
            <Button variant="secondary" size="workspace" className="button button-secondary" disabled={busy} onClick={() => void decide(report, 'dismiss')}>
              Close, nothing is wrong
            </Button>
          </div>
        </article>
      ))}
      {page?.next && (
        <Button variant="secondary" size="workspace" className="button button-secondary" disabled={busy} onClick={() => void more()}>
          Show more
        </Button>
      )}
    </Card>
  );
}
