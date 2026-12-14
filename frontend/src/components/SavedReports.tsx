import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { FieldSet } from '@/components/ui/field';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { useConfirmation } from './ConfirmationDialog';
import { useEffect, useState } from 'react';
import OrphanReports from './OrphanReports';
import { Bookmark, Plus } from 'lucide-react';
import { EmptyState } from './UI';
import '../styles/goals-reports.css';
import { useWorkspace } from '../store';
import { useExecutionRead, useExecutionMutation } from '../data/execution';
import { useExecutionInput, clearExecutionForm } from '../data/executionInput';
import {
  type SavedConfiguration,
  type SavedDefinition,
  type ReportSchedule,
  type ReportScheduleCommit,
} from '../data/historicalReports';

export default function SavedReports({ onOpen }: { onOpen: (id: string) => void }) {
  const w = useWorkspace();
  const list = useExecutionRead<{ definitions: SavedDefinition[] }>('/reports/definitions');
  const [selected, setSelected] = useState('');
  const scope = [w.companyId, w.session?.user.id].join(':');
  const [created, setCreated] = useState<{ scope: string; definition: SavedDefinition } | null>(
    null,
  );
  if (w.mode === 'demo')
    return (
      <Card className="panel">
        <EmptyState
          icon={<Bookmark size={22} />}
          title="Connect a company server"
          description="Saved reports require a connected company server. Scheduled delivery uses each recipient’s current authorized scope."
        />
      </Card>
    );
  return (
    <div className="saved-reports">
      <div className="saved-reports-side">
        <Card as="section" className="panel">
          <div className="section-header">
            <div>
              <h2>Saved report definitions</h2>
              <p>
                Fixed periods preserve dates. Previous week or month resolves the completed period
                at generation. Recipients receive independently authorized reports.
              </p>
            </div>
          </div>
          <Button
            className="button button-primary saved-new"
            onClick={() => {
              setCreated(null);
              setSelected('');
            }}
          >
            <Plus size={15} aria-hidden="true" />
            New saved report
          </Button>
          {list.loading && (
            <p role="status" className="saved-empty">
              Checking definitions…
            </p>
          )}
          {list.error && (
            <div className="inline-error saved-alert" role="alert">
              {list.error.message}
            </div>
          )}
          {list.ready && !list.data?.definitions.length && (
            <p className="saved-empty">No saved definitions yet.</p>
          )}
          {list.ready && !!list.data?.definitions.length && (
            <ul className="saved-definition-list">
              {list.data.definitions.map((d) => (
                <li key={d.id}>
                  <Button
                    aria-current={selected === d.id}
                    onClick={() => {
                      setCreated(null);
                      setSelected(d.id);
                    }}
                  >
                    <span>{d.configuration.name}</span>
                    <Badge
                      className={`pill pill-${d.state === 'active' ? 'green' : d.state === 'paused' ? 'orange' : 'slate'}`}
                    >
                      {d.state}
                    </Badge>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <OrphanReports />
      </div>
      <DefinitionForm
        key={selected || 'new'}
        id={selected}
        committed={
          created?.scope === scope && created.definition.id === selected
            ? created.definition
            : undefined
        }
        onCreated={(definition, authored) => {
          setCreated({ scope, definition: { ...definition, configuration: authored } });
          setSelected(definition.id);
        }}
        onOpen={onOpen}
      />
    </div>
  );
}
function DefinitionForm({
  id,
  onCreated,
  onOpen,
  committed,
}: {
  id: string;
  committed?: SavedDefinition;
  onCreated: (definition: SavedDefinition, authored: SavedConfiguration) => void;
  onOpen: (id: string) => void;
}) {
  const w = useWorkspace();
  const confirm = useConfirmation();
  const data = w.data!;
  const form = '$report-definition:' + (id || 'new');
  const source = useExecutionRead<{ definition: SavedDefinition; schedule: ReportSchedule | null }>(
    `/reports/definitions/${encodeURIComponent(id || 'none')}`,
    !!id,
  );
  const people = useExecutionRead<{ recipients: { id: string; name: string }[] }>(
    '/reports/definitions/recipients',
  );
  const [initialized, setInitialized] = useState(!id || !!committed);
  const [config, setConfig, prefill] = useExecutionInput<SavedConfiguration>(
    form,
    'configuration',
    committed?.configuration ?? {
      name: '',
      basis: 'task_history_v1',
      filters: { ownerId: '', departmentId: '', projectId: '' },
      periodRule: 'previous_month',
      from: '',
      to: '',
      timezonePolicy: 'company_at_resolution',
      reportZone: '',
      recipientIds: [data.me.id],
    },
  );
  const [basis, setBasis, prefillBasis] = useExecutionInput(form, 'basis', {
    definitionVersion: committed?.version ?? 0,
    scheduleVersion: 0,
  });
  const [schedule, setSchedule, schedulePrefill] = useExecutionInput(form, 'schedule', {
    weekdays: [1],
    localMinute: '09:00',
    scheduleZone: data.company.timezone,
  });
  const save = useExecutionMutation(form, id ? [`/reports/definitions/${id}`] : []);
  const scheduling = useExecutionMutation(
    form + ':schedule',
    id ? [`/reports/definitions/${id}`] : [],
  );
  const generate = useExecutionMutation(
    form + ':generate',
    id ? [`/reports/definitions/${id}`] : [],
  );
  const [error, setError] = useState('');
  const [review, setReview] = useState(false);
  useEffect(() => {
    if (!initialized && source.ready && source.data) {
      prefill(source.data.definition.configuration);
      prefillBasis({
        definitionVersion: source.data.definition.version,
        scheduleVersion: source.data.schedule?.id ? source.data.schedule.version : 0,
      });
      if (source.data.schedule?.id)
        schedulePrefill({
          weekdays: source.data.schedule.weekdays,
          localMinute: source.data.schedule.localMinute,
          scheduleZone: source.data.schedule.scheduleZone,
        });
      setInitialized(true);
    }
  }, [initialized, source.ready, source.data]);
  useEffect(() => {
    if (source.denied) {
      clearExecutionForm(data.company.id, data.me.id, form);
      setInitialized(false);
    }
  }, [source.denied, data.company.id, data.me.id, form]);
  const ready = initialized && people.ready && (!id || source.ready);
  const disabled = !ready || save.busy || scheduling.busy || generate.busy;
  const edit = (patch: Partial<SavedConfiguration>) => {
    setBasis(basis);
    setConfig({ ...config, ...patch });
    setReview(false);
  };
  async function submit(state: 'active' | 'paused' | 'deleted' = 'active') {
    setError('');
    try {
      if (
        !save.attempt &&
        state !== 'active' &&
        !(await confirm({
          title: state === 'deleted' ? 'Delete report definition?' : 'Pause report definition?',
          description: 'Queued, running, and ready exports and their delivery will be canceled.',
          confirmLabel: state === 'deleted' ? 'Delete definition' : 'Pause definition',
        }))
      )
        return;
      setBasis(basis);
      await save.execute<{ definition: SavedDefinition }>(
        `/reports/definitions${id ? '/' + encodeURIComponent(id) : ''}`,
        save.attempt?.payload ??
          (id
            ? { expectedVersion: basis.definitionVersion, configuration: config, state }
            : { configuration: config }),
        id ? 'PATCH' : 'POST',
        (r) => {
          setBasis({ ...basis, definitionVersion: r.definition.version });
          if (!id) onCreated(r.definition, config);
          else void source.retry();
        },
      );
      setReview(false);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function scheduleSave(state = 'active') {
    try {
      setBasis(basis);
      await scheduling.execute<{ definition: SavedDefinition; schedule: ReportScheduleCommit }>(
        `/reports/definitions/${encodeURIComponent(id)}/schedule`,
        scheduling.attempt?.payload ?? {
          ...schedule,
          expectedDefinitionVersion: basis.definitionVersion,
          expectedScheduleVersion: basis.scheduleVersion,
          state,
        },
        'PATCH',
        (r) => {
          setBasis({
            definitionVersion: r.definition.version,
            scheduleVersion: r.schedule.version,
          });
          void source.retry();
        },
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function generateNow() {
    try {
      await generate.execute<{ snapshotId: string }>(
        `/reports/definitions/${encodeURIComponent(id)}/generate`,
        generate.attempt?.payload ?? { expectedVersion: basis.definitionVersion },
        'POST',
        (r) => onOpen(r.snapshotId),
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }
  if (source.denied)
    return (
      <p className="notice notice-warning">
        Definition access changed. Start a new definition with current choices.
      </p>
    );
  return (
    <Card as="section" className="panel">
      <div className="section-header">
        <div>
          <h2>{id ? 'Manage saved report' : 'Create saved report'}</h2>
          <p>
            {id
              ? 'Changes are versioned. Review before confirming.'
              : 'Name the report, choose its period and filters, then pick recipients.'}
          </p>
        </div>
        {id && source.ready && source.data && (
          <Badge
            className={`pill pill-${source.data.definition.state === 'active' ? 'green' : source.data.definition.state === 'paused' ? 'orange' : 'slate'}`}
          >
            {source.data.definition.state}
          </Badge>
        )}
      </div>
      {!ready && (
        <p role="status" className="field-help">
          Checking current definition and eligible people…
        </p>
      )}
      <FieldSet disabled={disabled}>
        <Label>
          Report name
          <Input value={config.name} onChange={(e) => edit({ name: e.target.value })} />
        </Label>
        <div className="form-grid">
          <Label>
            Saved period
            <NativeSelect
              value={config.periodRule}
              onChange={(e) =>
                edit({
                  periodRule: e.target.value as SavedConfiguration['periodRule'],
                  from: '',
                  to: '',
                })
              }
            >
              <NativeSelectOption value="fixed">Fixed dates</NativeSelectOption>
              <NativeSelectOption value="previous_week">Previous completed week</NativeSelectOption>
              <NativeSelectOption value="previous_month">
                Previous completed month
              </NativeSelectOption>
            </NativeSelect>
          </Label>
          <Label>
            Saved timezone policy
            <NativeSelect
              value={config.timezonePolicy}
              onChange={(e) =>
                edit({
                  timezonePolicy: e.target.value as SavedConfiguration['timezonePolicy'],
                  reportZone: e.target.value === 'explicit' ? data.company.timezone : '',
                })
              }
            >
              <NativeSelectOption value="company_at_resolution">
                Company zone at resolution
              </NativeSelectOption>
              <NativeSelectOption value="explicit">Explicit IANA zone</NativeSelectOption>
            </NativeSelect>
          </Label>
          {config.timezonePolicy === 'explicit' && (
            <Label>
              Saved report timezone
              <Input
                value={config.reportZone}
                onChange={(e) => edit({ reportZone: e.target.value })}
              />
            </Label>
          )}
        </div>
        {config.periodRule === 'fixed' && (
          <div className="form-grid">
            <Label>
              Saved start date
              <Input
                type="date"
                value={config.from}
                onChange={(e) => edit({ from: e.target.value })}
              />
            </Label>
            <Label>
              Saved end date
              <Input type="date" value={config.to} onChange={(e) => edit({ to: e.target.value })} />
            </Label>
          </div>
        )}
        {ready && (
          <>
            <div className="form-grid">
              {(['ownerId', 'departmentId', 'projectId'] as const).map((field, index) => (
                <Label key={field}>
                  Saved {['owner', 'department', 'project'][index]} filter
                  <NativeSelect
                    value={config.filters[field]}
                    onChange={(e) =>
                      edit({ filters: { ...config.filters, [field]: e.target.value } })
                    }
                  >
                    <NativeSelectOption value="">
                      All authorized {['owners', 'departments', 'projects'][index]}
                    </NativeSelectOption>
                    {(index === 0
                      ? data.people.filter((p) => p.active)
                      : index === 1
                        ? data.departments
                        : data.projects
                    ).map((p) => (
                      <NativeSelectOption key={p.id} value={p.id}>
                        {p.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Label>
              ))}
            </div>
            <div className="saved-recipients">
              <div className="saved-recipients-head">
                <p>
                  Active recipients (1–100)
                  <span className="count-badge">{config.recipientIds.length}</span>
                </p>
                {config.recipientIds.some(
                  (id) => !people.data?.recipients.some((p) => p.id === id),
                ) && (
                  <Button
                    variant="secondary"
                    size="workspace"
                    className="button button-secondary"
                    type="button"
                    onClick={() =>
                      edit({
                        recipientIds: config.recipientIds.filter((id) =>
                          people.data?.recipients.some((p) => p.id === id),
                        ),
                      })
                    }
                  >
                    Remove unavailable recipients
                  </Button>
                )}
              </div>
              <div className="saved-recipient-grid">
                {people.data?.recipients.map((p) => (
                  <Label key={p.id}>
                    <Input
                      type="checkbox"
                      checked={config.recipientIds.includes(p.id)}
                      onChange={(e) =>
                        edit({
                          recipientIds: e.target.checked
                            ? [...config.recipientIds, p.id]
                            : config.recipientIds.filter((x) => x !== p.id),
                        })
                      }
                    />
                    {p.name}
                  </Label>
                ))}
              </div>
            </div>
          </>
        )}
        <div className="saved-actions">
          <Button
            variant="default"
            size="workspace"
            className="button button-primary"
            disabled={!config.name || !config.recipientIds.length}
            onClick={() => setReview(true)}
          >
            Review definition
          </Button>
          {save.attempt && (
            <Button
              variant="default"
              size="workspace"
              className="button button-primary"
              onClick={() => void submit()}
            >
              Retry same definition save
            </Button>
          )}
        </div>
        {review && (
          <div className="saved-review">
            <p>
              {config.name} · {config.periodRule.replaceAll('_', ' ')} ·{' '}
              {config.timezonePolicy.replaceAll('_', ' ')} · {config.recipientIds.length} recipients
              · expected version {basis.definitionVersion}
            </p>
            <Button
              variant="default"
              size="workspace"
              className="button button-primary"
              onClick={() => void submit()}
            >
              Confirm saved report
            </Button>
          </div>
        )}
        {id && (
          <>
            <div className="form-section-heading">
              <h3>Run and status</h3>
            </div>
            <div className="saved-actions">
              <Button
                variant="secondary"
                size="workspace"
                className="button button-secondary"
                onClick={() => void generateNow()}
              >
                {generate.attempt ? 'Retry same saved generation' : 'Generate saved report now'}
              </Button>
              <Button
                variant="secondary"
                size="workspace"
                className="button button-secondary"
                onClick={() =>
                  void submit(source.data?.definition.state === 'paused' ? 'active' : 'paused')
                }
              >
                {source.data?.definition.state === 'paused'
                  ? 'Resume definition'
                  : 'Pause definition'}
              </Button>
              <Button
                variant="destructive"
                size="workspace"
                className="button button-danger"
                onClick={() => void submit('deleted')}
              >
                Delete definition
              </Button>
            </div>
            <div className="form-section-heading">
              <h3>In-app delivery schedule</h3>
            </div>
            <p className="field-help">
              Only the latest missed occurrence is delivered. Schedule changes cancel outputs from
              earlier versions.
            </p>
            <div className="saved-weekdays" role="group" aria-label="Delivery weekdays">
              {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map(
                (day, index) => (
                  <Label key={day}>
                    <Input
                      type="checkbox"
                      checked={schedule.weekdays.includes(index)}
                      onChange={(e) => {
                        setBasis(basis);
                        setSchedule({
                          ...schedule,
                          weekdays: e.target.checked
                            ? [...schedule.weekdays, index].sort()
                            : schedule.weekdays.filter((x) => x !== index),
                        });
                      }}
                    />
                    {day}
                  </Label>
                ),
              )}
            </div>
            <div className="form-grid">
              <Label>
                Schedule local time
                <Input
                  type="time"
                  value={schedule.localMinute}
                  onChange={(e) => {
                    setBasis(basis);
                    setSchedule({ ...schedule, localMinute: e.target.value });
                  }}
                />
              </Label>
              <Label>
                Schedule timezone
                <Input
                  value={schedule.scheduleZone}
                  onChange={(e) => {
                    setBasis(basis);
                    setSchedule({ ...schedule, scheduleZone: e.target.value });
                  }}
                />
              </Label>
            </div>
            <div className="saved-actions">
              <Button
                variant="default"
                size="workspace"
                className="button button-primary"
                onClick={() => void scheduleSave()}
              >
                {scheduling.attempt ? 'Retry same schedule save' : 'Confirm delivery schedule'}
              </Button>
              <Button
                variant="secondary"
                size="workspace"
                className="button button-secondary"
                onClick={() => void scheduleSave('paused')}
              >
                Pause schedule
              </Button>
            </div>
            {source.ready && source.data?.schedule?.id && (
              <p className="field-help">
                Next occurrence {new Date(source.data.schedule.nextOccurrenceUTC).toLocaleString()}
              </p>
            )}
          </>
        )}
      </FieldSet>
      {(save.attempt || scheduling.attempt) && (
        <Button
          variant="secondary"
          size="workspace"
          className="button button-secondary"
          onClick={async () => {
            if (
              await confirm({
                title: 'Abandon this save retry?',
                description:
                  'The original save may already have completed. Recheck the definition before saving again.',
                confirmLabel: 'Abandon retry',
              })
            ) {
              save.abandon();
              scheduling.abandon();
              void source.retry();
            }
          }}
        >
          Abandon save retry
        </Button>
      )}
      {(error ||
        save.error ||
        scheduling.error ||
        generate.error ||
        source.error ||
        people.error) && (
        <p role="alert" className="inline-error saved-alert">
          {error ||
            save.error ||
            scheduling.error ||
            generate.error ||
            source.error?.message ||
            people.error?.message}
        </p>
      )}
      {source.ready && source.data?.schedule?.failureCode && (
        <p role="status" className="notice notice-warning saved-alert">
          Delivery needs attention: {source.data.schedule.failureCode.replaceAll('_', ' ')} ·{' '}
          {source.data.schedule.failureCount ?? 0} affected recipients · retry attempt{' '}
          {source.data.schedule.attemptCount ?? 0}.
        </p>
      )}
      {id &&
        source.ready &&
        source.data &&
        source.data.definition.version !== basis.definitionVersion && (
          <div className="notice notice-warning saved-alert">
            <p>
              Definition changed. Your authored input remains. Review the current version before
              reconciling.
            </p>
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              onClick={async () => {
                if (
                  await confirm({
                    title: 'Replace your unsaved changes?',
                    description:
                      'The current saved definition and scheduling settings will replace the values in this form.',
                    confirmLabel: 'Replace changes',
                  })
                ) {
                  setConfig(source.data!.definition.configuration);
                  setSchedule(
                    source.data!.schedule?.id
                      ? {
                          weekdays: source.data!.schedule.weekdays,
                          localMinute: source.data!.schedule.localMinute,
                          scheduleZone: source.data!.schedule.scheduleZone,
                        }
                      : {
                          weekdays: [1],
                          localMinute: '09:00',
                          scheduleZone: data.company.timezone,
                        },
                  );
                  setBasis({
                    definitionVersion: source.data!.definition.version,
                    scheduleVersion: source.data!.schedule?.id ? source.data!.schedule.version : 0,
                  });
                  save.abandon();
                  scheduling.abandon();
                }
              }}
            >
              Reconcile current definition
            </Button>
          </div>
        )}
    </Card>
  );
}
