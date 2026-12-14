import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@/components/ui/table';
import { useConfirmation } from './ConfirmationDialog';
import IntelligenceLauncher from './IntelligenceLauncher';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useWorkspace } from '../store';
import { useExecutionMutation, executionRead } from '../data/execution';
import { useHistoricalReport, useReportExport } from '../data/useHistoricalReport';
import { fetchHistoricalCSV } from '../data/api';
import {
  type HistoricalRequest,
  type ReportComparison,
  metricLabels,
  metricValue,
  validHistoricalRequest,
} from '../data/historicalReports';
import { useExecutionInput } from '../data/executionInput';
import { today, addDays, EmptyState } from './UI';
import { ArrowDownToLine, History } from 'lucide-react';
import '../styles/goals-reports.css';

export default function HistoricalReports({
  onTask,
  initialJob = '',
  initialSnapshot = '',
}: {
  onTask: (id: string) => void;
  initialJob?: string;
  initialSnapshot?: string;
}) {
  const store = useWorkspace();
  const confirm = useConfirmation();
  const data = store.data!;
  const queryClient = useQueryClient();
  const todayValue = today(data.company.timezone);
  const end = addDays(todayValue.slice(0, 7) + '-01', -1);
  const [input, setInput] = useExecutionInput<HistoricalRequest>('$report-capture', 'request', {
    from: end.slice(0, 7) + '-01',
    to: end,
    reportZone: data.company.timezone,
    basis: 'task_history_v1',
    filters: { ownerId: '', departmentId: '', projectId: '' },
  });
  const [id, setId] = useState(initialSnapshot);
  const [jobId, setJobId] = useState(initialJob);
  const [metric, setMetric] = useState('state.cohort');
  const [membership, setMembership] = useState('contributing');
  const [cursor, setCursor] = useState('');
  const [previous, setPrevious] = useState('');
  const [compare, setCompare] = useState(false);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const download = useRef<AbortController | null>(null);
  const cancel = useExecutionMutation('$report-cancel');
  const capture = useExecutionMutation('$report-capture');
  const exportAction = useExecutionMutation(
    '$report-export',
    id ? [`/reports/history/snapshots/${id}`] : [],
  );
  const job = useReportExport(jobId);
  const snapshotId = jobId ? (job.ready ? job.data!.job.snapshotId : '') : id;
  const result = useHistoricalReport(snapshotId, metric, membership, cursor);
  const scope = JSON.stringify([store.companyId, data.me.id, data.readBasis]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const publicationReady =
    job.ready && result.ready && !job.denied && !result.denied && job.data?.job.state === 'ready';
  const authorization = useRef({ scope, ready: false, serial: 0, artifact: '' });
  useLayoutEffect(() => {
    const previous = authorization.current;
    const artifact = job.data?.artifact?.id ?? '';
    const changed =
      previous.scope !== scope ||
      previous.artifact !== artifact ||
      previous.ready !== publicationReady;
    authorization.current = {
      scope,
      ready: publicationReady,
      serial: previous.serial + (changed ? 1 : 0),
      artifact,
    };
    if (!publicationReady || changed) download.current?.abort();
  }, [scope, publicationReady, job.data?.artifact?.id]);
  const comparison = useQuery({
    queryKey: [
      'workspace',
      store.mode,
      data.me.id,
      data.company.id,
      'execution',
      data.readBasis,
      'report-compare',
      previous,
      snapshotId,
    ],
    enabled: compare && !!previous && result.ready && store.mode === 'api',
    retry: false,
    queryFn: ({ signal }) =>
      executionRead<ReportComparison>(
        store.mode,
        data.company.id,
        data.me.id,
        '/reports/history/compare',
        { leftSnapshotId: previous, rightSnapshotId: snapshotId },
        signal,
      ),
  });
  useEffect(() => {
    setCursor('');
  }, [metric, membership, snapshotId]);
  useEffect(() => () => download.current?.abort(), [scope]);
  useEffect(() => {
    const hide = () => {
      if (document.visibilityState === 'hidden') download.current?.abort();
    };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, []);
  useEffect(() => {
    if (result.denied || job.denied) {
      download.current?.abort();
      setCompare(false);
      queryClient.removeQueries({
        queryKey: ['workspace', store.mode, data.me.id, data.company.id, 'execution'],
        type: 'inactive',
      });
    }
  }, [result.denied, job.denied, queryClient, data.company.id, data.me.id, store.mode]);
  if (store.mode === 'demo')
    return (
      <Card className="panel">
        <EmptyState
          icon={<History size={22} />}
          title="Connect a company server"
          description="Historical reports require a connected company server. Demo current tasks do not establish historical acceptance or effort."
        />
      </Card>
    );
  const update = (key: 'from' | 'to' | 'reportZone', value: string) =>
    setInput((x) => ({ ...x, [key]: value }));
  async function generate() {
    setError('');
    try {
      await capture.execute<{ snapshotId: string }>(
        '/reports/history/snapshots',
        capture.attempt?.payload ?? { request: input },
        'POST',
        (r) => {
          setPrevious(snapshotId);
          setId(r.snapshotId);
          setJobId('');
          setCompare(false);
        },
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function queue() {
    try {
      await exportAction.execute<{ job: { id: string } }>(
        '/reports/exports',
        exportAction.attempt?.payload ?? { snapshotId, csvSchemaVersion: 1 },
        'POST',
        (r) => setJobId(r.job.id),
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function downloadCSV() {
    if (!job.ready || !job.data?.artifact || !result.ready) return;
    const captured = { ...authorization.current };
    const artifact = job.data.artifact;
    const controller = new AbortController();
    download.current = controller;
    setDownloading(true);
    const valid = () =>
      !controller.signal.aborted &&
      authorization.current.ready &&
      authorization.current.scope === captured.scope &&
      authorization.current.serial === captured.serial &&
      authorization.current.artifact === artifact.id &&
      document.visibilityState !== 'hidden';
    try {
      const blob = await fetchHistoricalCSV(
        `/companies/${encodeURIComponent(data.company.id)}/reports/artifacts/${encodeURIComponent(job.data.artifact.id)}`,
        controller.signal,
        job.data.artifact.length,
      );
      if (!valid()) return;
      // The ready endpoint checks the actual current session and whole source
      // manifest. Publication gets a fresh check after receiving all bytes.
      const final = await executionRead<{
        job: { state: string; snapshotId: string };
        artifact: { id: string; length: number; sha256: string; expiresAt: string } | null;
      }>(
        store.mode,
        data.company.id,
        data.me.id,
        `/reports/exports/${encodeURIComponent(jobId)}`,
        undefined,
        controller.signal,
      );
      if (
        !valid() ||
        final.job.state !== 'ready' ||
        final.job.snapshotId !== snapshotId ||
        final.artifact?.id !== artifact.id ||
        final.artifact.length !== artifact.length ||
        final.artifact.sha256 !== artifact.sha256 ||
        Date.parse(final.artifact.expiresAt) <= Date.now()
      )
        return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'historical-report.csv';
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message);
    } finally {
      if (download.current === controller) download.current = null;
      if (currentScope.current === captured.scope) setDownloading(false);
    }
  }
  const busyMessage = result.loading ? 'Checking all current report sources…' : '';
  const anyError = error || capture.error || result.error?.message || job.error?.message;
  const validRequest = validHistoricalRequest(input);
  const periodStillOpen = validRequest && input.to >= today(input.reportZone);
  return (
    <div className="historical-reports">
      <Card as="section" className="panel report-controls">
        <div className="section-header">
          <div>
            <h2>Generate an immutable report</h2>
            <p>
              State at period end, genuine acceptance episodes and dated effort are separate. Choose
              a completed period.
            </p>
          </div>
          <span className="report-assist">
            <IntelligenceLauncher
              label="Explain selected report facts"
              operation="report_explanation"
              choices={
                result.ready && snapshotId
                  ? [
                      {
                        label: 'Selected historical report',
                        source: {
                          kind: 'report_snapshot',
                          id: snapshotId,
                          selectedFieldSet: 'metrics',
                        },
                      },
                    ]
                  : []
              }
            />
          </span>
        </div>
        <div className="report-dates">
          <Label>
            Historical start date
            <Input
              type="date"
              value={input.from}
              onChange={(e) => update('from', e.target.value)}
            />
          </Label>
          <Label>
            Historical end date
            <Input type="date" value={input.to} onChange={(e) => update('to', e.target.value)} />
          </Label>
          <Label>
            Report timezone
            <Input
              value={input.reportZone}
              onChange={(e) => update('reportZone', e.target.value)}
            />
          </Label>
        </div>
        <div className="report-filter-row">
          <Label>
            Historical owner
            <WorkspaceSelect
              value={input.filters.ownerId}
              onValueChange={(selectedValue) =>
                setInput((x) => ({ ...x, filters: { ...x.filters, ownerId: selectedValue } }))
              }
            >
              <SelectOption value="">All authorized owners</SelectOption>
              {data.people
                .filter((p) => p.active)
                .map((p) => (
                  <SelectOption key={p.id} value={p.id}>
                    {p.name}
                  </SelectOption>
                ))}
            </WorkspaceSelect>
          </Label>
          <Label>
            Historical department
            <WorkspaceSelect
              value={input.filters.departmentId}
              onValueChange={(selectedValue) =>
                setInput((x) => ({ ...x, filters: { ...x.filters, departmentId: selectedValue } }))
              }
            >
              <SelectOption value="">All authorized departments</SelectOption>
              {data.departments.map((d) => (
                <SelectOption key={d.id} value={d.id}>
                  {d.name}
                </SelectOption>
              ))}
            </WorkspaceSelect>
          </Label>
          <Label>
            Historical project
            <WorkspaceSelect
              value={input.filters.projectId}
              onValueChange={(selectedValue) =>
                setInput((x) => ({ ...x, filters: { ...x.filters, projectId: selectedValue } }))
              }
            >
              <SelectOption value="">All authorized projects</SelectOption>
              {data.projects.map((p) => (
                <SelectOption key={p.id} value={p.id}>
                  {p.name}
                </SelectOption>
              ))}
            </WorkspaceSelect>
          </Label>
        </div>
        <div className="report-actions">
          <p className="field-help">
            Each generation is a new immutable snapshot with labels captured at generation.
          </p>
          {capture.attempt && (
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              onClick={async () => {
                if (
                  await confirm({
                    title: 'Abandon this report retry?',
                    description:
                      'The original request may already have created a report. A new generation creates a separate report.',
                    confirmLabel: 'Abandon retry',
                  })
                )
                  capture.abandon();
              }}
            >
              Abandon report retry
            </Button>
          )}
          <Button
            variant="default"
            size="workspace"
            className="button button-primary"
            disabled={capture.busy || (!capture.attempt && (!validRequest || periodStillOpen))}
            aria-describedby={
              periodStillOpen && !capture.attempt ? 'historical-period-open' : undefined
            }
            onClick={() => void generate()}
          >
            {capture.attempt ? 'Retry same report generation' : 'Generate historical report'}
          </Button>
        </div>
        {periodStillOpen && !capture.attempt && (
          <p className="notice notice-warning" id="historical-period-open" role="status">
            Historical reports use completed dates in the selected timezone. For approvals from
            today, use Current state → Accepted in period.
          </p>
        )}
      </Card>
      {anyError && (
        <div className="inline-error" role="alert">
          {anyError}
        </div>
      )}
      {busyMessage && (
        <p role="status" className="report-status">
          {busyMessage}
        </p>
      )}
      {result.denied && (
        <p className="notice notice-warning">
          Report access changed. Generate a new report with your current authorized sources.
        </p>
      )}
      {result.ready && result.snapshot && (
        <>
          <p className="report-snapshot-meta">
            <Badge className="pill pill-slate">Immutable snapshot</Badge>
            <span>
              {result.snapshot.request.reportZone} · labels captured at generation ·{' '}
              {result.snapshot.rowCount} drilldown rows
            </span>
          </p>
          <div className="report-metrics">
            {Object.values(result.snapshot.summary.metrics).map((m) => (
              <Button
                className={`panel metric-card${metric === m.code ? ' active' : ''}`}
                aria-pressed={metric === m.code}
                key={m.code}
                onClick={() => {
                  setMetric(m.code);
                  setMembership('contributing');
                }}
              >
                <span>{metricLabels[m.code] ?? m.code}</span>
                <strong>{metricValue(m)}</strong>
                {m.coverage.length > 0 && <small>Incomplete commitment coverage</small>}
              </Button>
            ))}
          </div>
          {result.snapshot.summary.coverage.length > 0 && (
            <p className="notice notice-warning">
              Earlier history is unknown for some sources. Unavailable values are never treated as
              perfect performance.
            </p>
          )}
          <Card as="section" className="panel report-drilldown">
            <div className="section-header">
              <div>
                <h3>{metricLabels[metric]}</h3>
                <p>Select a metric card above to inspect the facts behind it.</p>
              </div>
              <Label>
                Metric membership
                <WorkspaceSelect
                  value={membership}
                  onValueChange={(selectedValue) => setMembership(selectedValue)}
                >
                  <SelectOption value="contributing">Contributing facts</SelectOption>
                  <SelectOption value="numerator">Numerator facts</SelectOption>
                  <SelectOption value="denominator">Denominator facts</SelectOption>
                </WorkspaceSelect>
              </Label>
            </div>
            {result.rowsReady && result.rows && (
              <>
                <ul className="report-fact-list">
                  {result.rows.rows.map((r) => (
                    <li key={r.rowId}>
                      <Button className="button button-ghost" onClick={() => onTask(r.taskId)}>
                        {r.state.code || 'Task'} · {r.state.title || 'Historical coverage'}
                      </Button>
                      <span>
                        {r.kind} · version {r.taskVersion} ·{' '}
                        {r.acceptanceKind?.replaceAll('_', ' ')} {r.reason?.replaceAll('_', ' ')}{' '}
                        {r.entryDate} {r.hours ? `${r.hours} hours` : ''}{' '}
                        {r.episodeIds?.length
                          ? `Matching acceptance episodes: ${r.episodeIds.join(', ')}`
                          : ''}
                      </span>
                    </li>
                  ))}
                </ul>
                {!result.rows.rows.length && (
                  <p className="report-fact-empty">No facts for this metric membership.</p>
                )}
              </>
            )}
            <div className="report-actions">
              {result.rowsReady && result.rows?.cursor && (
                <Button
                  variant="secondary"
                  size="workspace"
                  className="button button-secondary"
                  onClick={() => setCursor(result.rows!.cursor)}
                >
                  Load next 100 facts
                </Button>
              )}
              {previous && (
                <Button
                  variant="secondary"
                  size="workspace"
                  className="button button-secondary"
                  onClick={() => setCompare(true)}
                >
                  Compare with previous snapshot
                </Button>
              )}
              <Button
                className="button button-dark"
                disabled={exportAction.busy}
                onClick={() => void queue()}
              >
                <ArrowDownToLine size={15} aria-hidden="true" />
                {exportAction.attempt ? 'Retry same export request' : 'Queue private CSV export'}
              </Button>
            </div>
          </Card>
          {compare && comparison.isFetching && (
            <p role="status" className="report-status">
              Checking both comparison source sets…
            </p>
          )}
          {compare &&
            comparison.isFetchedAfterMount &&
            !comparison.isFetching &&
            !comparison.error &&
            comparison.data && (
              <Card as="section" className="panel report-compare">
                <div className="section-header">
                  <div>
                    <h3>Period comparison</h3>
                    <p>Previous snapshot → this snapshot. Rate changes are in percentage points.</p>
                  </div>
                </div>
                <div className="table-scroll">
                  <Table className="data-table">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Metric</TableHead>
                        <TableHead>Previous</TableHead>
                        <TableHead>This snapshot</TableHead>
                        <TableHead>Change</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {Object.entries(comparison.data.comparisons).map(([code, c]) => (
                        <TableRow key={code}>
                          <TableCell>
                            <strong>{metricLabels[code]}</strong>
                          </TableCell>
                          <TableCell>{metricValue(c.left)}</TableCell>
                          <TableCell>{metricValue(c.right)}</TableCell>
                          <TableCell>
                            {c.percentagePoints === null
                              ? 'Rate difference unavailable'
                              : `${c.percentagePoints.toFixed(1)} percentage points`}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </Card>
            )}
          {comparison.error && (
            <div className="inline-error" role="alert">
              {comparison.error.message}
            </div>
          )}
        </>
      )}
      {jobId && (
        <Card as="section" className="panel report-export">
          <div className="section-header">
            <div>
              <h3>Private export</h3>
              <p>Delivered only to you, after a fresh access check of every source.</p>
            </div>
          </div>
          {job.loading && (
            <p role="status" className="report-export-state">
              Checking export access…
            </p>
          )}
          {job.ready && job.data && (
            <>
              <p className="report-export-state">
                <Badge
                  className={`pill pill-${
                    job.data.job.state === 'ready'
                      ? 'green'
                      : job.data.job.state === 'failed'
                        ? 'red'
                        : job.data.job.state === 'cancelled'
                          ? 'slate'
                          : 'orange'
                  }`}
                >
                  {job.data.job.state}
                </Badge>
                {job.data.job.failureCode && (
                  <span>{job.data.job.failureCode.replaceAll('_', ' ')}</span>
                )}
              </p>
              {job.data.artifact && result.ready && (
                <p className="notice">
                  Expires {new Date(job.data.artifact.expiresAt).toLocaleString()}. Exported copies
                  cannot be recalled.
                </p>
              )}
              <div className="report-actions">
                <Button
                  variant="secondary"
                  size="workspace"
                  className="button button-secondary"
                  onClick={() => void job.retry()}
                >
                  Recheck export
                </Button>
                {['queued', 'running', 'ready'].includes(job.data.job.state) && (
                  <Button
                    variant="secondary"
                    size="workspace"
                    className="button button-secondary"
                    disabled={cancel.busy}
                    onClick={() => {
                      void cancel
                        .execute(
                          `/reports/exports/${encodeURIComponent(jobId)}/cancel`,
                          cancel.attempt?.payload ?? {},
                          'POST',
                          () => {
                            download.current?.abort();
                            void job.retry();
                          },
                        )
                        .catch((e) => setError(e.message));
                    }}
                  >
                    Cancel export and delivery
                  </Button>
                )}
                {job.data.artifact && result.ready && (
                  <Button
                    variant="default"
                    size="workspace"
                    className="button button-primary"
                    disabled={downloading}
                    onClick={() => void downloadCSV()}
                  >
                    <ArrowDownToLine size={15} aria-hidden="true" />
                    Download authorized CSV
                  </Button>
                )}
              </div>
            </>
          )}
        </Card>
      )}
    </div>
  );
}
