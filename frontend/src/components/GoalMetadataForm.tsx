import { FieldGroup } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { entityRecoveryError } from '../../../shared/business/recoveryCopy';
import { frozenGoalDraft } from '../../../shared/goals/recovery';
import { useState } from 'react';
import { useWorkspace } from '../store';
import { useExecutionInput } from '../data/executionInput';
import { useGoalMutation, useGoalRead, type MeasuredGoal, type GoalDetail } from '../data/goals';
import { deadlineCandidates, localDeadline } from '../data/deadlines';
import { Field, ErrorMessage, Modal } from './UI';
export default function GoalMetadataForm({
  item,
  onClose,
  ready = true,
}: {
  ready?: boolean;
  item?: Partial<MeasuredGoal>;
  onClose: () => void;
}) {
  const w = useWorkspace();
  const data = w.data!;
  const form = '$goal-metadata:' + (item?.id ?? 'new');
  const [storedDraft, setDraft, , retire] = useExecutionInput(form, 'draft', () => ({
    version: item?.version ?? 1,
    name: item?.name ?? '',
    description: item?.description ?? '',
    ownerId: item?.ownerId ?? data.me.id,
    departmentId: item?.departmentId ?? data.me.departmentId,
    inspectedUnit: item?.unit ?? '%',
    unit: item?.unit ?? '%',
    baseline: String(item?.baseline ?? 0),
    target: String(item?.target ?? 100),
    dueDate: item?.dueDate ?? '',
    taskIds: item?.taskIds ?? [],
    value: String(item?.current ?? 0),
    local: localDeadline(new Date().toISOString(), data.company.timezone),
    reason: '',
    measurementReason: '',
    instant: '',
    authored: false,
    withMeasurement: !item,
  }));
  const action = useGoalMutation(form, item?.id ? ['/goals/' + item.id] : []);
  const draft = frozenGoalDraft(storedDraft, action.attempt, 'metadata', (instant) => ({
    local: localDeadline(instant, data.company.timezone),
    instant,
  }));
  const latest = useGoalRead<GoalDetail>('/goals/' + (item?.id ?? ''), !!item && ready);
  const loadLatest = () => {
    if (!latest.ready || !latest.data?.canEdit) return;
    const g = latest.data.goal;
    action.abandon();
    setDraft({
      ...draft,
      version: g.version,
      name: g.name,
      description: g.description,
      ownerId: g.ownerId,
      departmentId: g.departmentId,
      unit: g.unit,
      inspectedUnit: g.unit,
      baseline: String(g.baseline),
      target: String(g.target),
      dueDate: g.dueDate,
      taskIds: g.taskIds,
      value: String(g.current),
      withMeasurement: false,
      authored: true,
    });
    setError('');
  };
  const [error, setError] = useState('');
  const set = (key: string, value: unknown) =>
    setDraft((v) => ({ ...v, [key]: value, authored: true }));
  const needMeasurement = draft.withMeasurement || !item || draft.unit !== draft.inspectedUnit;
  const candidates = deadlineCandidates(draft.local, data.company.timezone);
  const instant = draft.instant;
  const setInstant = (value: string) => set('instant', value);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (
      !action.attempt &&
      (!draft.baseline.trim() ||
        !draft.target.trim() ||
        !Number.isFinite(Number(draft.baseline)) ||
        !Number.isFinite(Number(draft.target)) ||
        (needMeasurement && (!draft.value.trim() || !Number.isFinite(Number(draft.value)))))
    ) {
      setError('Enter explicit finite numeric values.');
      return;
    }
    const submitted = draft;
    const metadata = {
      name: draft.name,
      description: draft.description,
      ownerId: draft.ownerId,
      departmentId: draft.departmentId,
      unit: draft.unit,
      baseline: Number(draft.baseline),
      target: Number(draft.target),
      dueDate: draft.dueDate,
      taskIds: draft.taskIds,
    };
    const at = candidates.length === 1 ? candidates[0] : instant;
    if (!action.attempt && needMeasurement && !at) {
      setError('Choose a valid, explicit observation instant.');
      return;
    }
    const measurement = {
      value: Number(draft.value),
      effectiveAt: at,
      reason: draft.measurementReason,
      evidence: [],
    };
    const payload =
      action.attempt?.payload ??
      (item
        ? {
            ...metadata,
            version: draft.version,
            reason: draft.reason,
            ...(needMeasurement
              ? {
                  current: measurement.value,
                  effectiveAt: at,
                  measurementReason: draft.measurementReason,
                  evidence: [],
                }
              : {}),
          }
        : { ...metadata, initialMeasurement: measurement });
    try {
      await action.execute(
        item ? '/goals/' + item.id : '/goals',
        payload,
        item ? 'PATCH' : 'POST',
        () => {
          retire(submitted);
          onClose();
        },
      );
    } catch (e) {
      setError(entityRecoveryError(e, 'goal'));
    }
  }
  return (
    <Modal
      open
      title={item ? 'Edit goal metadata' : 'Create measured goal'}
      description={
        item
          ? 'Changes are versioned. Task completion never changes the measured result.'
          : 'Define an outcome measured independently of task completion.'
      }
      onClose={onClose}
    >
      {w.mode === 'demo' ? (
        <p className="entity-form">
          Measured goal editing is available on a connected company server.
        </p>
      ) : (
        <FieldGroup
          as="form"
          className="execution-panel goal-form goal-metadata-form"
          onSubmit={submit}
        >
          <Field label="Goal name">
            <Input
              required
              value={ready || draft.authored ? draft.name : ''}
              onChange={(e) => set('name', e.target.value)}
            />
          </Field>
          <Field label="Description">
            <Textarea
              value={ready || draft.authored ? draft.description : ''}
              onChange={(e) => set('description', e.target.value)}
            />
          </Field>
          <div className="form-grid">
            <Field label="Owner">
              <NativeSelect
                value={ready || draft.authored ? draft.ownerId : ''}
                onChange={(e) => set('ownerId', e.target.value)}
              >
                {(ready ? data.people : [])
                  .filter((p) => p.active)
                  .map((p) => (
                    <NativeSelectOption key={p.id} value={p.id}>
                      {p.name}
                    </NativeSelectOption>
                  ))}
              </NativeSelect>
            </Field>
            <Field label="Department">
              <NativeSelect
                value={ready || draft.authored ? draft.departmentId : ''}
                onChange={(e) => set('departmentId', e.target.value)}
              >
                <NativeSelectOption value="">Company</NativeSelectOption>
                {(ready ? data.departments : []).map((d) => (
                  <NativeSelectOption key={d.id} value={d.id}>
                    {d.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <div className="form-grid">
            <Field label="Unit">
              <Input
                required
                value={ready || draft.authored ? draft.unit : ''}
                onChange={(e) => set('unit', e.target.value)}
              />
            </Field>
            <Field label="Due date">
              <Input
                type="date"
                value={ready || draft.authored ? draft.dueDate : ''}
                onChange={(e) => set('dueDate', e.target.value)}
              />
            </Field>
          </div>
          <div className="form-grid">
            <Field label="Baseline">
              <Input
                type="number"
                step="any"
                required
                value={ready || draft.authored ? draft.baseline : ''}
                onChange={(e) => set('baseline', e.target.value)}
              />
            </Field>
            <Field label="Target">
              <Input
                type="number"
                step="any"
                required
                value={ready || draft.authored ? draft.target : ''}
                onChange={(e) => set('target', e.target.value)}
              />
            </Field>
          </div>
          <Field label="Contributing tasks" hint="Context only. Hold Ctrl or ⌘ to select several.">
            <NativeSelect
              multiple
              value={ready || draft.authored ? draft.taskIds : []}
              onChange={(e) =>
                set(
                  'taskIds',
                  Array.from(e.target.selectedOptions, (o) => o.value),
                )
              }
            >
              {(ready ? data.tasks : []).map((t) => (
                <NativeSelectOption key={t.id} value={t.id}>
                  {t.title}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          {item && (
            <>
              <Field label="Metadata reason">
                <Textarea
                  required
                  value={draft.reason}
                  onChange={(e) => set('reason', e.target.value)}
                />
              </Field>
              <Label className="check-field goal-check-row">
                <Input
                  type="checkbox"
                  checked={draft.withMeasurement}
                  onChange={(e) => set('withMeasurement', e.target.checked)}
                />
                Record a new measured value with this edit
              </Label>
            </>
          )}
          {needMeasurement && (
            <>
              <div className="form-section-heading">
                <h3>{item ? 'New measured value' : 'Initial measurement'}</h3>
              </div>
              <p className="notice">
                A unit change requires a new explicit measurement. Reason is shared with the goal
                audience.
              </p>
              <Field label="Initial or new measured value">
                <Input
                  type="number"
                  step="any"
                  required
                  value={ready || draft.authored ? draft.value : ''}
                  onChange={(e) => set('value', e.target.value)}
                />
              </Field>
              <Field label={'Observation time in ' + data.company.timezone}>
                <Input
                  type="datetime-local"
                  required
                  value={draft.local}
                  onChange={(e) => {
                    set('local', e.target.value);
                    setInstant('');
                  }}
                />
              </Field>
              {candidates.length > 1 && (
                <Field label="Repeated-time instant">
                  <NativeSelect value={instant} onChange={(e) => setInstant(e.target.value)}>
                    <NativeSelectOption value="">Choose occurrence</NativeSelectOption>
                    {candidates.map((at) => (
                      <NativeSelectOption key={at}>{at}</NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
              )}
              <Field label="Measurement reason shared with goal audience">
                <Textarea
                  required
                  value={draft.measurementReason}
                  onChange={(e) => set('measurementReason', e.target.value)}
                />
              </Field>
            </>
          )}
          <ErrorMessage error={error} />
          <div className="form-actions">
            {action.attempt && (
              <Button
                variant="secondary"
                size="workspace"
                type="button"
                className="button button-secondary"
                disabled={action.busy}
                onClick={() => {
                  action.abandon();
                  setError('');
                }}
              >
                Discard submitted intent and edit
              </Button>
            )}
            {!!item && (
              <Button
                variant="secondary"
                size="workspace"
                type="button"
                className="button button-secondary"
                disabled={action.busy || !ready || !latest.ready || !latest.data?.canEdit}
                onClick={loadLatest}
              >
                Load latest goal and version
              </Button>
            )}
            <Button
              variant="default"
              size="workspace"
              className="button button-primary"
              disabled={!ready || action.busy}
            >
              {action.attempt ? 'Retry same goal intent' : 'Save reviewed goal'}
            </Button>
          </div>
        </FieldGroup>
      )}
    </Modal>
  );
}
