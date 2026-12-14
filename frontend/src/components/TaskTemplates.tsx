import { Button } from '@/components/ui/button';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { Input } from '@/components/ui/input';
import { FieldSet, FieldLegend } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import ExecutionRecovery from './ExecutionRecovery';
import { useExecutionInput, clearExecutionForm } from '../data/executionInput';
import { clearAttemptScope } from '../data/businessAttempts';
import { useEffect, useState } from 'react';
import { useWorkspace } from '../store';
import {
  executionRead,
  useExecutionRead,
  useExecutionMutation,
  type TaskTemplateView,
  type TemplatePreview,
} from '../data/execution';
import type { Task } from '../types';
import { Field, ErrorMessage, today } from './UI';
import { LoaderCircle, Pencil, Plus } from 'lucide-react';
import '../styles/work.css';
export default function TaskTemplates({
  task,
  initialProject = '',
  onCreated,
  embedded = false,
  onPendingChange,
}: {
  task?: Task;
  initialProject?: string;
  onCreated?: (id: string) => void;
  embedded?: boolean;
  /** Reports whether a submission is in flight or a frozen attempt awaits recovery. */
  onPendingChange?: (pending: boolean) => void;
}) {
  const store = useWorkspace();
  const data = store.data!;
  const kind = task ? 'checklist' : 'task';
  const list = useExecutionRead<{ templates: TaskTemplateView[] }>(`/task-templates?kind=${kind}`);
  const [selected, setSelected] = useExecutionInput('$template-nav:' + kind, 'selected', '');
  const detail = useExecutionRead<{ template: TaskTemplateView }>(
    `/task-templates/${selected}`,
    !!selected,
  );
  const source = detail.data?.template;
  const action = useExecutionMutation(`template:${selected}:${task?.id ?? 'create'}`);
  const [managementId, setManagementId] = useExecutionInput(
    '$template-nav:' + kind,
    'managementId',
    '',
  );
  const managementForm = '$template-manage:' + (managementId || 'new-' + kind);
  const manage = useExecutionMutation('template-manage:' + (managementId || 'new-' + kind));
  const pending = !!(action.attempt || manage.attempt || action.busy || manage.busy);
  useEffect(() => {
    if (!pending) return;
    onPendingChange?.(true);
    return () => onPendingChange?.(false);
  }, [pending, onPendingChange]);
  const [preview, setPreview] = useState<TemplatePreview>();
  const [error, setError] = useState('');
  const [project, setProject] = useState(
    String(action.attempt?.payload.projectId ?? initialProject),
  );
  const [anchor, setAnchor] = useState(
    String(action.attempt?.payload.anchorDate ?? today(data.company.timezone)),
  );
  const [editingTemplate, setEditingTemplate] = useExecutionInput(
    '$template-nav:' + kind,
    'editing',
    false,
  );
  const [managementVersion, setManagementVersion] = useExecutionInput(
    managementForm,
    'expectedBasis',
    0,
  );
  const [managing, setManaging] = useExecutionInput('$template-nav:' + kind, 'managing', false);
  const [name, setName, prefillName] = useExecutionInput(managementForm, 'name', '');
  const [scopeOwner, setScopeOwner, prefillScopeOwner] = useExecutionInput(
    managementForm,
    'scopeOwner',
    data.me.id,
  );
  const [scopeDepartment, setScopeDepartment, prefillScopeDepartment] = useExecutionInput(
    managementForm,
    'scopeDepartment',
    data.me.departmentId,
  );
  const [checklist, setChecklist, prefillChecklist] = useExecutionInput(
    managementForm,
    'checklist',
    '',
  );
  const [ownerPolicy, setOwnerPolicy, prefillOwnerPolicy] = useExecutionInput(
    managementForm,
    'ownerPolicy',
    'actor',
  );
  const [fixedOwner, setFixedOwner, prefillFixedOwner] = useExecutionInput(
    managementForm,
    'fixedOwner',
    '',
  );
  const [reviewer, setReviewer, prefillReviewer] = useExecutionInput(
    managementForm,
    'reviewer',
    '',
  );
  const [required, setRequired, prefillRequired] = useExecutionInput(
    managementForm,
    'required',
    false,
  );
  const [relative, setRelative, prefillRelative] = useExecutionInput(
    managementForm,
    'relative',
    '',
  );
  const [taskTitle, setTaskTitle, prefillTaskTitle] = useExecutionInput(
    managementForm,
    'taskTitle',
    '',
  );
  const [taskDescription, setTaskDescription, prefillTaskDescription] = useExecutionInput(
    managementForm,
    'taskDescription',
    '',
  );
  const [priority, setPriority, prefillPriority] = useExecutionInput(
    managementForm,
    'priority',
    'medium',
  );
  const [estimate, setEstimate, prefillEstimate] = useExecutionInput(
    managementForm,
    'estimate',
    '0',
  );
  const [tags, setTags, prefillTags] = useExecutionInput(managementForm, 'tags', '');
  const [initialStatus, setInitialStatus, prefillInitialStatus] = useExecutionInput(
    managementForm,
    'initialStatus',
    'todo',
  );
  const currentProject = data.projects.find((p) => p.id === project);
  const projectDetail = useExecutionRead<{ project: { version: number } }>(
    `/projects/${project}`,
    !!project,
  );
  const projectVersion = projectDetail.ready ? projectDetail.data?.project?.version : undefined;
  useEffect(() => {
    setPreview(undefined);
    setError('');
  }, [selected]);
  useEffect(() => {
    if (detail.denied) {
      clearAttemptScope(action.scope);
      clearAttemptScope(manage.scope);
      setPreview(undefined);
      setManaging(false);
      clearExecutionForm(store.companyId, store.session?.user.id ?? data.me.id, managementForm);
      setManagementId('');
      setSelected('');
      setName('');
      setChecklist('');
    }
  }, [detail.denied]);
  const fields =
    (action.attempt?.payload.fields as Record<string, unknown> | undefined) ?? preview?.fields;
  const persons = data.people.filter((p) => p.active);
  const change = (key: string, value: unknown) =>
    setPreview((p) => (p ? { ...p, fields: { ...p.fields, [key]: value } } : p));
  async function run(fn: () => Promise<void>) {
    setError('');
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function inspect() {
    if (!source) return;
    await run(async () => {
      const p = await executionRead<TemplatePreview>(
        store.mode,
        store.companyId,
        store.session?.user.id ?? data.me.id,
        `/task-templates/${source.id}/preview`,
        {
          expectedTemplateVersion: source.version,
          projectId: project,
          expectedProjectVersion: project ? projectVersion : 0,
          anchorDate: anchor,
          fields: {},
        },
      );
      setPreview(p);
    });
  }
  function prefillManagement() {
    if (source) {
      prefillName(source.name);
      prefillScopeOwner(source.scopeOwnerId);
      prefillScopeDepartment(source.scopeDepartmentId);
      prefillChecklist(source.defaults.checklist.join('\n'));
      prefillTaskTitle(source.defaults.title ?? '');
      prefillTaskDescription(source.defaults.description ?? '');
      prefillPriority(source.defaults.priority || 'medium');
      prefillEstimate(String(source.defaults.estimatedHours ?? 0));
      prefillTags((source.defaults.tags ?? []).join(', '));
      prefillInitialStatus(source.defaults.status ?? 'todo');
      prefillOwnerPolicy(source.defaults.ownerPolicy ?? 'actor');
      prefillFixedOwner(source.defaults.fixedOwnerId ?? '');
      prefillReviewer(source.defaults.reviewerId ?? '');
      prefillRequired(!!source.defaults.requiresApproval);
      prefillRelative(
        source.defaults.relativeDueDays === undefined
          ? ''
          : String(source.defaults.relativeDueDays),
      );
    }
  }
  function loadManagement() {
    if (!source || !detail.ready) return;
    setEditingTemplate(true);
    setManagementId(source.id);
    prefillManagement();
    setManaging(true);
  }
  useEffect(() => {
    if (managing && managementId && source?.id === managementId && detail.ready) {
      prefillManagement();
      if (!managementVersion) setManagementVersion(source.version);
    }
  }, [managing, managementId, source?.id, detail.ready]);
  const managementReady = !managementId || (detail.ready && source?.id === managementId);

  const saveTemplate = () =>
    void run(async () => {
      if (!managementReady) return;
      if (manage.attempt) {
        await manage.execute(
          manage.attempt.target?.path ??
            (managementId ? `/task-templates/${managementId}` : '/task-templates'),
          manage.attempt.payload,
          manage.attempt.target?.method ?? (managementId ? 'PATCH' : 'POST'),
          () => {
            clearExecutionForm(
              store.companyId,
              store.session?.user.id ?? data.me.id,
              managementForm,
            );
            setManaging(false);
          },
        );
        await list.retry();
        return;
      }
      const defaults = {
        checklist: checklist
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        ...(!task
          ? {
              title: taskTitle,
              description: taskDescription,
              priority,
              estimatedHours: Number(estimate),
              tags: tags
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
              ownerPolicy,
              fixedOwnerId: fixedOwner,
              reviewerId: reviewer,
              requiresApproval: required,
              status: initialStatus,
              ...(relative !== '' ? { relativeDueDays: Number(relative) } : {}),
            }
          : {}),
      };
      const editing = !!managementId && editingTemplate;
      await manage.execute(
        editing ? `/task-templates/${managementId}` : '/task-templates',
        {
          name,
          kind,
          scopeOwnerId: scopeOwner,
          scopeDepartmentId: scopeDepartment,
          defaults,
          ...(editing ? { version: managementVersion } : {}),
        },
        editing ? 'PATCH' : 'POST',
        () => {
          clearExecutionForm(store.companyId, store.session?.user.id ?? data.me.id, managementForm);
          setManaging(false);
        },
      );
      await list.retry();
    });
  const archiveTemplate = (target: TaskTemplateView) =>
    void run(async () => {
      await manage.execute(
        `/task-templates/${target.id}`,
        { version: target.version, archived: !target.archived },
        'PATCH',
        () => {
          clearExecutionForm(store.companyId, store.session?.user.id ?? data.me.id, managementForm);
          setManaging(false);
        },
      );
      await list.retry();
    });
  const policyLabel: Record<string, string> = {
    actor: 'Person applying the template',
    fixed: 'A fixed person',
    project_owner: 'Project owner',
    project_default: 'Project default owner',
  };
  const saveBlocked = !manage.attempt && (!name || (!task && !taskTitle));
  const templateButtons = data.me.role !== 'viewer' && (
    <div className="wk-actions">
      <Button
        className="button button-secondary button-small"
        onClick={() => {
          setEditingTemplate(false);
          setManaging(true);
          setName('');
          setChecklist('');
          setManagementId('');
          setTaskTitle('');
        }}
      >
        <Plus size={13} />
        New {kind} template
      </Button>
      {source && (
        <Button className="button button-secondary button-small" onClick={loadManagement}>
          <Pencil size={13} />
          Edit template
        </Button>
      )}
    </div>
  );

  return (
    <section
      className={`wk-card${embedded ? ' wk-embedded' : ''}`}
      aria-label={task ? 'Reusable checklist' : 'Task templates'}
    >
      <header className={embedded ? 'sr-only' : 'wk-head'}>
        <div>
          <h3>{task ? 'Reusable checklist' : 'Task templates'}</h3>
          {!embedded && (
            <p>
              {task
                ? 'Append a saved set of acceptance checks to this task.'
                : 'Start from a reviewed template, then confirm every resolved field.'}
            </p>
          )}
        </div>
      </header>
      {list.loading && (
        <p role="status" className="wk-status">
          <LoaderCircle size={14} className="spin" />
          Checking current template access…
        </p>
      )}
      {list.error && (
        <div className="wk-error">
          <ErrorMessage error={list.error.message} />
          <Button
            className="button button-secondary button-small"
            onClick={() => void list.retry()}
          >
            Retry templates
          </Button>
        </div>
      )}
      <div className="wk-toolbar">
        <Field label="Template">
          <WorkspaceSelect
            value={selected}
            disabled={managing || !!action.attempt || !!manage.attempt}
            onValueChange={(selectedValue) => setSelected(selectedValue)}
          >
            <SelectOption value="">Choose an authorized template</SelectOption>
            {list.data?.templates
              .filter((t) => !t.archived)
              .map((t) => (
                <SelectOption key={t.id} value={t.id}>
                  {t.name}
                </SelectOption>
              ))}
          </WorkspaceSelect>
        </Field>
        {templateButtons}
      </div>
      {source && (
        <>
          {source.description && <p className="wk-caption">{source.description}</p>}
          {!task && (
            <>
              <div className="form-grid">
                <Field label="Template project">
                  <WorkspaceSelect
                    value={project}
                    onValueChange={(selectedValue) => {
                      setProject(selectedValue);
                      setPreview(undefined);
                    }}
                    disabled={!!action.attempt}
                  >
                    <SelectOption value="">No project</SelectOption>
                    {data.projects.map((p) => (
                      <SelectOption key={p.id} value={p.id}>
                        {p.name}
                      </SelectOption>
                    ))}
                  </WorkspaceSelect>
                </Field>
                <Field label="Company calendar anchor">
                  <Input
                    type="date"
                    value={anchor}
                    onChange={(e) => {
                      setAnchor(e.target.value);
                      setPreview(undefined);
                    }}
                    disabled={!!action.attempt}
                  />
                </Field>
              </div>
              {!fields && (
                <div className="wk-actions">
                  {!!project && !projectVersion && (
                    <span className="wk-hint">Checking the selected project before preview…</span>
                  )}
                  <Button
                    variant="secondary"
                    size="workspace"
                    className="button button-secondary"
                    disabled={action.busy || !!action.attempt || (!!project && !projectVersion)}
                    onClick={() => void inspect()}
                  >
                    Preview template
                  </Button>
                </div>
              )}
            </>
          )}
          {task && (
            <div className="wk-sub">
              <p className="wk-caption">
                Append {source.defaults.checklist.length} unchecked items. Existing checks and
                required review stay intact.
              </p>
              {source.defaults.checklist.length > 0 && (
                <ul className="wk-chips" aria-label="Checklist items to append">
                  {source.defaults.checklist.map((c, i) => (
                    <li className="wk-chip" key={i}>
                      {c}
                    </li>
                  ))}
                </ul>
              )}
              {task.status === 'done' ? (
                <p className="notice">Use the task’s reopen workflow before appending checks.</p>
              ) : (
                <div className="wk-actions">
                  <Button
                    variant="default"
                    size="workspace"
                    className="button button-primary"
                    disabled={action.busy}
                    onClick={() =>
                      void run(async () => {
                        await action.execute(
                          `/tasks/${task.id}/checklists/apply`,
                          action.attempt?.payload ?? {
                            version: task.version,
                            templateId: source.id,
                            expectedTemplateVersion: source.version,
                          },
                        );
                        setSelected('');
                      })
                    }
                  >
                    {action.attempt ? 'Retry same checklist append' : 'Append checklist'}
                  </Button>
                </div>
              )}
            </div>
          )}
          {fields && !task && (
            <FieldSet className="wk-sub" disabled={!!action.attempt || action.busy}>
              <FieldLegend>Review resolved task</FieldLegend>
              <Field label="Reviewed task title">
                <Input
                  value={String(fields.title ?? '')}
                  onChange={(e) => change('title', e.target.value)}
                />
              </Field>
              <div className="form-grid">
                <Field label="Reviewed owner">
                  <WorkspaceSelect
                    value={String(fields.ownerId ?? '')}
                    onValueChange={(selectedValue) => change('ownerId', selectedValue)}
                  >
                    <SelectOption value="">Choose an active owner</SelectOption>
                    {persons.map((p) => (
                      <SelectOption key={p.id} value={p.id}>
                        {p.name}
                      </SelectOption>
                    ))}
                  </WorkspaceSelect>
                </Field>
                <Field label="Reviewed independent reviewer">
                  <WorkspaceSelect
                    value={String(fields.reviewerId ?? '')}
                    onValueChange={(selectedValue) => change('reviewerId', selectedValue)}
                  >
                    <SelectOption value="">No reviewer</SelectOption>
                    {persons
                      .filter((p) => p.role !== 'viewer' && p.id !== fields.ownerId)
                      .map((p) => (
                        <SelectOption key={p.id} value={p.id}>
                          {p.name}
                        </SelectOption>
                      ))}
                  </WorkspaceSelect>
                </Field>
                <Field label="Reviewed due date">
                  <Input
                    type="date"
                    value={String(fields.dueDate ?? '')}
                    onChange={(e) => change('dueDate', e.target.value)}
                  />
                </Field>
              </div>
              <p
                className={`pill ${fields.requiresApproval ? 'pill-purple' : 'pill-slate'} wk-pill`}
              >
                {fields.requiresApproval
                  ? 'Independent review is required.'
                  : 'Review is optional.'}
              </p>
              {source.defaults.checklist.length > 0 && (
                <ul className="wk-chips" aria-label="Template checklist">
                  {source.defaults.checklist.map((c, i) => (
                    <li className="wk-chip" key={i}>
                      {c}
                    </li>
                  ))}
                </ul>
              )}
            </FieldSet>
          )}
          {fields && !task && (
            <div className="wk-actions">
              {!fields.ownerId ? (
                <span className="wk-hint">Choose an owner to create the task.</span>
              ) : (
                !!fields.requiresApproval &&
                !fields.reviewerId && (
                  <span className="wk-hint">
                    This template requires an independent reviewer other than the owner.
                  </span>
                )
              )}
              <Button
                variant="default"
                size="workspace"
                className="button button-primary"
                disabled={
                  action.busy ||
                  !fields.ownerId ||
                  (!!fields.requiresApproval && !fields.reviewerId)
                }
                onClick={() =>
                  void run(async () => {
                    const result = await action.execute<{ id: string }>(
                      `/task-templates/${source.id}/apply`,
                      action.attempt?.payload ?? {
                        expectedTemplateVersion: preview?.templateVersion ?? source.version,
                        projectId: project,
                        expectedProjectVersion: project
                          ? (preview?.projectVersion ?? projectVersion)
                          : 0,
                        anchorDate: anchor,
                        fields,
                      },
                    );
                    setPreview(undefined);
                    onCreated?.(result.id);
                  })
                }
              >
                {action.attempt ? 'Retry same template application' : 'Create reviewed task'}
              </Button>
            </div>
          )}
        </>
      )}
      {managing && managementReady && (
        <FieldSet className="wk-sub" disabled={manage.busy || !!manage.attempt}>
          <FieldLegend>Manage explicit template scope</FieldLegend>
          <Field label="Template name">
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <div className="form-grid">
            <Field label="Scope owner">
              <WorkspaceSelect
                value={scopeOwner}
                onValueChange={(selectedValue) => setScopeOwner(selectedValue)}
              >
                {persons.map((p) => (
                  <SelectOption key={p.id} value={p.id}>
                    {p.name}
                  </SelectOption>
                ))}
              </WorkspaceSelect>
            </Field>
            <Field label="Scope department">
              <WorkspaceSelect
                value={scopeDepartment}
                onValueChange={(selectedValue) => setScopeDepartment(selectedValue)}
              >
                <SelectOption value="">No department</SelectOption>
                {data.departments.map((d) => (
                  <SelectOption key={d.id} value={d.id}>
                    {d.name}
                  </SelectOption>
                ))}
              </WorkspaceSelect>
            </Field>
          </div>
          <Field label="Checklist entries, one per line">
            <Textarea rows={3} value={checklist} onChange={(e) => setChecklist(e.target.value)} />
          </Field>
          {!task && (
            <>
              <Field label="Default task title">
                <Input value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} />
              </Field>
              <Field label="Default task description">
                <Textarea
                  rows={2}
                  value={taskDescription}
                  onChange={(e) => setTaskDescription(e.target.value)}
                />
              </Field>
              <div className="form-grid">
                <Field label="Default task priority">
                  <WorkspaceSelect
                    value={priority}
                    onValueChange={(selectedValue) => setPriority(selectedValue)}
                  >
                    {['critical', 'high', 'medium', 'low'].map((v) => (
                      <SelectOption key={v} value={v}>
                        {v[0].toUpperCase() + v.slice(1)}
                      </SelectOption>
                    ))}
                  </WorkspaceSelect>
                </Field>
                <Field label="Default task initial status">
                  <WorkspaceSelect
                    value={initialStatus}
                    onValueChange={(selectedValue) => setInitialStatus(selectedValue)}
                  >
                    <SelectOption value="todo">To do</SelectOption>
                    <SelectOption value="backlog">Backlog</SelectOption>
                  </WorkspaceSelect>
                </Field>
                <Field label="Default task estimated hours">
                  <Input
                    type="number"
                    min="0"
                    value={estimate}
                    onChange={(e) => setEstimate(e.target.value)}
                  />
                </Field>
                <Field label="Relative all-day deadline offset">
                  <Input
                    type="number"
                    min={-366}
                    max={366}
                    value={relative}
                    onChange={(e) => setRelative(e.target.value)}
                  />
                </Field>
              </div>
              <Field label="Default task tags, comma separated">
                <Input value={tags} onChange={(e) => setTags(e.target.value)} />
              </Field>
              <div className="form-grid">
                <Field label="Template owner policy">
                  <WorkspaceSelect
                    value={ownerPolicy}
                    onValueChange={(selectedValue) => setOwnerPolicy(selectedValue)}
                  >
                    {['actor', 'fixed', 'project_owner', 'project_default'].map((p) => (
                      <SelectOption key={p} value={p}>
                        {policyLabel[p]}
                      </SelectOption>
                    ))}
                  </WorkspaceSelect>
                </Field>
                {ownerPolicy === 'fixed' && (
                  <Field label="Fixed task owner">
                    <WorkspaceSelect
                      value={fixedOwner}
                      onValueChange={(selectedValue) => setFixedOwner(selectedValue)}
                    >
                      <SelectOption value="">Choose person</SelectOption>
                      {persons.map((p) => (
                        <SelectOption key={p.id} value={p.id}>
                          {p.name}
                        </SelectOption>
                      ))}
                    </WorkspaceSelect>
                  </Field>
                )}
                <Field label="Template reviewer">
                  <WorkspaceSelect
                    value={reviewer}
                    onValueChange={(selectedValue) => setReviewer(selectedValue)}
                  >
                    <SelectOption value="">No reviewer</SelectOption>
                    {persons
                      .filter((p) => p.role !== 'viewer')
                      .map((p) => (
                        <SelectOption key={p.id} value={p.id}>
                          {p.name}
                        </SelectOption>
                      ))}
                  </WorkspaceSelect>
                </Field>
              </div>
              <Label className="wk-check wk-check-muted">
                <Input
                  type="checkbox"
                  checked={required}
                  onChange={(e) => setRequired(e.target.checked)}
                />
                Require independent review
              </Label>
            </>
          )}
        </FieldSet>
      )}
      {managing && !managementReady && (
        <p role="status" className="wk-status">
          Checking current template access. Editing resumes after authorization.
        </p>
      )}
      {managing && (
        <div className="wk-actions">
          {saveBlocked && (
            <span className="wk-hint">
              {task
                ? 'Name the template to save it.'
                : 'Add a template name and default task title to save.'}
            </span>
          )}
          {source && managementReady && !manage.attempt && (
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              onClick={() => archiveTemplate(source)}
            >
              {source.archived ? 'Restore template' : 'Archive template'}
            </Button>
          )}
          <Button
            variant="secondary"
            size="workspace"
            className="button button-secondary"
            onClick={() => setManaging(false)}
          >
            Cancel template editing
          </Button>
          <Button
            variant="default"
            size="workspace"
            className="button button-primary"
            disabled={!managementReady || manage.busy || saveBlocked}
            onClick={saveTemplate}
          >
            {manage.attempt ? 'Retry same scoped template submission' : 'Save scoped template'}
          </Button>
        </div>
      )}
      <ExecutionRecovery action={action} onReconcile={() => setPreview(undefined)} />
      <ExecutionRecovery
        action={manage}
        onReconcile={() => {
          clearExecutionForm(store.companyId, store.session?.user.id ?? data.me.id, managementForm);
          setManaging(false);
          setManagementVersion(0);
          void detail.retry();
        }}
      />
      {!!(error || action.error || manage.error) && (
        <ErrorMessage error={error || action.error || manage.error} />
      )}
      {action.attempt && (
        <p role="alert" className="notice notice-warning">
          This request may already have succeeded. Retry its frozen details.
        </p>
      )}
    </section>
  );
}
