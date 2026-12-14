import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useWorkspace } from '../store';
import { executionRead, useExecutionRead } from '../data/execution';
import type { CalendarView } from '../data/planning';
import { dateLabel, downloadText, ErrorMessage, Modal } from './UI';
import { calendarExport } from '../../../shared/integrations/calendar';

const previewPageSize = 10;
const rangeDateOptions = { day: 'numeric', month: 'short', year: 'numeric' } as const;

export default function CalendarExportButton({
  path,
  from,
  to,
}: {
  path: string;
  from: string;
  to: string;
}) {
  const w = useWorkspace(),
    [open, setOpen] = useState(false);
  const scope = [w.companyId, w.session?.user.id, w.data?.readBasis, path].join(':');
  return (
    <>
      <Button
        variant="secondary"
        size="workspace"
        className="button button-secondary"
        disabled={w.mode === 'demo' || w.authorizing}
        onClick={() => setOpen(true)}
      >
        Export calendar
      </Button>
      {open && (
        <Export key={scope} path={path} from={from} to={to} onClose={() => setOpen(false)} />
      )}
    </>
  );
}
function Export({
  path,
  from,
  to,
  onClose,
}: {
  path: string;
  from: string;
  to: string;
  onClose: () => void;
}) {
  const w = useWorkspace(),
    q = useExecutionRead<CalendarView>(path);
  const [reviewed, setReviewed] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [previewPage, setPreviewPage] = useState(0);
  const owner = [w.companyId, w.session?.user.id, w.data?.readBasis, path].join(':'),
    current = useRef(owner),
    alive = useRef(true),
    pending = useRef(false),
    generation = useRef(0);
  current.current = owner;
  useEffect(() => {
    alive.current = true;
    const hidden = () => {
      if (document.visibilityState === 'hidden') {
        generation.current++;
        setReviewed('');
        setBusy(false);
      }
    };
    document.addEventListener('visibilitychange', hidden);
    return () => {
      alive.current = false;
      generation.current++;
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);
  useEffect(() => {
    generation.current++;
    setReviewed('');
  }, [w.authorizing, owner]);
  const authorizing = useRef(w.authorizing);
  authorizing.current = w.authorizing;
  const calendar = !w.authorizing && q.ready && q.data?.complete === true ? q.data : undefined;
  const total = calendar?.tasks.length ?? 0;
  const basis = calendar && total ? JSON.stringify([calendar.timezone, calendar.tasks]) : '';
  const lastPage = Math.max(0, Math.ceil(total / previewPageSize) - 1);
  const page = Math.min(previewPage, lastPage);
  const first = page * previewPageSize;
  const end = Math.min(first + previewPageSize, total);
  const timeFormat = calendar
    ? new Intl.DateTimeFormat('en-GB', { timeStyle: 'medium', timeZone: calendar.timezone })
    : undefined;
  useEffect(() => {
    setReviewed('');
  }, [basis]);
  async function download() {
    if (
      pending.current ||
      !basis ||
      reviewed !== basis ||
      !w.data ||
      document.visibilityState === 'hidden'
    )
      return;
    pending.current = true;
    setBusy(true);
    setError('');
    const captured = owner,
      epoch = generation.current;
    const valid = () =>
      alive.current &&
      !authorizing.current &&
      generation.current === epoch &&
      current.current === captured &&
      document.visibilityState !== 'hidden';
    try {
      const fresh = await executionRead<CalendarView>(
        'api',
        w.companyId ?? w.data.company.id,
        w.session?.user.id ?? w.data.me.id,
        path,
      );
      if (!valid()) return;
      if (!fresh.complete || JSON.stringify([fresh.timezone, fresh.tasks]) !== basis) {
        setReviewed('');
        void q.retry();
        throw Error('Calendar changed. Review the refreshed export before downloading.');
      }
      downloadText(
        `workspace-deadlines-${from}.ics`,
        calendarExport(w.companyId ?? w.data.company.id, fresh.tasks),
        'text/calendar;charset=utf-8',
      );
      onClose();
    } catch (e) {
      if (valid()) setError((e as Error).message);
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <Modal
      open
      title="Calendar export"
      description="Review the fields and audience before exporting."
      className="calendar-export-dialog"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="calendar-export-body"
        role="region"
        aria-label="Deadline preview"
        tabIndex={0}
      >
        <h3>
          {dateLabel(from, rangeDateOptions)} – {dateLabel(to, rangeDateOptions)}
        </h3>
        <p>
          Export titles and deadlines for currently authorized work. Calendar copies can be shared
          outside Workspace and cannot be revoked after export. No messages, evidence, attendees or
          financial details are included.
        </p>
        {!calendar && (
          <div className="calendar-export-status">
            <p role="status">{q.error?.message || 'Checking complete current calendar…'}</p>
            {q.error && (
              <Button
                variant="secondary"
                size="workspace"
                className="button button-secondary"
                onClick={() => void q.retry()}
              >
                Retry preview
              </Button>
            )}
          </div>
        )}
        {calendar && !total && <p role="status">No deadlines match these dates and filters.</p>}
        {calendar && total > 0 && (
          <section className="calendar-export-preview" aria-label="Deadlines in this export">
            <div className="calendar-export-summary">
              <div>
                <h4>
                  {total} {total === 1 ? 'deadline' : 'deadlines'}
                </h4>
                <p>{calendar.timezone}</p>
              </div>
              {lastPage > 0 && (
                <div className="calendar-export-pagination" role="group" aria-label="Preview pages">
                  <Button
                    className="icon-button bordered"
                    aria-label="Previous deadlines"
                    disabled={page === 0}
                    onClick={() => setPreviewPage(page - 1)}
                  >
                    <ChevronLeft size={16} />
                  </Button>
                  <span aria-live="polite">
                    {first + 1}–{end} of {total}
                  </span>
                  <Button
                    className="icon-button bordered"
                    aria-label="Next deadlines"
                    disabled={page === lastPage}
                    onClick={() => setPreviewPage(page + 1)}
                  >
                    <ChevronRight size={16} />
                  </Button>
                </div>
              )}
            </div>
            <ul className="calendar-export-list" role="list">
              {calendar.tasks.slice(first, end).map((task) => (
                <li key={task.id}>
                  <span className="calendar-export-task">
                    <strong>{task.title}</strong>
                    {task.code && <span>{task.code}</span>}
                  </span>
                  <time dateTime={task.dueAt || task.dueDate}>
                    {dateLabel(task.dueDate)}
                    {task.deadlineMode === 'timed' && task.dueAt
                      ? ` · ${timeFormat?.format(new Date(task.dueAt))}`
                      : ' · All day'}
                  </time>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!total && <ErrorMessage error={error} />}
      </div>
      {total > 0 && (
        <div className="calendar-export-footer">
          <ErrorMessage error={error} />
          <Label className="check-field calendar-export-consent">
            <Input
              type="checkbox"
              checked={!!basis && reviewed === basis}
              disabled={busy}
              onChange={(e) => setReviewed(e.target.checked ? basis : '')}
            />
            <span>I reviewed the export fields and external audience</span>
          </Label>
          <Button
            variant="default"
            size="workspace"
            className="button button-primary"
            disabled={busy || !basis || reviewed !== basis}
            onClick={() => void download()}
          >
            {busy ? 'Preparing calendar file…' : 'Download calendar file'}
          </Button>
        </div>
      )}
    </Modal>
  );
}
