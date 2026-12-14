import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Fragment, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { IntelligenceJob } from '../data/intelligence';
import { expenseLabels } from '../../../shared/finance/labels';
import { useWorkspace } from '../store';
import { useExecutionInput, clearExecutionForm } from '../data/executionInput';
import { executionRead, useExecutionMutation, useExecutionRead } from '../data/execution';
import {
  useBusinessAttempt,
  clearAttemptScope,
  businessAttemptGeneration,
  subscribeAttempts,
} from '../data/businessAttempts';
import {
  emptyIntelligenceAuthored,
  intelligenceReviewRequest,
  intelligencePublicationOperation,
  intelligenceReviewIdentity,
  type IntelligenceAuthored,
} from '../../../shared/intelligence/publication';
export default function IntelligenceDraftReview({
  jobId,
  index,
  kind = 'task',
  job,
  denied,
  current: authorized,
}: {
  jobId: string;
  index: number;
  kind?: 'task' | 'expense' | 'intake';
  job?: IntelligenceJob;
  denied: boolean;
  current: boolean;
}) {
  const w = useWorkspace();
  const form = '$intelligence-review:' + jobId + ':' + index;
  const [authored, setAuthored] = useExecutionInput<IntelligenceAuthored>(
    form,
    'authored',
    emptyIntelligenceAuthored,
  );
  const candidate =
    job?.result?.operation === 'action_draft' ? job.result.candidates[index] : undefined;
  const mutation = useExecutionMutation(form, [
    '/intelligence/jobs/' + jobId + '/publication-access',
  ]);
  const frozen = useBusinessAttempt<Record<string, unknown>>(form);
  const unknown = frozen.attempt?.state === 'unknown';
  const proof = useExecutionRead<{ current: boolean; committed: boolean }>(
    '/intelligence/jobs/' + jobId + '/publication-access',
    unknown,
    {
      intelligenceBasis: frozen.attempt?.payload?.intelligenceBasis,
      retryKey: frozen.attempt?.retryKey,
      operation: intelligencePublicationOperation(frozen.attempt?.target?.path),
    },
  );
  // Retain only layout intent while pending; source options and writes still
  // require the current raw job. This also covers the first, unchosen anchor.
  const [privateMode, setPrivateMode] = useState(!!job?.publication?.conversationId);
  if (job && privateMode !== !!job.publication?.conversationId)
    setPrivateMode(!!job.publication?.conversationId);
  const privateReview = privateMode || !!authored.anchorMessageId;
  const actionPath =
    '/conversations/' +
    (job?.publication?.conversationId ?? '') +
    '/work-actions?anchorMessageId=' +
    encodeURIComponent(authored.anchorMessageId);
  const actions = useExecutionRead<{
    actions: { id: string; title: string; sourceRevision: number }[];
  }>(
    actionPath,
    !!job && kind === 'task' && !!job.publication?.conversationId && !!authored.anchorMessageId,
  );
  const selectedAnchor = job?.publication?.sources.find(
    (s) => s.messageId === authored.anchorMessageId,
  );
  const actionOptions = actions.ready
    ? [
        { id: 'primary', name: 'Primary instruction' },
        ...(actions.data?.actions ?? [])
          .filter((a) => a.sourceRevision === selectedAnchor?.revision)
          .map((a) => ({ id: a.id, name: a.title })),
      ]
    : [];
  const actionsCurrent =
    !privateReview ||
    kind !== 'task' ||
    (!!selectedAnchor && actions.ready && actionOptions.some((a) => a.id === authored.actionId));
  const sourceDenied = unknown ? !!proof.denied : denied;
  const canConfirm = unknown
    ? proof.ready && !!proof.data?.current
    : authorized && !denied && actionsCurrent;
  useEffect(() => {
    if (!unknown) return;
    const timer = setInterval(() => void proof.retry(), 5000);
    return () => clearInterval(timer);
  }, [unknown, proof.retry]);
  const [preview, setPreview] = useState<{
    audienceUserIds: string[];
    notice: string;
    intelligenceReviewHash: string;
    outcome?: 'created' | 'existing';
    existingTaskId?: string;
    existingTaskTitle?: string;
  }>();
  const [ack, setAck] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState<{ id: string; outcome?: string }>();
  const scope = JSON.stringify([
    w.mode,
    w.companyId,
    w.session?.user.id,
    w.data?.readBasis,
    document.visibilityState,
  ]);
  const current = useRef(scope);
  current.current = scope;
  const revision = useRef(0);
  const binding = job ? intelligenceReviewIdentity(job, index, kind) : undefined;
  const retirement = useSyncExternalStore(subscribeAttempts, businessAttemptGeneration);
  const [inspected, setInspected] = useState({ scope, binding, retirement });
  // A pending read supplies no raw job. Keep only the local review continuity;
  // the render/confirm gates still require current positive proof. A response
  // overlapping this interval may settle, but stays hidden until that proof.
  if (
    inspected.scope !== scope ||
    inspected.retirement !== retirement ||
    (binding !== undefined && inspected.binding !== binding) ||
    (authorized && !job && inspected.binding !== undefined)
  ) {
    setInspected({ scope, binding, retirement });
    setPrivateMode(!!job?.publication?.conversationId);
    revision.current++;
    setPreview(undefined);
    setAck(false);
  }
  useEffect(
    () => () => {
      current.current = '';
      revision.current++;
    },
    [],
  );
  useEffect(() => {
    if (sourceDenied) {
      setPrivateMode(false);
      clearAttemptScope(frozen.scope);
      revision.current++;
      clearExecutionForm(w.companyId, w.session?.user.id ?? '', form);
      setPreview(undefined);
      setAck(false);
    }
  }, [sourceDenied, form, scope]);
  const write = (key: keyof IntelligenceAuthored, value: string) => {
    revision.current++;
    setAuthored({
      ...authored,
      [key]: value,
      ...(key === 'anchorMessageId' ? { actionId: '' } : {}),
    });
    setPreview(undefined);
    setAck(false);
  };
  const resolved = {
    ...authored,
    title: authored.title || candidate?.title || '',
    description: authored.description || candidate?.description || '',
  };
  async function review() {
    if (!job || !candidate) return;
    if (
      privateReview &&
      kind === 'task' &&
      (!actions.ready || !actionOptions.some((a) => a.id === authored.actionId))
    ) {
      setError('Choose a current supported instruction action.');
      return;
    }
    const captured = scope;
    const serial = revision.current;
    const capturedRetirement = businessAttemptGeneration();
    try {
      const plan = intelligenceReviewRequest(
        job,
        candidate,
        resolved,
        '',
        w.data?.company?.currency,
      );
      const body = plan.previewPath.endsWith('/task-preview')
        ? plan.previewPayload
        : { ...plan.previewPayload, retryKey: 'intelligence-review' };
      const p = await executionRead<typeof preview>(
        w.mode,
        w.companyId,
        w.session?.user.id ?? '',
        plan.previewPath,
        body,
      );
      if (
        current.current === captured &&
        revision.current === serial &&
        businessAttemptGeneration() === capturedRetirement
      )
        setPreview(p);
    } catch (e) {
      if (
        current.current === captured &&
        revision.current === serial &&
        businessAttemptGeneration() === capturedRetirement
      )
        setError((e as Error).message);
    }
  }
  async function confirm() {
    if (!canConfirm) return;
    try {
      if (frozen.attempt?.state === 'unknown' && frozen.attempt.target) {
        await mutation.execute<{ id: string; outcome?: string }>(
          frozen.attempt.target.path,
          frozen.attempt.payload,
          'POST',
          (r) => setSuccess(r),
        );
        return;
      }
      if (!job || !candidate || !preview || !ack) return;
      const plan = intelligenceReviewRequest(
        job,
        candidate,
        resolved,
        preview.intelligenceReviewHash,
        w.data?.company?.currency,
      );
      await mutation.execute<{ id: string; outcome?: string }>(
        plan.path,
        plan.payload,
        'POST',
        (r) => setSuccess(r),
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const pending = !job;
  return (
    <section
      aria-label="Review intelligence draft"
      style={{ display: 'grid', gap: 12, minWidth: 0 }}
    >
      <h3>Review selected draft</h3>
      {pending && <p role="status">Checking current sources. Authored fields remain here.</p>}
      {success ? (
        <div>
          <p role="status">
            {success.outcome === 'existing'
              ? 'This action already has work. Reviewed fields were not applied.'
              : 'Created work successfully.'}
          </p>
          {success.outcome === 'existing' && (
            <Button
              className="button"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('schach-open-task', { detail: { id: success.id } }),
                )
              }
            >
              Open existing work
            </Button>
          )}
        </div>
      ) : (
        <>
          <Label>
            Reviewed title
            <Input
              aria-label="Reviewed intelligence title"
              value={resolved.title}
              onChange={(e) => write('title', e.target.value)}
            />
          </Label>
          <Label>
            Reviewed description
            <Textarea
              aria-label="Reviewed intelligence description"
              value={resolved.description}
              onChange={(e) => write('description', e.target.value)}
            />
          </Label>
          {privateReview && (
            <Fragment key={JSON.stringify([scope, inspected.binding, retirement, sourceDenied])}>
              <Label>
                Source anchor
                <NativeSelect
                  aria-label="Source anchor"
                  value={authored.anchorMessageId}
                  disabled={!job}
                  onChange={(e) => write('anchorMessageId', e.target.value)}
                >
                  <NativeSelectOption value="">Choose selected message</NativeSelectOption>
                  {job?.publication?.sources.map((s, i) => (
                    <NativeSelectOption key={s.messageId} value={s.messageId}>
                      Selected message {i + 1} (revision {s.revision})
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Label>
              {kind === 'task' && (
                <Label>
                  Instruction action
                  <NativeSelect
                    aria-label="Instruction action"
                    value={authored.actionId}
                    disabled={!job || !actions.ready}
                    onChange={(e) => write('actionId', e.target.value)}
                  >
                    <NativeSelectOption value="">Choose supported action</NativeSelectOption>
                    {actionOptions.map((a) => (
                      <NativeSelectOption key={a.id} value={a.id}>
                        {a.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Label>
              )}
            </Fragment>
          )}
          {(['ownerId', 'reviewerId'] as const).map((key) => (
            <Label key={key}>
              {key === 'ownerId' ? 'Owner' : 'Independent reviewer'}
              <NativeSelect
                aria-label={key === 'ownerId' ? 'Intelligence owner' : 'Intelligence reviewer'}
                value={authored[key]}
                onChange={(e) => write(key, e.target.value)}
              >
                <NativeSelectOption value="">Choose explicitly</NativeSelectOption>
                {job &&
                  w.data?.people
                    .filter((p) => p.active)
                    .map((p) => (
                      <NativeSelectOption key={p.id} value={p.id}>
                        {p.name}
                      </NativeSelectOption>
                    ))}
              </NativeSelect>
            </Label>
          ))}
          <Label>
            Deadline
            <Input
              aria-label="Intelligence deadline"
              type="date"
              value={authored.dueDate}
              onChange={(e) => write('dueDate', e.target.value)}
            />
          </Label>
          <Label>
            Department
            <NativeSelect
              value={authored.departmentId}
              onChange={(e) => write('departmentId', e.target.value)}
            >
              <NativeSelectOption value="">Choose department</NativeSelectOption>
              {job &&
                w.data?.departments.map((d) => (
                  <NativeSelectOption key={d.id} value={d.id}>
                    {d.name}
                  </NativeSelectOption>
                ))}
            </NativeSelect>
          </Label>
          {kind === 'expense' && (
            <>
              <Label>
                Category
                <NativeSelect
                  value={authored.categoryId}
                  onChange={(e) => write('categoryId', e.target.value)}
                >
                  <NativeSelectOption value="">Choose category</NativeSelectOption>
                  {w.data?.expenseCategories
                    .filter((c) => c.active)
                    .map((c) => (
                      <NativeSelectOption key={c.id} value={c.id}>
                        {c.name}
                      </NativeSelectOption>
                    ))}
                </NativeSelect>
              </Label>
              {(['vendor', 'amount', 'currency', 'expenseDate'] as const).map((key) => (
                <Label key={key}>
                  {expenseLabels[key]}
                  <Input
                    value={authored[key]}
                    type={key === 'expenseDate' ? 'date' : 'text'}
                    inputMode={key === 'amount' ? 'decimal' : undefined}
                    onChange={(e) => write(key, e.target.value)}
                  />
                </Label>
              ))}
            </>
          )}
          <Button
            className="button"
            disabled={pending || !actionsCurrent || mutation.busy || !!frozen.attempt}
            onClick={() => void review()}
          >
            Preview content and audience
          </Button>
          {job && actionsCurrent && preview && (
            <>
              <p>{preview.notice}</p>
              {preview.outcome === 'existing' && (
                <p>
                  Existing work: {preview.existingTaskTitle}. Reviewed fields will not be applied.
                </p>
              )}
              <p>
                {preview.audienceUserIds
                  .map(
                    (id) =>
                      w.data?.people.find((p) => p.id === id)?.name ?? 'Current audience member',
                  )
                  .join(', ')}
              </p>
              <Label>
                <Input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />I
                reviewed these fields and this audience.
              </Label>
            </>
          )}
          <Button
            className="button"
            disabled={
              mutation.busy || !canConfirm || (!frozen.attempt && (pending || !preview || !ack))
            }
            onClick={() => void confirm()}
          >
            {frozen.attempt
              ? 'Retry original submitted draft'
              : preview?.outcome === 'existing'
                ? 'Confirm existing work'
                : 'Confirm reviewed creation'}
          </Button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
