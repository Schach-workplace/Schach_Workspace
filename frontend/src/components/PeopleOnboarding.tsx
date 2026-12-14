import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { Label } from '@/components/ui/label';
import { FieldSet, FieldLegend } from '@/components/ui/field';
import PeopleProjection from './PeopleProjection';
import { onboardingTaskReview } from '../../../shared/people/taskReview';
import { useId, useState } from 'react';
import { useWorkspace } from '../store';
import { useExecutionInput } from '../data/executionInput';
import { businessAttemptGeneration } from '../data/businessAttempts';
import {
  usePeopleEditorBasis,
  usePeopleRead,
  usePeopleMutation,
  emptyOnboarding,
  onboardingStages,
  privateInviteCopy,
  type PeopleContext,
  type PeoplePreset,
  type OnboardingPreview,
  type PeopleResult,
} from '../data/people';
import type { TaskTemplateView, ExecutionProject } from '../../../shared/business/types';
import { Modal, Field, ErrorMessage } from './UI';
import MembershipFields from './PeopleMembershipFields';
import SessionEffect from './SessionEffect';
import PasswordField from './PasswordField';
import { useConfirmation } from './ConfirmationDialog';
import { newPasswordProblem, passwordRequirement } from '../../../shared/auth/password';
export default function PeopleOnboarding({ onClose }: { onClose: () => void }) {
  const emailHintId = useId();
  const w = useWorkspace();
  const confirm = useConfirmation();
  const context = usePeopleRead<PeopleContext>('/people/context');
  const presets = usePeopleRead<{ items: PeoplePreset[] }>('/people/presets');
  const templates = usePeopleRead<{ templates: TaskTemplateView[] }>('/task-templates');
  const projects = usePeopleRead<{ projects: ExecutionProject[] }>('/projects');
  const [draft, setDraft, , retire] = useExecutionInput(
    '$people-onboard',
    'intent',
    emptyOnboarding,
  );
  const [stage, setStage] = useState(0);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const previewAction = usePeopleMutation('$people-onboard-preview');
  const action = usePeopleMutation(
    '$people-onboard-apply',
    draft.tasks.flatMap((t) => [
      '/task-templates/' + t.templateId,
      ...(t.projectId ? ['/projects/' + t.projectId] : []),
    ]),
  );
  const [preview, setPreview] = useState<{ basis: string; value: OnboardingPreview }>();
  const [done, setDone] = useState<{ generation: number; value: PeopleResult }>();
  const basis = usePeopleEditorBasis(w.data?.readBasis);
  const presented = preview?.basis === basis ? preview.value : undefined;
  const currentPreview = context.ready ? presented : undefined;
  const unknown = action.attempt?.state === 'unknown';
  const result =
    done?.generation === businessAttemptGeneration() && context.ready ? done.value : undefined;
  const passwordScope =
    businessAttemptGeneration() + ':' + basis + ':' + w.companyId + ':' + w.session?.user.id;
  const [capturedPasswordScope, setCapturedPasswordScope] = useState(passwordScope);
  if (capturedPasswordScope !== passwordScope) {
    setCapturedPasswordScope(passwordScope);
    setPassword('');
    setPreview(undefined);
  }
  const ready = context.ready && !action.busy && !w.authorizing;
  const passwordProblem = newPasswordProblem(password);
  const identityReady = !!draft.name.trim() && draft.email.includes('@');
  const change = () => {
    setPreview(undefined);
    setError('');
  };
  async function inspect() {
    if (!ready) return;
    if (!identityReady) {
      setStage(0);
      setError('Re-enter name and email, then review current access and starting work.');
      return;
    }
    setError('');
    previewAction.abandon();
    try {
      const p = await previewAction.execute<OnboardingPreview>(
        '/people/onboarding/preview',
        draft as unknown as Record<string, unknown>,
      );
      setPreview({ basis, value: p });
      setStage(3);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function apply() {
    if (!ready) return;
    const payload =
      action.attempt?.payload ??
      (currentPreview
        ? {
            previewId: currentPreview.id,
            expectedPreviewVersion: currentPreview.version,
            ...(currentPreview.accountMode === 'new_account' ? { password } : {}),
          }
        : undefined);
    if (!payload) return;
    try {
      const promise = action.execute<PeopleResult>(
        '/people/onboarding/apply',
        payload,
        'POST',
        (r) => {
          setPassword('');
          retire(draft);
          setDone({ generation: businessAttemptGeneration(), value: r });
          setStage(4);
        },
      );
      setPassword('');
      await promise;
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="Add person"
      description="Review company access and starting work before applying."
    >
      <div className="entity-form people-form">
        <ol className="people-stepper" aria-label="Onboarding stages">
          {onboardingStages.map((s, i) => (
            <li key={s} aria-current={stage === i ? 'step' : undefined}>
              {s}
            </li>
          ))}
        </ol>
        <div
          className="people-checking"
          aria-hidden={context.ready}
          style={{ visibility: context.ready ? 'hidden' : 'visible' }}
        >
          <p role="status">Checking current company access…</p>
        </div>
        <ErrorMessage error={error || action.error || previewAction.error} />
        {unknown ? (
          <section className="people-card people-card-warning">
            <h3>Submitted request</h3>
            <p>
              The result is unknown. Your original preview, password and action key remain frozen in
              this session.
            </p>
            <Field label="Submitted preview version">
              <Input
                readOnly
                value={String(action.attempt?.payload.expectedPreviewVersion ?? '')}
              />
            </Field>
            <div className="people-actions">
              <Button
                variant="default"
                size="workspace"
                className="button button-primary"
                disabled={!ready}
                onClick={() => void apply()}
              >
                Retry the same submission
              </Button>
              <Button
                variant="secondary"
                size="workspace"
                className="button button-secondary"
                disabled={!ready}
                onClick={async () => {
                  if (
                    await confirm({
                      title: 'Discard this recovery request?',
                      description:
                        'Inspect the current People records first. The original onboarding may already have completed.',
                      confirmLabel: 'Discard request',
                    })
                  ) {
                    action.abandon();
                    setStage(0);
                    setPreview(undefined);
                  }
                }}
              >
                Discard after inspecting current records
              </Button>
            </div>
          </section>
        ) : stage === 4 ? (
          <section className="people-card">
            <h3>Done</h3>
            {result && (
              <>
                <p>Company onboarding completed.</p>
                <SessionEffect effect={result.sessionEffect} />
                <div className="people-actions">
                  <Button
                    variant="default"
                    size="workspace"
                    className="button button-primary"
                    onClick={onClose}
                  >
                    Open current People
                  </Button>
                </div>
              </>
            )}
          </section>
        ) : (
          <>
            <div hidden={stage !== 0}>
              <Field label="Name">
                <Input
                  value={draft.name}
                  maxLength={120}
                  onChange={(e) => {
                    change();
                    setDraft({ ...draft, name: e.target.value });
                  }}
                />
              </Field>
              <Field label="Email">
                <Input
                  type="email"
                  aria-describedby={emailHintId}
                  value={draft.email}
                  maxLength={254}
                  onChange={(e) => {
                    change();
                    setDraft({ ...draft, email: e.target.value });
                  }}
                />
              </Field>
              <p id={emailHintId} className="people-note">
                Use their existing work email to give them access with the same sign-in.
              </p>
              <div className="people-actions">
                <Button
                  variant="default"
                  size="workspace"
                  className="button button-primary"
                  disabled={!ready || !draft.name.trim() || !draft.email.includes('@')}
                  onClick={() => setStage(1)}
                >
                  Continue to access
                </Button>
              </div>
            </div>
            <div hidden={stage !== 1}>
              {
                <>
                  <Field label="Onboarding preset">
                    <WorkspaceSelect
                      value={draft.presetId ?? ''}
                      onValueChange={(selectedValue) => {
                        change();
                        const p = presets.data?.items.find((p) => p.id === selectedValue);
                        setDraft({
                          ...draft,
                          presetId: p?.id,
                          expectedPresetVersion: p?.version,
                          membership: p?.membership ?? draft.membership,
                          tasks: p
                            ? p.templateIds.map((id) => ({
                                templateId: id,
                                expectedTemplateVersion:
                                  templates.data?.templates.find((t) => t.id === id)?.version ?? 0,
                                anchorDate: '',
                                fields: {},
                              }))
                            : draft.tasks,
                        });
                      }}
                    >
                      <SelectOption value="">Manual access choices</SelectOption>
                      {presets.data?.items
                        .filter((p) => !p.archived)
                        .map((p) => (
                          <SelectOption key={p.id} value={p.id}>
                            {p.name}
                          </SelectOption>
                        ))}
                    </WorkspaceSelect>
                  </Field>
                  <MembershipFields
                    value={draft.membership}
                    context={context.data}
                    disabled={!ready}
                    onChange={(membership) => {
                      change();
                      setDraft({ ...draft, membership });
                    }}
                  />
                </>
              }
              <p className="people-note">{privateInviteCopy}</p>
              <div className="people-actions">
                <Button
                  variant="secondary"
                  size="workspace"
                  className="button button-secondary"
                  onClick={() => setStage(0)}
                >
                  Back
                </Button>
                <Button
                  variant="default"
                  size="workspace"
                  className="button button-primary"
                  disabled={
                    !ready ||
                    !Number.isFinite(draft.membership.capacityHours) ||
                    draft.membership.capacityHours < 0 ||
                    draft.membership.capacityHours > 168
                  }
                  onClick={() => setStage(2)}
                >
                  Continue to starting work
                </Button>
              </div>
            </div>
            <div hidden={stage !== 2}>
              <h3 className="people-section-title">Optional starting tasks</h3>
              <p className="people-muted">
                Choose optional task templates and review every assignment and date.
              </p>
              <div className="people-check-list">
                {templates.ready &&
                  templates.data?.templates
                    .filter((t) => t.kind === 'task' && !t.archived)
                    .map((t) => (
                      <Label key={t.id} className="check-field people-check">
                        <Input
                          type="checkbox"
                          checked={draft.tasks.some((x) => x.templateId === t.id)}
                          onChange={(e) => {
                            change();
                            setDraft({
                              ...draft,
                              tasks: e.target.checked
                                ? [
                                    ...draft.tasks,
                                    {
                                      templateId: t.id,
                                      expectedTemplateVersion: t.version,
                                      anchorDate: '',
                                      fields: {},
                                    },
                                  ]
                                : draft.tasks.filter((x) => x.templateId !== t.id),
                            });
                          }}
                        />
                        {t.name}
                      </Label>
                    ))}
              </div>
              {draft.tasks.map((task, index) => {
                const template = templates.data?.templates.find((t) => t.id === task.templateId);
                const update = (patch: Partial<typeof task>) => {
                  change();
                  setDraft({
                    ...draft,
                    tasks: draft.tasks.map((x, i) => (i === index ? { ...x, ...patch } : x)),
                  });
                };
                return (
                  <FieldSet key={task.templateId} className="people-item-card">
                    <FieldLegend>
                      {templates.ready
                        ? (template?.name ?? 'Choose a current replacement')
                        : 'Checking template access…'}
                    </FieldLegend>
                    <div className="form-grid">
                      <Field label={'Anchor date ' + (index + 1)}>
                        <Input
                          type="date"
                          value={task.anchorDate}
                          onChange={(e) => update({ anchorDate: e.target.value })}
                        />
                      </Field>
                      <Field label={'Project ' + (index + 1)}>
                        <WorkspaceSelect
                          value={task.projectId ?? ''}
                          onValueChange={(selectedValue) => {
                            const p = projects.data?.projects.find((p) => p.id === selectedValue);
                            update({ projectId: p?.id, expectedProjectVersion: p?.version });
                          }}
                        >
                          <SelectOption value="">No project</SelectOption>
                          {projects.data?.projects.map((p) => (
                            <SelectOption key={p.id} value={p.id}>
                              {p.name}
                            </SelectOption>
                          ))}
                        </WorkspaceSelect>
                      </Field>
                      {(['ownerId', 'reviewerId'] as const).map((field) => (
                        <Field
                          key={field}
                          label={
                            (field === 'ownerId' ? 'Owner ' : 'Independent reviewer ') + (index + 1)
                          }
                        >
                          <WorkspaceSelect
                            value={String(task.fields[field] ?? '')}
                            onValueChange={(selectedValue) =>
                              update({ fields: { ...task.fields, [field]: selectedValue } })
                            }
                          >
                            <SelectOption value="">Use reviewed template default</SelectOption>
                            {context.data?.people
                              .filter(
                                (p) => p.active && (field !== 'reviewerId' || p.role !== 'viewer'),
                              )
                              .map((p) => (
                                <SelectOption key={p.id} value={p.id}>
                                  {p.name}
                                </SelectOption>
                              ))}
                          </WorkspaceSelect>
                        </Field>
                      ))}
                    </div>
                    <Button
                      className="button button-secondary button-small"
                      onClick={() =>
                        setDraft({ ...draft, tasks: draft.tasks.filter((_, i) => i !== index) })
                      }
                    >
                      Remove optional task
                    </Button>
                  </FieldSet>
                );
              })}
              <div className="people-actions">
                <Button
                  variant="secondary"
                  size="workspace"
                  className="button button-secondary"
                  onClick={() => setStage(1)}
                >
                  Back
                </Button>
                <Button
                  variant="default"
                  size="workspace"
                  className="button button-primary"
                  disabled={
                    !ready ||
                    previewAction.busy ||
                    draft.tasks.some((t) => !t.anchorDate || t.expectedTemplateVersion < 1)
                  }
                  onClick={() => void inspect()}
                >
                  Review onboarding
                </Button>
              </div>
            </div>
            <div hidden={stage !== 3}>
              {presented ? (
                <>
                  <PeopleProjection current={!!currentPreview}>
                    <h3 className="people-section-title">Review exact access</h3>
                    <p className="people-muted">
                      {presented.person.name} · {presented.person.email}
                    </p>
                    <ul className="people-grant-list">
                      {presented.grants.map((g) => (
                        <li key={g.area}>{g.summary}</li>
                      ))}
                    </ul>
                    {presented.taskPreviews.map((t, i) => (
                      <section key={i} className="people-item-card">
                        <h4>{String(t.fields.title ?? 'Starting task')}</h4>
                        <p>
                          Template version {t.templateVersion} ·{' '}
                          {String(t.fields.dueDate ?? 'No deadline')}
                        </p>
                        {onboardingTaskReview(t, context.data, projects.data?.projects).map(
                          (line, j) => (
                            <p key={j}>{line}</p>
                          ),
                        )}
                      </section>
                    ))}
                    {presented.unresolved.map((u, i) => (
                      <p role="alert" key={i} className="people-alert">
                        {u.message}
                      </p>
                    ))}
                    <SessionEffect effect={presented.sessionEffect} />
                  </PeopleProjection>
                  {presented.accountMode === 'new_account' ? (
                    <PasswordField
                      label="New account password"
                      hint={passwordProblem || passwordRequirement}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  ) : (
                    <p className="people-note">
                      The existing account name, password and account settings are preserved.
                    </p>
                  )}
                  <div className="people-actions">
                    <Button
                      variant="default"
                      size="workspace"
                      className="button button-primary"
                      disabled={
                        !ready ||
                        presented.unresolved.length > 0 ||
                        (presented.accountMode === 'new_account' && !!passwordProblem)
                      }
                      onClick={() => void apply()}
                    >
                      Confirm onboarding
                    </Button>
                  </div>
                </>
              ) : (
                <p className="people-note">
                  Review choices again to capture current access and source versions.
                </p>
              )}
              <div className="people-actions people-actions-start">
                <Button
                  variant="secondary"
                  size="workspace"
                  className="button button-secondary"
                  disabled={action.busy}
                  onClick={() => {
                    setStage(identityReady ? 2 : 0);
                    setPassword('');
                    setPreview(undefined);
                  }}
                >
                  Edit reviewed choices
                </Button>
                {!identityReady && (
                  <p role="status">
                    Re-enter name and email, then review current access and starting work.
                  </p>
                )}
                <Button
                  variant="secondary"
                  size="workspace"
                  className="button button-secondary"
                  disabled={!ready || !identityReady}
                  onClick={() => void inspect()}
                >
                  Create fresh preview
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
